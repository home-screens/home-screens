import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import net, { type AddressInfo } from 'net';
import path from 'path';
import { NextRequest } from 'next/server';
import { clearAuthCache, createSessionCookie, getIpAllowlistConfig, readAuthState, setPassword, verifyPassword } from '@/lib/auth';
import { sessionCookieName } from '@/lib/session-cookie';
import { saveHubLink } from '@/lib/remote-access-data';
import { remoteAccess } from '@/lib/remote-access-runtime';
import { closeRemoteDoorForAccess, remoteDoorFacts } from '@/lib/remote-door';
import { silenceConsole } from '@/test-utils';
import { GET, DELETE as REMOVE } from '../../route';
import { POST as TURN_ON, DELETE as TURN_OFF } from '../route';
import { PUT as SAVE_NETWORKS } from '../../../auth/ip-allowlist/route';
import { POST as PASSWORD } from '../../../auth/password/route';

/** The address the home has on the internet: a sign-in made through the remote door is good there and nowhere else. */
const OUTSIDE = 'smith.example';

/**
 * Turning remote access on and off through the real handlers, the real
 * controller, the real door and a real child process: the stand-in helper
 * the E2E specs use, named by HS_REMOTE_HELPER_PATH. Only the service is
 * made up, behind `fetch`. The family's "address" is the door itself, so
 * the hub's check of its address really goes out and comes back in.
 */

const DATA = () => path.join(process.cwd(), 'data');
const FILE = () => path.join(DATA(), 'remote-access.json');
const AUDIT = () => path.join(DATA(), 'audit.log');
const HELPER_DIR = () => path.join(DATA(), 'remote-helper');
const HELPER_LOG = () => path.join(HELPER_DIR(), 'stand-in-helper.log');
const STAND_IN = path.join(process.env.HS_REPO_ROOT ?? path.resolve(__dirname, '../../../../../..'), 'e2e', 'helpers', 'stand-in-remote-helper.mjs');
// On the home network, as the address is: a service out on the internet may not name an address at home.
const SERVICE = 'http://remote-service.local';
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const GOOD_PASSWORD = 'the kettle is blue';
const SECRET = `standin_connect_${'S3cr3t'.repeat(12)}`;

silenceConsole();

let doorPort = 0;
let answers: Record<string, () => Response>;
let asked: string[];
const realFetch = globalThis.fetch;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function request(method: string, url: string, opts: { remote?: boolean; signedIn?: boolean; body?: unknown } = {}): Promise<NextRequest> {
  const headers = new Headers();
  if (opts.remote) {
    headers.set('x-hs-remote', '1');
    headers.set('host', OUTSIDE);
  }
  if (opts.body !== undefined) headers.set('content-type', 'application/json');
  if (opts.signedIn !== false) {
    const state = await readAuthState();
    if (state.cookieSecret) headers.set('cookie', `${sessionCookieName(opts.remote ? 'remote' : 'home')}=${createSessionCookie(state.cookieSecret, false, state.sessionEpoch, opts.remote ? OUTSIDE : undefined)}`);
  }
  return new NextRequest(`http://localhost${url}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
}

function freshRuntime(): void {
  const state = (globalThis as Record<symbol, { controller?: unknown; helper?: unknown } | undefined>)[Symbol.for('home-screens.remote-access.v1')];
  if (state) {
    delete state.controller;
    delete state.helper;
  }
}

async function freePort(): Promise<number> {
  const probe = net.createServer();
  const port = await new Promise<number>((resolve) => probe.listen(0, '127.0.0.1', () => resolve((probe.address() as AddressInfo).port)));
  await new Promise((r) => probe.close(r));
  return port;
}

const status = async () => (await (await GET(await request('GET', '/api/remote-access'))).json()) as {
  helper: string; linked: { address: string | null; access: { state: string; step: string | null; problem: string | null; stopped: string | null; link: string } } | null;
};

async function until(what: () => Promise<boolean>, words: string): Promise<void> {
  for (let i = 0; i < 300; i++) {
    if (await what()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`never happened: ${words}`);
}

const helperNotes = async () => (await fs.readFile(HELPER_LOG(), 'utf8').catch(() => '')).split('\n').filter(Boolean)
  .map((line) => JSON.parse(line) as { event: string; pid: number; args?: string[]; env?: Record<string, string>; signal?: string });

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

beforeEach(async () => {
  await fs.mkdir(DATA(), { recursive: true });
  await Promise.all(['auth.json', 'remote-access.json', 'remote-helper'].map((name) => fs.rm(path.join(DATA(), name), { recursive: true, force: true })));
  clearAuthCache();
  freshRuntime();
  doorPort = await freePort();
  asked = [];
  handedOver = SECRET;
  let setUp = false;
  answers = {
    '/v1/hub': () => json({ label: 'Kitchen', subscribed: true, name: 'smith', address: `http://127.0.0.1:${doorPort}`, setUp, next: setUp ? null : 'setUp', website: 'https://account.remote.test' }),
    '/v1/hub/set-up': () => { setUp = true; return json({ name: 'smith', address: `http://127.0.0.1:${doorPort}`, connector: { kind: 'cloudflared', token: handedOver } }); },
    '/v1/hub/unlink': () => json({ linked: false }),
  };
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', SERVICE);
  vi.stubEnv('HS_REMOTE_HELPER_PATH', STAND_IN);
  vi.stubEnv('HS_RELAY_HELPER_PATH', STAND_IN);
  vi.stubEnv('HS_REMOTE_PORT', String(doorPort));
  // The made-up service sends visitors to this hub's door, wherever the test put it.
  vi.stubEnv('HS_REMOTE_SERVICE_PORT', String(doorPort));
  vi.stubEnv('PORT', '3000');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    // The helper's own answer and the hub's check of its address are real requests on this computer.
    if (url.hostname === '127.0.0.1') return realFetch(input, init);
    if (url.origin !== SERVICE) throw new Error(`unexpected request to ${url.origin}`);
    asked.push(url.pathname);
    const answer = answers[url.pathname];
    if (!answer) throw new TypeError('fetch failed');
    return answer();
  }));
  await setPassword(GOOD_PASSWORD);
  await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
});

