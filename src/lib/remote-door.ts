/**
 * The remote door: a second, small server inside the hub that requests from
 * outside the home come in through. A tunnel is pointed at it and never at
 * the hub's own port.
 *
 * It decides with `remote-door-policy.ts` (refuse unless signed in with the
 * password, bar what the sign-in page needs, the phone app's own routes for a
 * phone's key, and the pages a phone's own sign-in is for),
 * then passes what it lets through to the hub's own port over loopback,
 * marked with a secret that `server-ip-patch.ts` turns into the `x-hs-remote`
 * stamp. Nothing behind the hub's own port changes for anyone at home.
 *
 * Not a custom Next server: the standalone build cannot use one. Not a rule
 * in `src/proxy.ts` either: that file is skipped for some paths, sees only
 * that a cookie is present, and has been bypassed outright by an internal
 * header before. The door checks the sign-in itself and sits in front of
 * every path, the pictures under `public/` included.
 */
import http from 'node:http';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream';
import net, { type Socket } from 'node:net';
import { promises as dns } from 'node:dns';
import { decideAtDoor, headersForHub, headersForVisitor, parseTarget, phoneRouteFor, type DoorDecision, type PhoneKeyFound } from './remote-door-policy';
import { APP_TOO_OLD_STATUS, appTooOldBody } from './phone-app';
import { codeForBareAnswer, PHONE_REFUSALS } from './phone-refusals';
import { PHONE_UNKNOWN, type SessionKind } from './phone-session-policy';
import { setDoorSecret } from './remote-request';
import { sessionCookieIn } from './session-cookie';
import { normalizeIp } from './ip-allowlist';
import { remoteVisitorIp } from './client-ip';
import { outsideGuessKey } from './guess-key';
import { logger } from './logger';
import { audit } from './audit';
import { REMOTE_MIN_PASSWORD_LENGTH } from './remote-password';
import { doorIsWhereServiceSends as portsMatch, SERVICE_DOOR_PORT } from './remote-helper-routing';

const log = logger('remote-door');

/** The port the door listens on unless `HS_REMOTE_PORT` names another: the one the remote access service sends visitors to. */
const DEFAULT_REMOTE_PORT = SERVICE_DOOR_PORT;

/**
 * How long somebody signed in has to send a whole request. Node's own limit
 * is five minutes, which a large upload over a slow phone connection
 * outlasts. The header limit stays at Node's one minute.
 */
const REQUEST_TIMEOUT_MS = 30 * 60 * 1000;
/**
 * How long anybody else has for what comes after the headers, which is a few
 * words at most. A relay passes a deliberately slow visitor straight on, and
 * each one waiting would keep a place at the door from the family. The relay
 * helper goes on holding its own side until that visitor leaves, so how many
 * there can be is for the relay to limit.
 */
const STRANGER_BODY_MS = 15_000;
/** How many may be connected at once, so they cannot use up this computer's memory here. A family with every phone loading pictures stays far below it. */
const MAX_CONNECTIONS = 256;

/** What the door decided, or what went wrong behind it. */
type DoorAnswer = DoorDecision['action'] | 'couldNotCheck' | 'hubNotAnswering' | 'hubError';

