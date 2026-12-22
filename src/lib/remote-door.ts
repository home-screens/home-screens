/**
 * The remote door: a second, small server inside the hub that requests from
 * outside the home come in through. A tunnel is pointed at it and never at
 * the hub's own port.
 *
 * It decides with `remote-door-policy.ts` (refuse unless signed in, bar what
 * the sign-in page needs), then passes what it lets through to the hub's own
 * port over loopback, marked with a secret that `server-ip-patch.ts` turns
 * into the `x-hs-remote` stamp. Nothing behind the hub's own port changes
 * for anyone at home.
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
import { decideAtDoor, headersForHub, headersForVisitor, parseTarget, type DoorDecision } from './remote-door-policy';
import { setDoorSecret } from './remote-request';
import { normalizeIp } from './ip-allowlist';
import { logger } from './logger';
import { audit } from './audit';
import { REMOTE_MIN_PASSWORD_LENGTH } from './remote-password';

const log = logger('remote-door');

/** The port the door listens on unless `HS_REMOTE_PORT` names another. */
const DEFAULT_REMOTE_PORT = 3001;

/**
 * How long a visitor has to send a whole request. Node's own limit is five
 * minutes, which a large upload over a slow phone connection outlasts. The
 * tunnel in front is what absorbs deliberately slow connections; the header
 * limit below stays at Node's one minute.
 */
const REQUEST_TIMEOUT_MS = 30 * 60 * 1000;

export interface RemoteDoorOptions {
  /** The hub's own port, where requests that pass are sent. */
  appPort: number;
  /** The secret that marks a passed request as remote. */
  secret: string;
  /** The hub's password as the outside sees it. */
  password: () => Promise<'none' | 'weak' | 'ok'>;
  /** Whether a `Cookie` header holds a grown-up's sign-in that checks out. */
  signedIn: (cookieHeader: string) => Promise<boolean>;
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

/** Answers that never reach the hub. Each forbids any copy being kept. */
function answerAtDoor(res: http.ServerResponse, decision: Exclude<DoorDecision, { action: 'pass' }>): void {
  const common = { 'cache-control': 'private, no-store', connection: 'close' };
  if (decision.action === 'sign-in') {
    res.writeHead(307, { ...common, location: decision.location });
    res.end();
    return;
  }
  if (decision.action === 'no-password' || decision.action === 'weak-password') {
    res.writeHead(403, { ...common, 'content-type': 'text/html; charset=utf-8' });
    res.end(decision.action === 'no-password' ? NO_PASSWORD_PAGE : WEAK_PASSWORD_PAGE);
    return;
  }
  const body = decision.status === 401 ? { error: 'Authentication required' } : { error: 'Bad request' };
  res.writeHead(decision.status, { ...common, 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function tooMuch(res: http.ServerResponse): void {
  res.writeHead(413, { 'cache-control': 'private, no-store', 'content-type': 'application/json', connection: 'close' });
  res.end(JSON.stringify({ error: 'That is too much to send before signing in.' }));
}

interface Passing {
  pathname: string;
  fromTunnel: boolean;
  /** The most the request may send, for one let through with no sign-in. */
  maxBodyBytes: number | undefined;
}

function passToHub(req: http.IncomingMessage, res: http.ServerResponse, options: RemoteDoorOptions, passing: Passing): void {
  const { maxBodyBytes } = passing;
  // A body that says up front it is too big is never sent anywhere.
  if (maxBodyBytes !== undefined && Number(req.headers['content-length'] ?? 0) > maxBodyBytes) {
    tooMuch(res);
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
      if (!res.headersSent) tooMuch(res);
    });
  }

  upstream.on('response', (answer) => {
    if (answered) return;
    res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headersForVisitor(passing.pathname, answer.headers));
    pipeline(answer, res, () => {});
  });
  upstream.on('error', () => {
    if (answered) return;
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { 'cache-control': 'private, no-store', 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify({ error: 'Home Screens is not answering right now.' }));
  });
  // The visitor went away: stop the hub working on an answer nobody will read.
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy();
  });
  pipeline(req, upstream, (error) => {
    if (error) upstream.destroy();
  });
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
      const password = await options.password();
      const signedIn = password === 'ok' && cookie.includes('hs-session=') ? await options.signedIn(cookie) : false;
      const decision = decideAtDoor({
        method: req.method ?? 'GET',
        rawUrl: req.url,
        accept: req.headers.accept,
        password,
        signedIn,
      });
      if (decision.action !== 'pass') {
        answerAtDoor(res, decision);
        // Whatever body came with a refused request is not read.
        req.resume();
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
      if (!res.headersSent) answerAtDoor(res, { action: 'refuse', status: 401 });
      else res.destroy();
    });
  });
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  // The hub uses no websockets, and nothing else has a reason to switch protocol here.
  const hangUp = (_req: http.IncomingMessage, socket: Socket) => socket.destroy();
  server.on('upgrade', hangUp);
  server.on('connect', hangUp);
  // A request the parser will not read ends the connection; it is never guessed at.
  server.on('clientError', (_error, socket) => socket.destroy());
  return server;
}

/** Who opened the door: the `HS_REMOTE_DOOR` switch at start-up, or remote access when it was turned on. */
type DoorOpener = 'switch' | 'remoteAccess';

interface DoorState {
  server?: http.Server;
  openedBy?: DoorOpener;
  port?: number;
  /** When a signed-in request last came through. Kept in memory only. */
  lastSignedInAt?: number;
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
  const [{ cookiesHoldSignIn, passwordForOutside }, { getInstallType }] = await Promise.all([
    import('./auth'),
    import('./host-capabilities'),
  ]);
  const port = portFrom(env.HS_REMOTE_PORT, DEFAULT_REMOTE_PORT);
  const appPort = portFrom(env.PORT, 3000);
  if (port === appPort) throw new RemoteDoorPortClash(port);
  const secret = crypto.randomBytes(32).toString('hex');
  const server = createRemoteDoor({
    appPort,
    secret,
    password: passwordForOutside,
    signedIn: cookiesHoldSignIn,
    isTunnel: tunnelCheckFrom(env.HS_REMOTE_TUNNEL),
    arrived: (reachCheck) => {
      if (reachCheck && state.expecting && sameText(reachCheck, state.expecting)) state.reached = state.expecting;
    },
    passedSignedIn: () => { state.lastSignedInAt = Date.now(); },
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

/** Whether the door is open and on which port, and when a signed-in request last came through it since the hub started. */
export function remoteDoorFacts(): { open: boolean; port: number | null; lastSignedInAt: number | null } {
  return { open: state.server !== undefined, port: state.server ? state.port ?? null : null, lastSignedInAt: state.lastSignedInAt ?? null };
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
