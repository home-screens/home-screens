import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { NextRequest } from 'next/server';
import { clearAuthCache, createSessionCookie, readAuthState, setIpAllowlistConfig, setPassword } from '@/lib/auth';
import { sessionCookieName } from '@/lib/session-cookie';
import { saveHubLink, savePendingLink } from '@/lib/remote-access-data';
import { silenceConsole } from '@/test-utils';
import { forgetOutsideTries, OUTSIDE_WRONG_TRIES, SIGN_IN_WINDOW_MS } from '@/lib/outside-sign-in';
import { GET, DELETE } from '../route';
import { POST as SIGN_IN } from '../../auth/login/route';
import { POST as START, DELETE as CANCEL } from '../link/route';

/** The address the home has on the internet: a sign-in made through the remote door is good there and nowhere else. */
const OUTSIDE = 'smith.example';

/**
 * The four handlers under /api/remote-access, run for real over a sandboxed
 * data folder with a made-up service behind `fetch`. The link route's own
 * test file covers starting and cancelling; this one covers the switch, the
 * read and stop-and-remove.
 */

const DATA = () => path.join(process.cwd(), 'data');
const FILE = () => path.join(DATA(), 'remote-access.json');
const SERVICE = 'https://api.remote.test';
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const DEVICE_CODE = `hsd_${'d'.repeat(40)}`;
const GOOD_PASSWORD = 'the kettle is blue';

silenceConsole();

/** What the made-up service answers, by path. */
let answers: Record<string, () => Response>;
let asked: Array<{ path: string; auth: string | null }>;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function request(method: string, url: string, opts: { remote?: boolean; signedIn?: boolean } = {}): Promise<NextRequest> {
  const headers = new Headers();
  if (opts.remote) {
    headers.set('x-hs-remote', '1');
    headers.set('host', OUTSIDE);
  }
  if (opts.signedIn !== false) {
    const state = await readAuthState();
    if (state.cookieSecret) headers.set('cookie', `${sessionCookieName(opts.remote ? 'remote' : 'home')}=${createSessionCookie(state.cookieSecret, false, state.sessionEpoch, opts.remote ? OUTSIDE : undefined)}`);
  }
  return new NextRequest(`http://localhost${url}`, { method, headers });
}

/** A fresh hub: the controller a running hub keeps is thrown away with its timers. */
function freshController(): void {
  const state = (globalThis as Record<symbol, { controller?: unknown; helper?: unknown } | undefined>)[Symbol.for('home-screens.remote-access.v1')];
  if (state) {
    delete state.controller;
    delete state.helper;
  }
}

beforeEach(async () => {
  // Only the two files these tests are about: the hub's record of what was
  // done is written a moment later and must not be raced for the folder.
  await fs.mkdir(DATA(), { recursive: true });
  await Promise.all(['auth.json', 'remote-access.json'].map((name) => fs.rm(path.join(DATA(), name), { force: true })));
  clearAuthCache();
  freshController();
  forgetOutsideTries();
  asked = [];
  answers = {
    '/v1/hub': () => json({ label: 'Kitchen', subscribed: true, name: 'smith', address: 'https://smith.remote.test', setUp: false, next: 'setUp', website: 'https://account.remote.test' }),
    '/v1/hub/unlink': () => json({ linked: false }),
  };
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', SERVICE);
  // The same answer on every computer the tests run on: a helper that came with the install.
  vi.stubEnv('HS_REMOTE_HELPER_PATH', '/opt/home-screens/remote-helper');
  vi.stubEnv('HS_RELAY_HELPER_PATH', '/opt/home-screens/relay-helper');
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (url.origin !== SERVICE) throw new Error(`unexpected request to ${url.origin}`);
    asked.push({ path: url.pathname, auth: new Headers(init?.headers).get('authorization') });
    const answer = answers[url.pathname];
    if (!answer) throw new TypeError('fetch failed');
    return answer();
  }));
});