export interface RemoteDoorOptions {
  /** The hub's own port, where requests that pass are sent. */
  appPort: number;
  /** The secret that marks a passed request as remote. */
  secret: string;
  /** The hub's password as the outside sees it. */
  password: () => Promise<'none' | 'weak' | 'ok'>;
  /** The sign-in a request's headers hold, once it checks out: what it is worth differs by kind. */
  signedIn: (headers: Headers) => Promise<SessionKind | null>;
  /**
   * Whether an `Authorization` header holds the key of a phone that is signed
   * in, with wrong ones counted against `guesser` and `waitMs` set once there
   * were too many. Asked only on a phone's own routes. Left out, no key is good.
   */
  phoneKey?: (authorization: string, guesser: string) => Promise<{ ok: true } | { ok: false; waitMs: number; unreadable?: true }>;
  /**
   * Whether an address that connected to the door is the tunnel. Asked only
   * about addresses that are not the hub's own, which always is. Left out,
   * nothing else is.
   */
  isTunnel?: (peerAddress: string) => Promise<boolean>;
  /**
   * Told about every request as it arrives, before anything is decided, with
   * the one header the hub's own check of its address carries. Left out,
   * nobody is told.
   */
  arrived?: (reachCheck: string | undefined) => void;
  /** Told each time a request with a sign-in that checks out is let through. */
  passedSignedIn?: () => void;
  /** Told what became of each request, in one word and nothing about whose it was. */
  answered?: (how: DoorAnswer) => void;
  /**
   * A refusal the door gives the phone app itself, with its sentence in the
   * household's language, as the app's routes answer theirs
   * (`phone-answer.ts`). Left out, the door speaks English.
   */
  phoneWords?: <T extends Record<string, unknown>>(body: T) => Promise<T>;
}

/**
 * The header the hub sends through the family's address to learn whether
 * the address leads back to this hub (`expectReachCheck`). It carries a
 * number made for that one try and opens nothing.
 */
export const REACH_CHECK_HEADER = 'x-hs-reach-check';

/**
 * Whether the tunnel is what connected to the door. The tunnel is anything
 * on the hub itself, plus whatever `isTunnel` names.
 *
 * @internal Exported for its tests.
 */
export async function cameFromTunnel(req: Pick<http.IncomingMessage, 'socket'>, options: RemoteDoorOptions): Promise<boolean> {
  const peer = req.socket.remoteAddress ? normalizeIp(req.socket.remoteAddress) : '';
  if (peer === '127.0.0.1' || peer === '::1') return true;
  return peer !== '' && await options.isTunnel?.(peer) === true;
}

const NO_PASSWORD_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Home Screens</title>
<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:26rem;padding:2rem;line-height:1.5}h1{font-size:1.25rem}</style></head>
<body><main><h1>Home Screens is not open from outside this home yet</h1>
<p>It needs a password first. At home, open Settings, then Security, and set one.</p></main></body></html>
`;

const WEAK_PASSWORD_PAGE = NO_PASSWORD_PAGE.replace(
  /<p>.*<\/p>/,
  `<p>Its password needs to be harder to guess first. At home, open Settings, then Security, and choose one with ${REMOTE_MIN_PASSWORD_LENGTH} or more characters that is not a common one.</p>`
  + '<p>If yours already is, sign out and sign in again at home once.</p>',
);

type Refused = Exclude<DoorDecision, { action: 'pass' }>;

/** The code the phone's own routes give the same refusal (`phonesUnreadableRefusal`). */
const PHONES_UNREADABLE = 'phone.unreadable';

/** The refusals the door words itself that carry a code: status, body, and the one extra header. */
function codedRefusal(decision: Refused): { status: number; body: Record<string, unknown>; headers?: Record<string, string> } | null {
  if (decision.action === 'phone-wait') {
    const retryAfterSeconds = Math.max(1, Math.ceil(decision.waitMs / 1000));
    return { status: 429, body: { error: 'Too many tries. Try again later.', code: 'rate_limited', retryAfterSeconds }, headers: { 'retry-after': String(retryAfterSeconds) } };
  }
  if (decision.action === 'app-too-old') return { status: APP_TOO_OLD_STATUS, body: appTooOldBody() };
  if (decision.action === 'phone-unknown') return { status: 401, body: { ...PHONE_UNKNOWN } };
  if (decision.action === 'phone-unreadable') return { status: PHONE_REFUSALS[PHONES_UNREADABLE].status, body: { error: 'Home Screens cannot read its list of signed-in phones right now.', code: PHONES_UNREADABLE } };
  if (decision.action === 'limited') return { status: 403, body: { ...decision.body } };
  return null;
}

/** Who a JSON answer the door words itself is for. */
interface DoorSpeaksTo {
  /** The request was for one of the phone app's own routes (`/api/phone/*`). */
  forApp: boolean;
  /** Puts a coded refusal's sentence into the household's language. */
  say?: RemoteDoorOptions['phoneWords'];
}