afterEach(async () => {
  // Whatever a case left running is stopped before the next.
  // The service is told afterwards, in turn: answered here, and waited for by
  // the second turn-off, or a slow computer sends that request in the next case.
  answers['/v1/hub/cut-off'] = () => json({ linked: true });
  await remoteAccess().turnOff().catch(() => {});
  await remoteAccess().turnOff().catch(() => {});
  await closeRemoteDoorForAccess();
  freshRuntime();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The secret the service hands over at set-up, which tells the stand-in helper how to behave. */
let handedOver = SECRET;

async function turnedOn(): Promise<void> {
  const res = await TURN_ON(await request('POST', '/api/remote-access/on'));
  expect(res.status).toBe(200);
  await until(async () => (await status()).linked?.access.state === 'on', 'on');
}

describe('POST /api/remote-access/on', () => {
  it('turns on: the helper runs, the door opens, the address is seen to lead home, and no answer holds a secret', async () => {
    const res = await TURN_ON(await request('POST', '/api/remote-access/on'));
    expect(res.status).toBe(200);
    const first = await res.text();
    await until(async () => (await status()).linked?.access.state === 'on', 'on');
    await until(async () => (await status()).linked?.access.link === 'connected', 'connected');
    const now = await status();
    expect(now.helper).toBe('provided');
    expect(now.linked).toMatchObject({ address: `http://127.0.0.1:${doorPort}`, access: { state: 'on', step: null, problem: null, stopped: null } });
    expect(remoteDoorFacts().open).toBe(true);
    expect(asked).toContain('/v1/hub/set-up');

    for (const text of [first, JSON.stringify(now), await fs.readFile(FILE(), 'utf8')]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toContain('standin_');
    }
    expect(JSON.stringify(now)).not.toContain(HUB_KEY);

    // The secret is in one file only the hub can read, and the helper was handed the file.
    const secretFile = path.join(HELPER_DIR(), 'secret');
    expect((await fs.readFile(secretFile, 'utf8')).trim()).toBe(SECRET);
    expect((await fs.stat(secretFile)).mode & 0o777).toBe(0o600);
    expect((await fs.stat(HELPER_DIR())).mode & 0o777).toBe(0o700);
    const [started] = await helperNotes();
    expect(started.args).toEqual(['tunnel', '--no-autoupdate', '--config', '/dev/null', '--metrics', expect.stringMatching(/^127\.0\.0\.1:\d+$/), '--loglevel', 'info', '--grace-period', '3s', 'run', '--token-file', secretFile]);
    expect(JSON.stringify(started.args)).not.toContain(SECRET);
    expect(Object.keys(started.env ?? {}).filter((name) => !name.startsWith('__CF')).sort()).toEqual(['HOME', 'NO_AUTOUPDATE', 'PATH']);
    expect(JSON.stringify(started.env)).not.toContain(SECRET);
    expect(started.env?.HOME).toBe(HELPER_DIR());
    // The hub keeps a note of which helper it is running, so one left behind by a hub that died can be found.
    expect((await fs.readFile(path.join(HELPER_DIR(), 'helper.pid'), 'utf8')).trim()).toBe(String(started.pid));
    await TURN_OFF(await request('DELETE', '/api/remote-access/on'));
    expect(await fs.stat(path.join(HELPER_DIR(), 'helper.pid')).catch(() => null)).toBeNull();
  });

  it.each([
    ['POST', TURN_ON], ['DELETE', TURN_OFF],
  ] as const)('%s is refused from outside the home, and without a sign-in', async (method, handler) => {
    const outside = await handler(await request(method, '/api/remote-access/on', { remote: true }));
    expect(outside.status).toBe(403);
    expect((await outside.json()).code).toBe('remoteAccess.homeOnly');
    expect((await handler(await request(method, '/api/remote-access/on', { signedIn: false }))).status).toBe(401);
    expect(asked).toEqual([]);
    expect(await fs.stat(HELPER_DIR()).catch(() => null)).toBeNull();
    expect(remoteDoorFacts().open).toBe(false);
  });

  it('answers 404 on a hub that does not offer remote access', async () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    expect((await TURN_ON(await request('POST', '/api/remote-access/on'))).status).toBe(404);
    expect((await TURN_OFF(await request('DELETE', '/api/remote-access/on'))).status).toBe(404);
  });

  it('is refused on a hub that is not linked, while the password is in the way, and with no helper for the computer', async () => {
    await setPassword('mypassword8');
    const blocked = await TURN_ON(await request('POST', '/api/remote-access/on'));
    expect([blocked.status, (await blocked.json()).code]).toEqual([409, 'remoteAccess.blocked']);
    await setPassword(GOOD_PASSWORD);

    // Either one missing is enough: the service may send this hub to Cloudflare or to its relays.
    for (const missing of ['HS_REMOTE_HELPER_PATH', 'HS_RELAY_HELPER_PATH']) {
      vi.stubEnv(missing, 'not-a-whole-path');
      freshRuntime();
      const none = await TURN_ON(await request('POST', '/api/remote-access/on'));
      expect([none.status, (await none.json()).code], missing).toEqual([409, 'remoteAccess.cannotRun']);
      expect((await status()).helper, missing).toBe('none');
      vi.stubEnv(missing, STAND_IN);
    }

    freshRuntime();
    await fs.rm(FILE(), { force: true });
    const unlinked = await TURN_ON(await request('POST', '/api/remote-access/on'));
    expect([unlinked.status, (await unlinked.json()).code]).toEqual([409, 'remoteAccess.notLinked']);
    expect(asked).not.toContain('/v1/hub/set-up');
  });

  it('is refused, in so many words and before the service is asked for anything, when the door is not where the service sends visitors', async () => {
    // A real install: the service always sends visitors to port 3001, and this hub's door was moved.
    vi.stubEnv('HS_REMOTE_SERVICE_PORT', '');
    const res = await TURN_ON(await request('POST', '/api/remote-access/on'));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'remoteAccess.doorMoved', error: expect.stringContaining('3001') });
    expect(asked).not.toContain('/v1/hub/set-up');
    expect(await helperNotes()).toEqual([]);
    expect(remoteDoorFacts().open).toBe(false);
    expect((await status()).linked?.access.state).toBe('off');
  });

  it('says the door could not open when its port is taken, and never starts the helper', async () => {
    const squatter = net.createServer();
    await new Promise<void>((resolve) => squatter.listen(doorPort, '127.0.0.1', resolve));
    try {
      await TURN_ON(await request('POST', '/api/remote-access/on'));
      await until(async () => (await status()).linked?.access.state === 'failed', 'failed');
      expect((await status()).linked?.access).toMatchObject({ step: 'start', problem: 'doorTaken' });
      expect(await helperNotes()).toEqual([]);
    } finally {
      await new Promise((r) => squatter.close(r));
    }
  });
});

