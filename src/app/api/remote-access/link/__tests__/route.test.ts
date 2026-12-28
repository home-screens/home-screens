import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { clearAuthCache, createSessionCookie, readAuthState, setIpAllowlistConfig, setPassword } from '@/lib/auth';
import { sessionCookieName } from '@/lib/session-cookie';
import { readRemoteAccess, saveHubLink } from '@/lib/remote-access-data';
import { silenceConsole } from '@/test-utils';
import { POST, DELETE } from '../route';

/** The address the home has on the internet: a sign-in made through the remote door is good there and nowhere else. */
const OUTSIDE = 'smith.example';

/**
 * Starting and cancelling a link, run for real over a sandboxed data folder
 * with a made-up service behind `fetch`. Timers are held still, so the hub's
 * own asking of the service never runs here: the controller's tests cover it.
 */

const DATA = () => path.join(process.cwd(), 'data');
const FILE = () => path.join(DATA(), 'remote-access.json');
const SERVICE = 'https://api.remote.test';
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const DEVICE_CODE = `hsd_${'d'.repeat(40)}`;
const GOOD_PASSWORD = 'the kettle is blue';

silenceConsole();

let start: () => Response;
let asked: Array<{ path: string; body: string | null }>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function request(method: string, opts: { remote?: boolean; signedIn?: boolean } = {}): Promise<NextRequest> {
  const headers = new Headers();
  if (opts.remote) {
    headers.set('x-hs-remote', '1');
    headers.set('host', OUTSIDE);
  }
  if (opts.signedIn !== false) {
    const state = await readAuthState();
    if (state.cookieSecret) headers.set('cookie', `${sessionCookieName(opts.remote ? 'remote' : 'home')}=${createSessionCookie(state.cookieSecret, false, state.sessionEpoch, opts.remote ? OUTSIDE : undefined)}`);
  }
  return new NextRequest('http://localhost/api/remote-access/link', { method, headers });
}

function freshController(): void {
  const state = (globalThis as Record<symbol, { controller?: unknown; helper?: unknown } | undefined>)[Symbol.for('home-screens.remote-access.v1')];
  if (state) {
    delete state.controller;
    delete state.helper;
  }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  // Only the two files these tests are about: the hub's record of what was
  // done is written a moment later and must not be raced for the folder.
  await fs.mkdir(DATA(), { recursive: true });
  await Promise.all(['auth.json', 'remote-access.json'].map((name) => fs.rm(path.join(DATA(), name), { force: true })));
  clearAuthCache();
  freshController();
  asked = [];
  start = () => json({
    deviceCode: DEVICE_CODE, userCode: 'ABCD-2345', verificationUri: 'https://account.remote.test/link',
    verificationUriComplete: 'https://account.remote.test/link?code=ABCD-2345', expiresIn: 1800, interval: 5,
  });
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', SERVICE);
  // The same answer on every computer the tests run on: a helper that came with the install.
  vi.stubEnv('HS_REMOTE_HELPER_PATH', '/opt/home-screens/remote-helper');
  vi.stubEnv('HS_RELAY_HELPER_PATH', '/opt/home-screens/relay-helper');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== SERVICE) throw new Error(`unexpected request to ${url.origin}`);
    asked.push({ path: url.pathname, body: typeof init?.body === 'string' ? init.body : null });
    if (url.pathname === '/v1/link/start') return start();
    throw new TypeError('fetch failed');
  }));
});