const NOBODY: DoorSpeaksTo = { forApp: false };

/** Whether a request is for one of the phone app's own routes, and so whom the door's own answer to it is for. */
function speaksTo(rawUrl: string | undefined, options: RemoteDoorOptions): DoorSpeaksTo {
  const forApp = (parseTarget(rawUrl)?.pathname ?? '').startsWith('/api/phone/');
  return forApp ? { forApp, say: options.phoneWords } : NOBODY;
}

/**
 * Every JSON answer the door gives for itself leaves here, and forbids any
 * copy being kept. On the phone app's own routes it always carries a code,
 * as the routes' own answers do (`phone-answer.ts`): the app decides by the
 * code and shows the sentence, which `say` puts into the household's
 * language. One that came with no code is given the one its status stands
 * for (`codeForBareAnswer`). Anywhere else the answer is as it was written.
 */
async function answerJson(res: http.ServerResponse, status: number, plain: Record<string, unknown>, to: DoorSpeaksTo, headers: Record<string, string> = {}): Promise<void> {
  let body = plain;
  if (to.forApp) {
    const code = typeof plain.code === 'string' ? plain.code : codeForBareAnswer(status);
    const coded = code ? { ...plain, code } : plain;
    // Words that could not be found are no reason to give no answer.
    body = to.say ? await to.say(coded).catch(() => coded) : coded;
  }
  if (res.headersSent) return;
  res.writeHead(status, { 'cache-control': 'private, no-store', connection: 'close', 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

/** Answers that never reach the hub. Each forbids any copy being kept. */
async function answerAtDoor(res: http.ServerResponse, decision: Refused, to: DoorSpeaksTo): Promise<void> {
  const common = { 'cache-control': 'private, no-store', connection: 'close' };
  const coded = codedRefusal(decision);
  if (coded) return answerJson(res, coded.status, coded.body, to, coded.headers);
  if (decision.action === 'sign-in' || decision.action === 'limited-page') {
    res.writeHead(307, { ...common, location: decision.location });
    res.end();
    return;
  }
  if (decision.action === 'no-password' || decision.action === 'weak-password') {
    res.writeHead(403, { ...common, 'content-type': 'text/html; charset=utf-8' });
    res.end(decision.action === 'no-password' ? NO_PASSWORD_PAGE : WEAK_PASSWORD_PAGE);
    return;
  }
  if (decision.action !== 'refuse') return;
  await answerJson(res, decision.status, decision.status === 401 ? { error: 'Authentication required' } : { error: 'Bad request' }, to);
}

/**
 * A check the door could not make (the password file unreadable) is a no. To
 * the phone app it is said as the hub not answering: its key may be perfectly
 * good, and "sign in first" would be wrong about a phone that is signed in.
 * A list of phones that cannot be read has an answer of its own
 * (`phone-unreadable`), for the same reason.
 */
function couldNotCheck(res: http.ServerResponse, to: DoorSpeaksTo): Promise<void> {
  return to.forApp ? notAnswering(res, to) : answerAtDoor(res, { action: 'refuse', status: 401 }, to);
}

/** The hub behind the door did not answer. */
function notAnswering(res: http.ServerResponse, to: DoorSpeaksTo): Promise<void> {
  return answerJson(res, 502, { error: 'Home Screens is not answering right now.' }, to);
}

/** More was sent than the route takes. */
function tooMuch(res: http.ServerResponse, to: DoorSpeaksTo): Promise<void> {
  return answerJson(res, 413, { error: 'That is too much to send.' }, to);
}

interface Passing {
  pathname: string;
  fromTunnel: boolean;
  /** The most the request may send, for one let through with no sign-in or on a phone's key. */
  maxBodyBytes: number | undefined;
}

function passToHub(req: http.IncomingMessage, res: http.ServerResponse, options: RemoteDoorOptions, passing: Passing): void {
  const { maxBodyBytes } = passing;
  const to = speaksTo(req.url, options);
  // A body that says up front it is too big is never sent anywhere.
  if (maxBodyBytes !== undefined && Number(req.headers['content-length'] ?? 0) > maxBodyBytes) {
    void tooMuch(res, to);
    req.resume();
    return;
  }

  const upstream = http.request({
    host: '127.0.0.1',
    port: options.appPort,
    method: req.method,
    path: req.url,
    headers: headersForHub(req.headers, options.secret, passing.fromTunnel),
    // A fresh connection for every request: two requests never share one,
    // so a malformed first can never be read as the start of a second.
    agent: false,
  });

  // Set when the door has answered for itself and the hub's side no longer matters.
  let answered = false;
  if (maxBodyBytes !== undefined) {
    // And one that does not say (it is sent in pieces) is counted as it
    // comes. Added before the pipe below, so the piece that goes over is
    // seen here before it is passed on.
    let sent = 0;
    req.on('data', (chunk: Buffer) => {
      sent += chunk.length;
      if (sent <= maxBodyBytes || answered) return;
      answered = true;
      upstream.destroy();
      if (!res.headersSent) void tooMuch(res, to);
    });
  }

  upstream.on('response', (answer) => {
    if (answered) return;
    if ((answer.statusCode ?? 502) >= 500) options.answered?.('hubError');
    res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headersForVisitor(passing.pathname, answer.headers));
    pipeline(answer, res, () => {});
  });
  upstream.on('error', () => {
    if (answered) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    // A visitor who left ends this side too, and says nothing about the hub.
    if (!res.destroyed) options.answered?.('hubNotAnswering');
    void notAnswering(res, to);
  });
  // The visitor went away: stop the hub working on an answer nobody will read.
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy();
  });
  pipeline(req, upstream, (error) => {
    if (error) upstream.destroy();
  });
}

