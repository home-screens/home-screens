import { STAND_IN_HUB_KEY, standInBackupService, type StandInBackupService } from '@/lib/__tests__/helpers/stand-in-backup-service';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';

/**
 * A small remote access service for E2E. The hub asks the service from the
 * server, so the browser-boundary stubs cannot stand in for it. It answers
 * in the shapes the real service gives for the calls a hub makes (ask for a
 * code, ask whether the website said yes, read where a linked hub stands,
 * set up, ask for a new secret, close the address, unlink), and serves a
 * one-line page at `/link` so "Open the website" has somewhere to land.
 *
 * A spec plays the grown-up on the website through `approve`, `refuse` and
 * `expire`, and the account's state through `standing`.
 */

export interface FakeStanding {
  subscribed: boolean;
  /** The family's address, once chosen. */
  address: string | null;
  next: 'subscribe' | 'chooseAddress' | 'setUp' | null;
}

interface FakeCode {
  deviceCode: string;
  userCode: string;
  label: string;
  state: 'pending' | 'approved' | 'refused' | 'expired';
}

export interface FakeRemoteService {
  /** The service's address, for HS_REMOTE_SERVICE_URL. Its website is on the same origin. */
  url: string;
  /** Every call the hub made, in order: `POST /v1/link/start`. */
  calls: string[];
  /** The codes handed out, newest last. */
  codes: FakeCode[];
  /** The hub keys the service knows. */
  hubKeys: Set<string>;
  /** What `GET /v1/hub` answers for a known key. Change it to move the account on. */
  standing: FakeStanding;
  /** While true every call fails the way an unreachable service does. */
  down: boolean;
  /** The service holds a line for the hub: set by set-up, cleared by `moveHub`, `takeAddressAway`, unlink and `reset`. */
  setUp: boolean;
  /** What the service says about old helpers: the oldest that keeps working and the day older ones stop. */
  helperFloor: { oldest: string; until: string } | null;
  /**
   * How the helper should behave with the next secret handed out, which
   * `stand-in-remote-helper.mjs` reads from the secret itself.
   */
  helper: 'connect' | 'never' | 'gone' | 'exit' | 'elsewhere' | 'mute';
  /** The port of the hub's door, where the routing the service gives the helper leads. With none, the helper is given no rule that leads anywhere. */
  routesTo: number | null;
  /** Refuses set-up and new secrets with this, until cleared. */
  refuseSetUp: { status: number; code: string } | null;
  /** The next set-up is carried out and its answer lost on the way, once. */
  loseNextSetUpAnswer: boolean;
  /** Every secret handed out, newest last. None may ever appear in a page or a route answer. */
  secrets: string[];
  /** What the account keeps in backup storage, and the switches that make it full or lose a piece. */
  backups: StandInBackupService;
  /** Every notification the hub handed over, still locked. */
  pushes: { token: string; environment: string; sealed: string; collapseId?: string; urgent?: boolean }[];
  /** The app is gone from the phones with these addresses. */
  goneTokens: Set<string>;
  /** Passes the account has given out for this hub, each with the id of the account sign-in it was made with. One that is used is gone. */
  passes: Map<string, string>;
  /** Account sign-ins that were ended on the website. */
  endedSignIns: Set<string>;
  /** Makes a pass for that account sign-in. */
  givePass(signIn: string): string;
  /** The service takes the line down to move the hub: the address stays the family's, and set-up is asked for again. */
  moveHub(): void;
  /** The hub's address is not its own any more, and its line went with it. */
  takeAddressAway(): void;
  /** The grown-up said yes on the website to the newest code. */
  approve(): void;
  /** The grown-up said no. */
  refuse(): void;
  /** The newest code ran out. */
  expire(): void;
  /** Back to a service nobody has linked to. */
  reset(): void;
  close(): Promise<void>;
}