afterEach(() => {
  freshController();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/remote-access/link (start linking)', () => {
  it('asks the service for a code and answers the page the short one alone', async () => {
    await setPassword(GOOD_PASSWORD);
    const res = await POST(await request('POST'));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({
      password: 'ok',
      linked: null,
      linking: { userCode: 'ABCD-2345', linkUrl: 'https://account.remote.test/link?code=ABCD-2345', secondsLeft: 1800 },
    });
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain('hsd_');
    expect(asked).toEqual([{ path: '/v1/link/start', body: expect.stringContaining('"label"') }]);
    // The long code is the hub's to keep, in a file nobody else can read.
    expect((await readRemoteAccess()).linking?.deviceCode).toBe(DEVICE_CODE);
    expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
  });

  it('keeps the same code when asked twice', async () => {
    await setPassword(GOOD_PASSWORD);
    await POST(await request('POST'));
    expect((await POST(await request('POST'))).status).toBe(200);
    expect(asked).toHaveLength(1);
  });

  it.each([
    ['no password', null],
    ['a short password', 'mypassword8'],
    ['a common password', 'password1234'],
  ])('refuses with %s, before the service is asked anything', async (_name, password) => {
    if (password) await setPassword(password);
    const res = await POST(await request('POST'));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('remoteAccess.blocked');
    expect(asked).toEqual([]);
    await expect(fs.stat(FILE())).rejects.toThrow();
  });

  it('refuses a password the hub has not seen since it began keeping note', async () => {
    await setPassword(GOOD_PASSWORD);
    const { fitForOutside: _dropped, ...before } = await readAuthState();
    await fs.writeFile(path.join(DATA(), 'auth.json'), JSON.stringify(before));
    clearAuthCache();
    const res = await POST(await request('POST'));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('remoteAccess.blocked');
    expect(asked).toEqual([]);
  });

  it('refuses while "Only allow these networks" is turning people away', async () => {
    await setPassword(GOOD_PASSWORD);
    await setIpAllowlistConfig({ allowlist: ['192.168.1.0/24'], bypassAuth: false, restrictAccess: true });
    clearAuthCache();
    const res = await POST(await request('POST'));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('remoteAccess.blocked');
    expect(asked).toEqual([]);
  });

  it('is refused from outside the home, whoever is signed in', async () => {
    await setPassword(GOOD_PASSWORD);
    const res = await POST(await request('POST', { remote: true }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('remoteAccess.homeOnly');
    expect(asked).toEqual([]);
    await expect(fs.stat(FILE())).rejects.toThrow();
  });

  it('is refused without a sign-in', async () => {
    await setPassword(GOOD_PASSWORD);
    expect((await POST(await request('POST', { signedIn: false }))).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it('says so when the service cannot be reached, and keeps nothing', async () => {
    await setPassword(GOOD_PASSWORD);
    start = () => { throw new TypeError('fetch failed'); };
    const res = await POST(await request('POST'));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe('remoteAccess.serviceUnreachable');
    await expect(fs.stat(FILE())).rejects.toThrow();
  });

  it('says so when the hub was told no service address', async () => {
    await setPassword(GOOD_PASSWORD);
    vi.stubEnv('HS_REMOTE_SERVICE_URL', '');
    const res = await POST(await request('POST'));
    expect(res.status).toBe(503);
    expect(asked).toEqual([]);
  });

  it('passes on the service saying too many codes were asked for', async () => {
    await setPassword(GOOD_PASSWORD);
    start = () => json({ error: { code: 'request.tooMany', message: 'Slow down.' } }, 429);
    const res = await POST(await request('POST'));
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe('remoteAccess.tooMany');
  });

  it('refuses on a hub that is linked, and never names its key', async () => {
    await setPassword(GOOD_PASSWORD);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
    const res = await POST(await request('POST'));
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe('remoteAccess.alreadyLinked');
    expect(text).not.toContain(HUB_KEY);
  });
});

describe('DELETE /api/remote-access/link (cancel)', () => {
  it('stops waiting and answers a hub that is not linking', async () => {
    await setPassword(GOOD_PASSWORD);
    await POST(await request('POST'));
    const res = await DELETE(await request('DELETE'));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ linking: null, linked: null, ended: null });
    expect(text).not.toContain(DEVICE_CODE);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null, access: null });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is refused from outside the home', async () => {
    await setPassword(GOOD_PASSWORD);
    await POST(await request('POST'));
    const res = await DELETE(await request('DELETE', { remote: true }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('remoteAccess.homeOnly');
    expect((await readRemoteAccess()).linking).not.toBeNull();
  });

  it('is nothing to do, and makes no file, when no code is waited on', async () => {
    await setPassword(GOOD_PASSWORD);
    expect((await DELETE(await request('DELETE'))).status).toBe(200);
    await expect(fs.stat(FILE())).rejects.toThrow();
  });
});