/** Ends the connection of a request that is not all here in time. */
function hangUpWhenSlow(req: http.IncomingMessage): void {
  if (req.complete) return;
  const late = setTimeout(() => req.socket.destroy(), STRANGER_BODY_MS);
  for (const over of ['end', 'close']) req.once(over, () => clearTimeout(late));
}

/** What the request's `Authorization` header is worth on the route it asks for. */
async function phoneKeyOf(req: http.IncomingMessage, options: RemoteDoorOptions): Promise<PhoneKeyFound> {
  const { authorization } = req.headers;
  if (!authorization || !phoneRouteFor(req.method ?? 'GET', req.url)) return 'none';
  const forwarded = req.headers['x-forwarded-for'];
  const visitor = await cameFromTunnel(req, options) ? remoteVisitorIp(Array.isArray(forwarded) ? forwarded.join(',') : forwarded) : 'unknown';
  const answer = await options.phoneKey?.(authorization, outsideGuessKey(visitor)) ?? { ok: false, waitMs: 0 };
  if (answer.ok) return 'good';
  return answer.unreadable ? 'unreadable' : { waitMs: answer.waitMs };
}

/**
 * The door as a server, not yet listening. Taking its facts as functions
 * lets a test stand a made-up hub behind it.
 */
export function createRemoteDoor(options: RemoteDoorOptions): http.Server {
  const server = http.createServer((req, res) => {
    void (async () => {
      const reachCheck = req.headers[REACH_CHECK_HEADER];
      options.arrived?.(typeof reachCheck === 'string' ? reachCheck : undefined);
      const cookie = req.headers.cookie ?? '';
      // Only the door's own cookie is asked about. A plain `hs-session` here
      // may have been set from another address, and is nobody.
      const password = await options.password();
      const signedIn = password === 'ok' && sessionCookieIn(cookie, 'remote') !== null ? await options.signedIn(new Headers({ cookie, host: req.headers.host ?? '' })) : null;
      const phoneKey = password === 'ok' && signedIn !== 'password' ? await phoneKeyOf(req, options) : 'none';
      const decision = decideAtDoor({
        method: req.method ?? 'GET',
        rawUrl: req.url,
        accept: req.headers.accept,
        password,
        signedIn,
        phoneKey,
        userAgent: req.headers['user-agent'],
      });
      options.answered?.(decision.action);
      if (signedIn === null && phoneKey !== 'good') hangUpWhenSlow(req);
      if (decision.action !== 'pass') {
        // Whatever body came with a refused request is not read.
        req.resume();
        await answerAtDoor(res, decision, speaksTo(req.url, options));
        return;
      }
      if (signedIn) options.passedSignedIn?.();
      passToHub(req, res, options, {
        pathname: parseTarget(req.url)?.pathname ?? '',
        fromTunnel: await cameFromTunnel(req, options),
        maxBodyBytes: decision.maxBodyBytes,
      });
    })().catch(() => {
      // A check that could not be made (the password file unreadable) is a no.
      options.answered?.('couldNotCheck');
      if (!res.headersSent) void couldNotCheck(res, speaksTo(req.url, options));
      else res.destroy();
    });
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.maxConnections = MAX_CONNECTIONS;
  // The hub uses no websockets, and nothing else has a reason to switch protocol here.
  const hangUp = (_req: http.IncomingMessage, socket: Socket) => socket.destroy();
  server.on('upgrade', hangUp);
  server.on('connect', hangUp);
  // A request the parser will not read ends the connection; it is never guessed at.
  server.on('clientError', (_error, socket) => socket.destroy());
  return server;
}

/**
 * How long what is under way through the door gets to finish once the hub is
 * told to stop. Docker ends a container ten seconds after asking, and systemd
 * ends the hub after fifteen.
 */
const STOPPING_MS = 3_000;

/**
 * Close the door when the hub is told to stop. Next waits for every request
 * it is answering before it exits, however long that takes, and a visitor's
 * open stream or half-sent upload is one of those: the hub would sit there,
 * holding this port too, until something killed it. The listener Next has
 * for the same signals is what ends the process.
 *
 * @internal Exported for its tests.
 */
export function closeWhenHubStops(server: http.Server, signals: Pick<NodeJS.EventEmitter, 'once' | 'off'> = process): void {
  const stop = () => {
    server.close();
    setTimeout(() => server.closeAllConnections(), STOPPING_MS).unref();
  };
  signals.once('SIGTERM', stop);
  signals.once('SIGINT', stop);
  server.once('close', () => {
    signals.off('SIGTERM', stop);
    signals.off('SIGINT', stop);
  });
}

/** Who opened the door: the `HS_REMOTE_DOOR` switch at start-up, or remote access when it was turned on. */
type DoorOpener = 'switch' | 'remoteAccess';

interface DoorState {
  server?: http.Server;
  openedBy?: DoorOpener;
  port?: number;
  /** When a signed-in request last came through. Kept in memory only. */
  lastSignedInAt?: number;
  /** When anything last arrived, and what became of all of it. */
  lastArrivedAt?: number;
  answers?: Record<string, number>;
  /** The number the hub's check of its own address is waiting to see arrive. */
  expecting?: string;
  /** The number that did arrive. */
  reached?: string;
  /** An opening under way, so two callers at once share one door. */
  opening?: Promise<DoorOpening>;
}
const key = Symbol.for('home-screens.remote-door.v1');
const globals = globalThis as typeof globalThis & { [key]?: DoorState };
const state: DoorState = globals[key] ??= {};

/** The remote door and the hub were given the same port. */
export class RemoteDoorPortClash extends Error {
  constructor(port: number) {
    super(`The remote door and Home Screens are both set to port ${port}. Give one of them another number (HS_REMOTE_PORT for the door).`);
    this.name = 'RemoteDoorPortClash';
  }
}

/** How long an answer about a tunnel's name is kept before it is looked up again. */
const TUNNEL_LOOKUP_MS = 30_000;

/**
 * The `isTunnel` for `HS_REMOTE_TUNNEL`: a comma-separated list of the
 * addresses or names the tunnel connects from. A name is what a compose
 * file has (`cloudflared`), since a container's address changes each time
 * it starts, so names are looked up and the answer kept for half a minute.
 * A name that cannot be found matches nothing.
 */
export function tunnelCheckFrom(
  raw: string | undefined,
  lookup: (name: string) => Promise<string[]> = async (name) => (await dns.lookup(name, { all: true })).map((found) => found.address),
): (peerAddress: string) => Promise<boolean> {
  const entries = (raw ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  const addresses = new Set(entries.filter((entry) => net.isIP(entry)).map(normalizeIp));
  const names = entries.filter((entry) => !net.isIP(entry));
  let found: { at: number; addresses: Set<string> } | undefined;
  return async (peerAddress) => {
    if (addresses.has(peerAddress)) return true;
    if (names.length === 0) return false;
    if (!found || Date.now() - found.at > TUNNEL_LOOKUP_MS) {
      const looked = await Promise.all(names.map((name) => lookup(name).catch(() => [])));
      found = { at: Date.now(), addresses: new Set(looked.flat().map(normalizeIp)) };
    }
    return found.addresses.has(peerAddress);
  };
}

function portFrom(raw: string | undefined, fallback: number): number {
  const port = Number(raw);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback;
}

type DoorOpening =
  | { ok: true; port: number }
  /** Something else on this computer already has the door's port. */
  | { ok: false; reason: 'portTaken'; port: number };

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

/**
 * Opens the door, or answers that it is open already. Listens on the hub
 * itself only, where a tunnel on the same computer reaches it. The one
 * exception is the `HS_REMOTE_DOOR` switch inside a container: there it
 * listens on every address so a tunnel in the container beside it can
 * reach it, and `HS_REMOTE_TUNNEL` names that container. A door remote
 * access opens is for the helper the hub runs itself, in the same
 * container, so it stays on the hub itself there too. Nothing else that
 * connects is taken at its word about who the visitor is.
 *
 * The door being given the hub's own port throws (`RemoteDoorPortClash`).
 * It could not open, and a tunnel pointed at that number would reach the
 * hub itself, where everyone is taken for someone at home.
 */
function openDoor(env: Record<string, string | undefined>, opener: DoorOpener): Promise<DoorOpening> {
  if (state.server && state.port !== undefined) return Promise.resolve({ ok: true, port: state.port });
  state.opening ??= listen(env, opener).finally(() => { state.opening = undefined; });
  return state.opening;
}

async function listen(env: Record<string, string | undefined>, opener: DoorOpener): Promise<DoorOpening> {
  const [{ sessionIn, passwordForOutside }, { checkPhoneKey }, { getInstallType }, { bodyInHouseholdWords }] = await Promise.all([
    import('./auth'),
    import('./phone-auth'),
    import('./host-capabilities'),
    import('./phone-answer'),
  ]);
  const port = remoteDoorPort(env);
  const appPort = portFrom(env.PORT, 3000);
  if (port === appPort) throw new RemoteDoorPortClash(port);
  const secret = crypto.randomBytes(32).toString('hex');
  const server = createRemoteDoor({
    appPort,
    secret,
    password: passwordForOutside,
    signedIn: async (headers) => (await sessionIn(headers, 'remote'))?.kind ?? null,
    // Whatever reaches this door came from outside, so only a key made here is good.
    phoneKey: (authorization, guesser) => checkPhoneKey(authorization, guesser, 'remote'),
    phoneWords: bodyInHouseholdWords,
    isTunnel: tunnelCheckFrom(env.HS_REMOTE_TUNNEL),
    arrived: (reachCheck) => {
      state.lastArrivedAt = Date.now();
      if (reachCheck && state.expecting && sameText(reachCheck, state.expecting)) state.reached = state.expecting;
    },
    passedSignedIn: () => { state.lastSignedInAt = Date.now(); },
    answered: (how) => {
      state.answers ??= {};
      state.answers[how] = (state.answers[how] ?? 0) + 1;
    },
  });
  const host = getInstallType(env) === 'docker' && opener === 'switch' ? '0.0.0.0' : '127.0.0.1';
  return new Promise<DoorOpening>((resolve) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      log.error(`The remote door could not open on port ${port} (${error.code ?? error.message}). Nothing from outside this home can come in.`);
      resolve({ ok: false, reason: 'portTaken', port });
    });
    server.listen(port, host, () => {
      state.server = server;
      state.openedBy = opener;
      state.port = port;
      closeWhenHubStops(server);
      setDoorSecret(secret);
      log.info(`The remote door is open on ${host}:${port}.`);
      audit({ action: 'remote_door_opened', port });
      resolve({ ok: true, port });
    });
  });
}