describe('DELETE /api/remote-access/on', () => {
  it('stops the helper cleanly and shuts the door, and keeps the link and the secret', async () => {
    await turnedOn();
    const res = await TURN_OFF(await request('DELETE', '/api/remote-access/on'));
    expect(res.status).toBe(200);
    expect((await res.json()).linked.access).toMatchObject({ state: 'off', stopped: null, everOn: true, link: 'notConnected' });
    expect(remoteDoorFacts().open).toBe(false);
    const notes = await helperNotes();
    expect(notes.map((n) => n.event)).toEqual(['started', 'stopped']);
    expect(notes[1].signal).toBe('SIGTERM');
    expect(alive(notes[0].pid)).toBe(false);
    expect((await fs.readFile(path.join(HELPER_DIR(), 'secret'), 'utf8')).trim()).toBe(SECRET);
    expect(await fs.readFile(FILE(), 'utf8')).toContain(HUB_KEY);
  });
});

describe('stop and remove while on', () => {
  it('stops the helper and deletes its secret before unlinking', async () => {
    await turnedOn();
    const [{ pid }] = await helperNotes();
    const res = await REMOVE(await request('DELETE', '/api/remote-access'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ linked: null });
    expect(alive(pid)).toBe(false);
    expect(remoteDoorFacts().open).toBe(false);
    expect(await fs.stat(HELPER_DIR()).catch(() => null)).toBeNull();
    expect(asked[asked.length - 1]).toBe('/v1/hub/unlink');
  });
});