/** The letters and digits the real service makes codes from: none that read alike. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function userCode(): string {
  const pick = () => Array.from(randomBytes(4), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${pick()}-${pick()}`;
}

function readBytes(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => { chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) as Record<string, unknown> : {});
      } catch {
        resolve({});
      }
    });
  });
}

export async function startFakeRemoteService(): Promise<FakeRemoteService> {
  const READY: FakeStanding = { subscribed: true, address: null, next: 'chooseAddress' };
  const fake: FakeRemoteService = {
    url: '',
    calls: [],
    codes: [],
    hubKeys: new Set(),
    standing: { ...READY },
    down: false,
    setUp: false,
    helperFloor: null,
    helper: 'connect',
    routesTo: null,
    refuseSetUp: null,
    loseNextSetUpAnswer: false,
    secrets: [],
    backups: standInBackupService(),
    pushes: [],
    goneTokens: new Set(),
    passes: new Map(),
    endedSignIns: new Set(),
    givePass: (signIn) => {
      const pass = `hst_${randomBytes(32).toString('base64url')}`;
      fake.passes.set(pass, signIn);
      return pass;
    },
    moveHub: () => {
      fake.setUp = false;
      fake.standing = { ...fake.standing, next: 'setUp' };
    },
    takeAddressAway: () => {
      fake.setUp = false;
      fake.standing = { ...fake.standing, address: null, next: 'chooseAddress' };
    },
    approve: () => { newest().state = 'approved'; },
    refuse: () => { newest().state = 'refused'; },
    expire: () => { newest().state = 'expired'; },
    reset: () => {
      fake.calls.length = 0;
      fake.codes.length = 0;
      fake.hubKeys.clear();
      fake.standing = { ...READY };
      fake.down = false;
      fake.setUp = false;
      fake.helper = 'connect';
      fake.routesTo = null;
      fake.refuseSetUp = null;
      fake.loseNextSetUpAnswer = false;
      fake.secrets.length = 0;
      fake.backups = standInBackupService();
      fake.pushes.length = 0;
      fake.goneTokens.clear();
      fake.passes.clear();
    },
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };

  function newest(): FakeCode {
    const code = fake.codes[fake.codes.length - 1];
    if (!code) throw new Error('The hub has not asked for a code yet');
    return code;
  }

  /** A new secret, in the letters a real one is made of, that tells the stand-in helper how to behave. */
  function newSecret(): string {
    const secret = `standin_${fake.helper}_${fake.routesTo ? `to${fake.routesTo}_` : ''}${randomBytes(48).toString('base64url')}`;
    fake.secrets.push(secret);
    return secret;
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', fake.url);
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const refuse = (status: number, code: string) => send(status, { error: { code, message: code } });

      if (req.method === 'GET' && url.pathname === '/link') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><title>Fake website</title><h1>Link a Home Screens</h1><p data-testid="code">${url.searchParams.get('code') ?? ''}</p>`);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<!doctype html><title>Fake website</title><h1>Your account</h1>');
        return;
      }

      fake.calls.push(`${req.method} ${url.pathname}`);
      if (fake.down) {
        res.writeHead(502, { 'Content-Type': 'text/html' });
        res.end('<html>Bad gateway</html>');
        return;
      }
      // Backup storage is the stand-in the unit tests hold the hub to, behind this service's own keys.
      if (url.pathname.startsWith('/v1/hub/backups')) {
        const key = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
        if (!key || !fake.hubKeys.has(key)) return refuse(401, 'hub.notRecognised');
        fake.backups.subscribed = fake.standing.subscribed;
        const sent = await readBytes(req);
        const answer = await fake.backups.fetch(`${fake.url}${url.pathname}`, {
          method: req.method ?? 'GET',
          headers: {
            Authorization: `Bearer ${STAND_IN_HUB_KEY}`,
            ...(req.headers['content-length'] ? { 'Content-Length': req.headers['content-length'] } : {}),
            ...(req.headers.range ? { Range: req.headers.range } : {}),
          },
          ...(req.method === 'PUT' ? { body: new Uint8Array(sent) } : req.method === 'POST' ? { body: sent.toString('utf8') } : {}),
        });
        res.writeHead(answer.status, Object.fromEntries(answer.headers));
        res.end(Buffer.from(await answer.arrayBuffer()));
        return;
      }
      const body = req.method === 'POST' ? await readBody(req) : {};

      if (req.method === 'POST' && url.pathname === '/v1/link/start') {
        const code: FakeCode = {
          deviceCode: `hsd_${randomBytes(24).toString('base64url')}`,
          userCode: userCode(),
          label: typeof body.label === 'string' ? body.label : '',
          state: 'pending',
        };
        fake.codes.push(code);
        send(200, {
          deviceCode: code.deviceCode,
          userCode: code.userCode,
          verificationUri: `${fake.url}/link`,
          verificationUriComplete: `${fake.url}/link?code=${code.userCode}`,
          expiresIn: 1800,
          // The real service says 5; a spec should not have to wait that long.
          interval: 1,
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/v1/link/cancel') {
        const code = fake.codes.find((c) => c.deviceCode === body.deviceCode);
        if (!code || code.state !== 'pending') return send(200, { cancelled: false });
        code.state = 'expired';
        return send(200, { cancelled: true });
      }

      if (req.method === 'POST' && url.pathname === '/v1/link/poll') {
        const code = fake.codes.find((c) => c.deviceCode === body.deviceCode);
        if (!code || code.state === 'expired') return send(200, { status: 'expired' });
        if (code.state === 'refused') return send(200, { status: 'refused' });
        if (code.state === 'pending') return send(200, { status: 'pending', interval: 1 });
        // Approved: the key is handed over once, and the code is spent.
        const hubKey = `hsk_${randomBytes(32).toString('base64url')}`;
        fake.hubKeys.add(hubKey);
        code.state = 'expired';
        return send(200, { status: 'linked', hubKey });
      }

      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (url.pathname === '/v1/hub' || url.pathname.startsWith('/v1/hub/')) {
        if (!bearer || !fake.hubKeys.has(bearer)) return refuse(401, 'hub.notRecognised');
        if (req.method === 'GET' && url.pathname === '/v1/hub') {
          return send(200, {
            label: 'Home Screens',
            subscribed: fake.standing.subscribed,
            name: fake.standing.address ? new URL(fake.standing.address).hostname.split('.')[0] : null,
            address: fake.standing.address,
            setUp: fake.setUp,
            link: 'unknown',
            // Once the line is made nothing is left to do.
            next: fake.standing.next === 'setUp' && fake.setUp ? null : fake.standing.next,
            website: fake.url,
            helper: fake.helperFloor,
            nextUrl: fake.standing.next === 'subscribe' ? `${fake.url}/plan` : fake.standing.next === 'chooseAddress' ? `${fake.url}/address?hub=fake` : null,
          });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/unlink') {
          fake.hubKeys.delete(bearer);
          fake.setUp = false;
          return send(200, { linked: false });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/set-up') {
          if (fake.refuseSetUp) return refuse(fake.refuseSetUp.status, fake.refuseSetUp.code);
          if (!fake.standing.subscribed) return refuse(402, 'subscription.needed');
          if (!fake.standing.address) return refuse(409, 'address.needed');
          if (fake.setUp) return refuse(409, 'hub.alreadySetUp');
          fake.setUp = true;
          if (fake.loseNextSetUpAnswer) {
            fake.loseNextSetUpAnswer = false;
            res.destroy();
            return;
          }
          return send(200, {
            name: new URL(fake.standing.address).hostname.split('.')[0],
            address: fake.standing.address,
            connector: { kind: 'cloudflared', token: newSecret() },
          });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/rotate') {
          if (fake.refuseSetUp) return refuse(fake.refuseSetUp.status, fake.refuseSetUp.code);
          if (!fake.standing.subscribed) return refuse(402, 'subscription.needed');
          if (!fake.setUp) return refuse(409, 'hub.notSetUp');
          return send(200, { connector: { kind: 'cloudflared', token: newSecret() } });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/push') {
          if (!fake.standing.subscribed) return refuse(402, 'subscription.needed');
          const messages = body.messages as FakeRemoteService['pushes'];
          fake.pushes.push(...messages);
          return send(200, { results: messages.map(({ token }) => ({ status: fake.goneTokens.has(token) ? 'gone' : 'sent' })) });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/pass') {
          const pass = String(body.pass);
          const signIn = fake.passes.get(pass);
          if (!signIn) return refuse(404, 'pass.notGood');
          fake.passes.delete(pass);
          return send(200, { signIn, ageMs: 0 });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/sign-ins') {
          return send(200, { ended: (body.signIns as string[]).filter((signIn) => fake.endedSignIns.has(signIn)) });
        }
        if (req.method === 'POST' && url.pathname === '/v1/hub/cut-off') {
          fake.setUp = false;
          return send(200, { setUp: false, link: 'none' });
        }
      }
      refuse(404, 'request.notFound');
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
}