/**
 * Open the door for the `HS_REMOTE_DOOR` switch, as the hub starts. A port
 * that is taken is logged and left: the hub must start either way. The one
 * thing that stops the hub starting is `RemoteDoorPortClash`.
 */
export async function startRemoteDoor(env: Record<string, string | undefined> = process.env): Promise<void> {
  await openDoor(env, 'switch');
}

/**
 * Open the door because remote access was turned on. Unlike the switch,
 * the caller is told when it could not open, so the page can say so and the
 * helper is never started with nothing to lead to. A door the switch has
 * already opened is used as it is.
 */
export async function openRemoteDoorForAccess(env: Record<string, string | undefined> = process.env): Promise<DoorOpening | { ok: false; reason: 'samePort'; port: number }> {
  try {
    return await openDoor(env, 'remoteAccess');
  } catch (error) {
    if (error instanceof RemoteDoorPortClash) return { ok: false, reason: 'samePort', port: portFrom(env.HS_REMOTE_PORT, DEFAULT_REMOTE_PORT) };
    throw error;
  }
}

/**
 * Close the door again when remote access is turned off. A door the
 * `HS_REMOTE_DOOR` switch opened stays open: whoever set the switch has
 * their own way in, and it is theirs to close.
 */
export async function closeRemoteDoorForAccess(): Promise<void> {
  const { server } = state;
  if (!server || state.openedBy !== 'remoteAccess') return;
  state.server = undefined;
  state.openedBy = undefined;
  state.port = undefined;
  state.expecting = undefined;
  state.reached = undefined;
  // No door, no secret: anything still carrying the old one is turned away as a stranger from outside.
  setDoorSecret(null);
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    // Visitors part way through are cut off: the address is closed.
    server.closeAllConnections();
  });
  log.info('The remote door is closed.');
}