describe('what turns remote access off by itself', () => {
  it('a password changed to a short one, as the password route answers', async () => {
    await turnedOn();
    const [{ pid }] = await helperNotes();
    // Asked first: nothing changes until the grown-up has agreed to remote access being turned off.
    const asks = await PASSWORD(await request('POST', '/api/auth/password', { body: { currentPassword: GOOD_PASSWORD, newPassword: 'mypassword8' } }));
    expect([asks.status, await asks.json()]).toEqual([409, expect.objectContaining({ code: 'remote_access_would_close', why: 'short', minLength: 12 })]);
    expect(await verifyPassword(GOOD_PASSWORD)).toBe(true);
    expect((await status()).linked?.access.state).toBe('on');
    expect(alive(pid)).toBe(true);

    const res = await PASSWORD(await request('POST', '/api/auth/password', { body: { currentPassword: GOOD_PASSWORD, newPassword: 'mypassword8', closeRemoteAccess: true } }));
    expect(res.status).toBe(200);
    expect((await status()).linked?.access).toMatchObject({ state: 'off', stopped: 'password' });
    expect(alive(pid)).toBe(false);
    expect(remoteDoorFacts().open).toBe(false);
    expect(await fs.readFile(FILE(), 'utf8')).toContain(HUB_KEY);
  });

  it('the password being removed', async () => {
    await turnedOn();
    const asks = await PASSWORD(await request('POST', '/api/auth/password', { body: { currentPassword: GOOD_PASSWORD, action: 'disable' } }));
    expect([asks.status, await asks.json()]).toEqual([409, expect.objectContaining({ code: 'remote_access_would_close', why: 'none' })]);
    expect(await verifyPassword(GOOD_PASSWORD)).toBe(true);
    expect((await status()).linked?.access.state).toBe('on');

    const res = await PASSWORD(await request('POST', '/api/auth/password', { body: { currentPassword: GOOD_PASSWORD, action: 'disable', closeRemoteAccess: true } }));
    expect(res.status).toBe(200);
    clearAuthCache();
    expect((await status()).linked?.access).toMatchObject({ state: 'off', stopped: 'password' });
    expect(remoteDoorFacts().open).toBe(false);
  });

  it('"Only allow these networks" being switched on, as the Security page saves it', async () => {
    await turnedOn();
    const save = { allowlist: ['127.0.0.0/8'], bypassAuth: false, restrictAccess: true, force: true, forceHubScreen: true };
    const asks = await SAVE_NETWORKS(await request('PUT', '/api/auth/ip-allowlist', { body: save }));
    expect([asks.status, await asks.json()]).toEqual([409, expect.objectContaining({ reason: 'remote_access_would_close' })]);
    expect((await getIpAllowlistConfig()).restrictAccess).toBe(false);
    expect((await status()).linked?.access.state).toBe('on');

    const res = await SAVE_NETWORKS(await request('PUT', '/api/auth/ip-allowlist', { body: { ...save, closeRemoteAccess: true } }));
    expect(res.status).toBe(200);
    const now = await status();
    expect(now.linked?.access).toMatchObject({ state: 'off', stopped: 'networks' });
    expect(remoteDoorFacts().open).toBe(false);
    // Nothing unlinked, and it will not turn on again while the switch is on.
    const again = await TURN_ON(await request('POST', '/api/remote-access/on'));
    expect([again.status, (await again.json()).code]).toEqual([409, 'remoteAccess.blocked']);
  });

  it('the switch going on over an empty list closes nothing, and the save that adds a network is the one that asks', async () => {
    await turnedOn();
    const empty = await SAVE_NETWORKS(await request('PUT', '/api/auth/ip-allowlist', { body: { allowlist: [], bypassAuth: false, restrictAccess: true } }));
    expect(empty.status).toBe(200);
    expect((await status()).linked?.access.state).toBe('on');
    const withOne = await SAVE_NETWORKS(await request('PUT', '/api/auth/ip-allowlist', { body: { allowlist: ['127.0.0.0/8'], bypassAuth: false, restrictAccess: true, force: true, forceHubScreen: true } }));
    expect([withOne.status, (await withOne.json()).reason]).toEqual([409, 'remote_access_would_close']);
    expect((await status()).linked?.access.state).toBe('on');
  });

  it('a strong new password changes with nothing asked, and remote access stays on', async () => {
    await turnedOn();
    const res = await PASSWORD(await request('POST', '/api/auth/password', { body: { currentPassword: GOOD_PASSWORD, newPassword: 'four green bottles on a wall' } }));
    expect(res.status).toBe(200);
    expect((await status()).linked?.access.state).toBe('on');
  });
});