afterEach(() => {
  freshController();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('a hub that does not offer remote access', () => {
  it('answers 404 on every handler, signed in or not, and writes nothing', async () => {
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    await setPassword(GOOD_PASSWORD);
    const kept = async () => (await fs.readdir(DATA())).filter((name) => name.startsWith('remote-access')).sort();
    const before = await kept();
    expect(before).toEqual([]);
    const handlers = [['GET', GET, '/api/remote-access'], ['DELETE', DELETE, '/api/remote-access'], ['POST', START, '/api/remote-access/link'], ['DELETE', CANCEL, '/api/remote-access/link']] as const;
    for (const [method, handler, url] of handlers) {
      for (const signedIn of [true, false]) {
        const res = await handler(await request(method, url, { signedIn }));
        expect(res.status, `${method} ${url}`).toBe(404);
        expect(await res.json()).toEqual({ error: 'Not found' });
      }
    }
    expect(await kept()).toEqual(before);
    expect(asked).toEqual([]);
  });

  it('is what any value but 1 means', async () => {
    for (const value of ['0', 'true', 'yes']) {
      vi.stubEnv('HS_REMOTE_ACCESS', value);
      expect((await GET(await request('GET', '/api/remote-access'))).status, value).toBe(404);
    }
  });
});

describe('GET /api/remote-access', () => {
  it('asks for a sign-in once the hub has a password', async () => {
    await setPassword(GOOD_PASSWORD);
    expect((await GET(await request('GET', '/api/remote-access', { signedIn: false }))).status).toBe(401);
  });

  it('says a hub with no password is blocked, and makes no file to say it', async () => {
    const res = await GET(await request('GET', '/api/remote-access'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      password: 'none', onlyAllowedNetworks: false, fromOutside: false, signInPausedUntil: null, canUpdateItself: true, serviceConfigured: true, helper: 'provided', ended: null, linking: null, linked: null,
    });
    await expect(fs.stat(FILE())).rejects.toThrow();
  });

  it.each([
    ['mypassword8', 'short'],
    ['password1234', 'common'],
    [GOOD_PASSWORD, 'ok'],
  ])('tells a password that is %s apart as %s', async (password, standing) => {
    await setPassword(password);
    expect((await (await GET(await request('GET', '/api/remote-access'))).json()).password).toBe(standing);
  });

  it('says "Only allow these networks" is on only once the list turns anyone away', async () => {
    await setPassword(GOOD_PASSWORD);
    await setIpAllowlistConfig({ allowlist: [], bypassAuth: false, restrictAccess: true });
    clearAuthCache();
    expect((await (await GET(await request('GET', '/api/remote-access'))).json()).onlyAllowedNetworks).toBe(false);
    await setIpAllowlistConfig({ allowlist: ['192.168.1.0/24'], bypassAuth: false, restrictAccess: true });
    clearAuthCache();
    expect((await (await GET(await request('GET', '/api/remote-access'))).json()).onlyAllowedNetworks).toBe(true);
  });

  it('says there is no service to reach when the hub was told no address', async () => {
    vi.stubEnv('HS_REMOTE_SERVICE_URL', '');
    expect((await (await GET(await request('GET', '/api/remote-access'))).json()).serviceConfigured).toBe(false);
  });

  it('shows the code while linking, and never the long code', async () => {
    await setPassword(GOOD_PASSWORD);
    await savePendingLink({
      deviceCode: DEVICE_CODE, userCode: 'ABCD-2345', label: 'Kitchen',
      linkUrl: 'https://account.remote.test/link?code=ABCD-2345', startedAt: Date.now(), expiresAt: Date.now() + 1_800_000,
    });
    const text = await (await GET(await request('GET', '/api/remote-access'))).text();
    expect(JSON.parse(text).linking).toMatchObject({ userCode: 'ABCD-2345', label: 'Kitchen', linkUrl: 'https://account.remote.test/link?code=ABCD-2345' });
    expect(text).not.toContain(DEVICE_CODE);
    expect(text).not.toContain('hsd_');
  });

  it('says where a linked hub stands, and never its key', async () => {
    await setPassword(GOOD_PASSWORD);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
    const text = await (await GET(await request('GET', '/api/remote-access'))).text();
    expect(JSON.parse(text).linked).toEqual({
      label: 'Kitchen', reachable: true, keyRefused: false, step: 'ready', address: 'https://smith.remote.test', website: 'https://account.remote.test', nextUrl: null, helperStopsOn: null,
      access: {
        state: 'off', step: null, problem: null, stopped: null, everOn: false,
        link: 'notConnected', starting: false, retrying: false, linkSince: expect.any(Number), lastConnectedAt: null, lastOpenedAt: null,
      },
    });
    expect(text).not.toContain(HUB_KEY);
    expect(text).not.toContain('hsk_');
    // The hub asked the service, with the key as the bearer, and then told it
    // its name: the service called it "Kitchen" and this computer is not called that.
    expect(asked).toEqual([{ path: '/v1/hub', auth: `Bearer ${HUB_KEY}` }, { path: '/v1/hub/label', auth: `Bearer ${HUB_KEY}` }]);
  });

  it('can be read from outside the home, and says that is where it was read from', async () => {
    await setPassword(GOOD_PASSWORD);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
    const res = await GET(await request('GET', '/api/remote-access', { remote: true }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text).fromOutside).toBe(true);
    expect(text).not.toContain(HUB_KEY);
  });

  describe('signing in from outside paused', () => {
    const VISITORS = ['198.51.100.7', '203.0.113.99', '2001:db8:aa:bb::5'];

    /** A wrong password typed from outside, as the door hands it on. */
    function wrongTry(from: string): Promise<Response> {
      return SIGN_IN(new NextRequest('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'x-hs-remote': '1', 'x-hs-client-ip': from, 'content-type': 'application/json' },
        body: JSON.stringify({ password: 'not the password' }),
      }));
    }

    it('says when it ends and nothing else: no count, and nothing of who tried', async () => {
      await setPassword(GOOD_PASSWORD);
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
      const before = await (await GET(await request('GET', '/api/remote-access'))).json();
      expect(before.signInPausedUntil).toBeNull();

      const started = Date.now();
      for (let i = 0; i < OUTSIDE_WRONG_TRIES; i++) {
        // No one address reaches its own limit: this is the count of all of them together.
        expect((await wrongTry(VISITORS[i % VISITORS.length])).status, `try ${i + 1}`).toBe(401);
      }
      expect((await wrongTry('192.0.2.200')).status).toBe(429);

      for (const remote of [false, true]) {
        const text = await (await GET(await request('GET', '/api/remote-access', { remote }))).text();
        const status = JSON.parse(text);
        expect(status.signInPausedUntil).toBeGreaterThanOrEqual(started + SIGN_IN_WINDOW_MS);
        expect(status.signInPausedUntil).toBeLessThanOrEqual(Date.now() + SIGN_IN_WINDOW_MS);
        // The whole answer is the same as before the pause, but for the one time.
        expect({ ...status, signInPausedUntil: null, fromOutside: false, linked: { ...status.linked, access: null } })
          .toEqual({ ...before, linked: { ...before.linked, access: null } });
        expect(Object.keys(status.linked.access).sort()).toEqual(Object.keys(before.linked.access).sort());
        // Every field the page is sent, by name: a new one has to be put here, and so looked at.
        expect(Object.keys(status).sort()).toEqual([
          'canUpdateItself', 'ended', 'fromOutside', 'helper', 'linked', 'linking', 'onlyAllowedNetworks', 'password', 'serviceConfigured', 'signInPausedUntil',
        ]);
        expect(Object.keys(status.linked.access).sort()).toEqual([
          'everOn', 'lastConnectedAt', 'lastOpenedAt', 'link', 'linkSince', 'problem', 'retrying', 'starting', 'state', 'step', 'stopped',
        ]);
        for (const visitor of [...VISITORS, '192.0.2.200', '198.51.100', '203.0.113', '2001:db8']) expect(text).not.toContain(visitor);
      }
    }, 30_000);

    it('is not set off by wrong passwords typed at home', async () => {
      await setPassword(GOOD_PASSWORD);
      for (let i = 0; i < OUTSIDE_WRONG_TRIES; i++) {
        await SIGN_IN(new NextRequest('http://localhost/api/auth/login', {
          method: 'POST',
          headers: { 'x-hs-remote': '0', 'x-hs-client-ip': `192.168.1.${i + 10}`, 'content-type': 'application/json' },
          body: JSON.stringify({ password: 'not the password' }),
        }));
      }
      expect((await (await GET(await request('GET', '/api/remote-access'))).json()).signInPausedUntil).toBeNull();
    }, 30_000);
  });

  it('marks a linked hub whose service cannot be reached, and keeps the key', async () => {
    await setPassword(GOOD_PASSWORD);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
    delete answers['/v1/hub'];
    expect((await (await GET(await request('GET', '/api/remote-access'))).json()).linked).toMatchObject({ reachable: false, step: null });
    expect(await fs.readFile(FILE(), 'utf8')).toContain(HUB_KEY);
  });
});

describe('DELETE /api/remote-access (stop and remove)', () => {
  beforeEach(async () => {
    await setPassword(GOOD_PASSWORD);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1 });
  });

  it('unlinks at the service, forgets the key, and answers the page a hub that is not linked', async () => {
    const res = await DELETE(await request('DELETE', '/api/remote-access'));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ linked: null, linking: null, ended: null });
    expect(asked).toEqual([{ path: '/v1/hub/unlink', auth: `Bearer ${HUB_KEY}` }]);
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
  });

  it('is refused from outside the home, whoever is signed in', async () => {
    const res = await DELETE(await request('DELETE', '/api/remote-access', { remote: true }));
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('remoteAccess.homeOnly');
    expect(asked).toEqual([]);
    expect(await fs.readFile(FILE(), 'utf8')).toContain(HUB_KEY);
  });

  it('is refused without a sign-in', async () => {
    expect((await DELETE(await request('DELETE', '/api/remote-access', { signedIn: false }))).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it('says the hub is still linked when the service cannot be told, and never puts the key in the refusal', async () => {
    delete answers['/v1/hub/unlink'];
    const res = await DELETE(await request('DELETE', '/api/remote-access'));
    expect(res.status).toBe(503);
    const text = await res.text();
    expect(JSON.parse(text).code).toBe('remoteAccess.stillLinked');
    expect(text).not.toContain(HUB_KEY);
    expect(await fs.readFile(FILE(), 'utf8')).toContain(HUB_KEY);
  });

  it('still works while the password is in the way: taking remote access off is never blocked', async () => {
    await setPassword('mypassword8');
    expect((await DELETE(await request('DELETE', '/api/remote-access'))).status).toBe(200);
  });
});