/** The port the door is, or would be, on. */
function remoteDoorPort(env: Record<string, string | undefined> = process.env): number {
  return portFrom(env.HS_REMOTE_PORT, DEFAULT_REMOTE_PORT);
}

/**
 * Whether the door is on the port the service sends visitors to, which is
 * what turning remote access on asks first. `HS_REMOTE_SERVICE_PORT` is for
 * a test rig that stands a made-up service in front of a hub whose door has
 * to be elsewhere (several hubs on one computer). Never set on a real
 * install: the real service knows one port.
 */
export function doorIsWhereServiceSends(env: Record<string, string | undefined> = process.env): boolean {
  return portsMatch(remoteDoorPort(env), portFrom(env.HS_REMOTE_SERVICE_PORT, SERVICE_DOOR_PORT));
}

/** Whether the door is open and on which port, and when a signed-in request last came through it since the hub started. */
export function remoteDoorFacts(): { open: boolean; port: number | null; lastSignedInAt: number | null } {
  return { open: state.server !== undefined, port: state.server ? state.port ?? null : null, lastSignedInAt: state.lastSignedInAt ?? null };
}

/** What became of everything that arrived at the door since the hub started: how many of each, never whose. */
export function remoteDoorTally(): { lastArrivedAt: number | null; answers: Record<string, number> } {
  return { lastArrivedAt: state.lastArrivedAt ?? null, answers: { ...state.answers } };
}

/**
 * The hub is about to ask for its own address from outside, carrying this
 * number in `REACH_CHECK_HEADER`. Only the number arriving at this door
 * proves the address leads to this hub: an answer alone could come from
 * anywhere.
 */
export function expectReachCheck(nonce: string): void {
  state.expecting = nonce;
  state.reached = undefined;
}

/** Whether that number has arrived. */
export function reachCheckArrived(nonce: string): boolean {
  return state.reached !== undefined && sameText(state.reached, nonce);
}