describe('a helper told to send visitors somewhere other than the door', () => {
  async function closedForRouting(): Promise<void> {
    await until(async () => (await status()).linked?.access.state === 'off', 'off');
    const now = await status();
    expect(now.linked?.access).toMatchObject({ state: 'off', stopped: 'badRouting', everOn: false });
    expect(remoteDoorFacts().open).toBe(false);
    const [{ pid }] = await helperNotes();
    await until(async () => !alive(pid), 'the helper gone');
    // Stopped for good: it is not started again by itself.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect((await helperNotes()).filter((note) => note.event === 'started')).toHaveLength(1);
    expect((await fs.readFile(AUDIT(), 'utf8'))).toContain('"why":"badRouting"');
  }

  it('is stopped before the address is ever tried, when its routing leads to the hub\'s own port', async () => {
    handedOver = `standin_elsewhere_${'S3cr3t'.repeat(12)}`;
    expect((await TURN_ON(await request('POST', '/api/remote-access/on'))).status).toBe(200);
    await closedForRouting();
    // The start step never passed: the address was never seen to lead here.
    expect(JSON.parse(await fs.readFile(FILE(), 'utf8')).access).toMatchObject({ wanted: false, proved: false, stopped: 'badRouting' });
  }, 20_000);

  it('is stopped when it holds connections and will not say where they lead', async () => {
    handedOver = `standin_mute_${'S3cr3t'.repeat(12)}`;
    expect((await TURN_ON(await request('POST', '/api/remote-access/on'))).status).toBe(200);
    await closedForRouting();
  }, 20_000);

  it('is stopped within one look when its routing changes while remote access is on', async () => {
    await turnedOn();
    await until(async () => (await status()).linked?.access.link === 'connected', 'connected');
    await fs.writeFile(path.join(HELPER_DIR(), 'stand-in-reroute'), '');
    await closedForRouting();
    // It stays off until a grown-up turns it on, and turning on starts from the address being tried again.
    expect((await status()).linked?.access.state).toBe('off');
  }, 20_000);
});
