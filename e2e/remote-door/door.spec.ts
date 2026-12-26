import { test, expect, type APIRequestContext } from '@playwright/test';
import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { getFreePort, launchServer, type HsServer } from '../helpers/server';
import { baseConfig } from '../helpers/config-fixtures';
import { PNG_1X1 } from '../helpers/library';
import { REMOTE_OPEN_ROUTES } from '@/lib/remote-door-policy';

// What someone outside the home can reach. The hub answers a good deal with
// no sign-in on its own port, on purpose, for the home network: the kid
// chore page, a Pi asking for its kiosk files, the health check. None of it
// may be reachable through the remote door, and the walk below is built from
// the file tree so a route added next month is checked without anyone
// remembering to.

const PASSWORD = 'e2e-door-password-123';
const APP_ROOT = path.resolve(__dirname, '..', '..', 'src', 'app');

let server: HsServer;
let home: string;
let door: string;
let outside: APIRequestContext;
let signedIn: APIRequestContext;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }) => {
  const doorPort = await getFreePort();
  server = await launchServer({ 'config.json': baseConfig() }, { HS_REMOTE_DOOR: '1', HS_REMOTE_PORT: String(doorPort) });
  home = server.baseURL;
  door = `http://127.0.0.1:${doorPort}`;

  // A picture in the library, put there from home before any password.
  const atHome = await playwright.request.newContext({ baseURL: home, extraHTTPHeaders: { origin: home } });
  const upload = await atHome.post('/api/backgrounds', {
    multipart: { directory: 'door-test', file: { name: 'family.png', mimeType: 'image/png', buffer: PNG_1X1 } },
  });
  expect(upload.ok()).toBe(true);
  expect((await atHome.post('/api/auth/password', { data: { newPassword: PASSWORD } })).ok()).toBe(true);
  await atHome.dispose();

  outside = await playwright.request.newContext({ baseURL: door, extraHTTPHeaders: { origin: door } });
  signedIn = await playwright.request.newContext({ baseURL: door, extraHTTPHeaders: { origin: door } });
});

test.afterAll(async () => {
  await outside?.dispose();
  await signedIn?.dispose();
  await server?.stop();
});

/** Every `route.ts` and `page.tsx` under `src/app`, as the path a browser asks for. */
function everyAddress(): Array<{ path: string; page: boolean }> {
  const found: Array<{ path: string; page: boolean }> = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__') walk(full);
      } else if (entry.name === 'route.ts' || entry.name === 'page.tsx') {
        const segments = path.relative(APP_ROOT, dir).split(path.sep)
          // A route group names no part of the address.
          .filter((segment) => segment && !/^\(.*\)$/.test(segment))
          .map((segment) => segment.replace(/^\[\[?\.\.\..+?\]\]?$/, 'x/y').replace(/^\[.+\]$/, 'x'));
        found.push({ path: `/${segments.join('/')}`, page: entry.name === 'page.tsx' });
      }
    }
  };
  walk(APP_ROOT);
  return found;
}

function isOpen(method: string, pathname: string): boolean {
  return REMOTE_OPEN_ROUTES.some((route) =>
    route.methods.includes(method)
    && (route.path.endsWith('/') ? pathname.startsWith(route.path) && pathname.length > route.path.length : pathname === route.path));
}

/** Things a stranger might hold that are not a grown-up's sign-in. */
const NOT_A_SIGN_IN: Array<Record<string, string>> = [
  {},
  { cookie: 'hs-session=made-up.token' },
  { cookie: '__Host-hs-session=made-up.token' },
  { cookie: 'hs-display=some-wall.secret', authorization: 'Bearer some-display-key' },
];

test('the walk finds the app', () => {
  const addresses = everyAddress();
  // An empty walk (a moved folder) would pass everything below.
  expect(addresses.filter((a) => !a.page).length).toBeGreaterThan(100);
  expect(addresses.filter((a) => a.page).length).toBeGreaterThan(5);
  expect(addresses.map((a) => a.path)).toEqual(expect.arrayContaining(['/api/chores', '/api/health', '/chores', '/login']));
});

test('with no sign-in, the door refuses every route and page that is not on its open list', async () => {
  test.setTimeout(240_000);
  const wrong: string[] = [];
  let asked = 0;
  for (const address of everyAddress()) {
    for (const method of address.page ? ['GET'] : ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      if (isOpen(method, address.path)) continue;
      for (const held of NOT_A_SIGN_IN) {
        const res = await outside.fetch(address.path, {
          method,
          headers: { ...held, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) },
          data: method === 'GET' ? undefined : '{}',
          maxRedirects: 0,
        });
        asked += 1;
        if (res.status() !== 401) wrong.push(`${res.status()} ${method} ${address.path}`);
      }
    }
  }
  expect(asked).toBeGreaterThan(1000);
  expect([...new Set(wrong)], 'reachable from outside with no sign-in').toEqual([]);
});

test('a browser asking for a page is sent to the sign-in page', async () => {
  for (const page of ['/chores', '/display', '/editor', '/remote']) {
    const res = await outside.get(page, { headers: { accept: 'text/html' }, maxRedirects: 0 });
    expect(res.status(), page).toBe(307);
    expect(res.headers().location, page).toBe(`/login?from=${encodeURIComponent(page)}`);
  }
});

test('the open list still reaches the hub', async () => {
  expect((await outside.get('/login')).status()).toBe(200);
  const status = await outside.get('/api/auth/status');
  expect(status.status()).toBe(200);
  // Someone outside who has not signed in is told nothing about the display key.
  expect(await status.json()).toMatchObject({ authEnabled: true, authenticated: false, hasDisplayToken: false });
});

test('a request with no sign-in may not send a large body', async () => {
  const res = await outside.post('/api/auth/login', { data: { password: 'x'.repeat(20_000) } });
  expect(res.status()).toBe(413);
});

test('what the home network may have with no sign-in is unchanged on the hub\'s own port', async ({ playwright }) => {
  const atHome = await playwright.request.newContext({ baseURL: home });
  expect((await atHome.get('/api/chores')).status()).toBe(200);
  expect((await atHome.get('/api/health')).status()).toBe(200);
  expect((await atHome.get('/chores', { headers: { accept: 'text/html' } })).status()).toBe(200);
  await atHome.dispose();
  expect((await outside.get('/api/chores')).status()).toBe(401);
  expect((await outside.get('/api/health')).status()).toBe(401);
});

test('a grown-up signs in through the door, reads and saves', async ({ playwright }) => {
  const wrongTry = await outside.post('/api/auth/login', { data: { password: 'not-the-password' } });
  expect(wrongTry.status()).toBe(401);
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  // From outside the cookie is always marked for https only, whatever the
  // tunnel said about the scheme. This test talks to the door over plain
  // http, where a cookie jar will not send such a cookie back, so the
  // signed-in requests below carry it by hand as a browser on https would.
  const setCookie = login.headers()['set-cookie'] ?? '';
  // And it has the name a browser takes from the exact address only, so no
  // other address under the same parent can set one over it.
  expect(setCookie).toMatch(/^__Host-hs-session=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+; Secure$/);
  expect(setCookie).not.toMatch(/domain/i);
  // The same sign-in under the plain name, which such an address could set, is nobody here.
  const plain = setCookie.split(';')[0].replace('__Host-', '');
  expect((await outside.get('/api/config', { headers: { cookie: plain } })).status()).toBe(401);
  // At home the name is the plain one, as it always was.
  const atHome = await playwright.request.newContext({ baseURL: home, extraHTTPHeaders: { origin: home } });
  // Asked before this context holds a sign-in of its own.
  expect((await atHome.put('/api/config', { headers: { cookie: setCookie.split(';')[0] }, data: {} })).status()).toBe(401);
  const homeCookie = (await atHome.post('/api/auth/login', { data: { password: PASSWORD } })).headers()['set-cookie'] ?? '';
  expect(homeCookie).toMatch(/^hs-session=[^;]+; HttpOnly; SameSite=Lax; Path=\/; Max-Age=\d+$/);
  await atHome.dispose();
  // Signing out through the door takes away the door's cookie, by its own name.
  expect((await outside.post('/api/auth/logout')).headers()['set-cookie']).toBe('__Host-hs-session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Secure');
  await signedIn.dispose();
  signedIn = await playwright.request.newContext({
    baseURL: door,
    extraHTTPHeaders: { origin: door, cookie: setCookie.split(';')[0] },
  });

  const read = await signedIn.get('/api/config');
  expect(read.status()).toBe(200);
  // Nothing of the household's may be kept by a cache between it and the hub.
  expect(read.headers()['cache-control']).toBe('private, no-store');

  const saved = await signedIn.put('/api/config', { data: await read.json() });
  expect(saved.status()).toBe(200);
  // A write that names another site as its origin is still turned away.
  const foreign = await signedIn.put('/api/config', { data: await read.json(), headers: { origin: 'https://elsewhere.example' } });
  expect(foreign.status()).toBe(403);
});

test('the hub\'s own record says which things were done from outside', async () => {
  const lines = readFileSync(path.join(server.sandboxDir, 'data', 'audit.log'), 'utf-8').trim().split('\n').map((line) => JSON.parse(line) as { action: string; remote?: boolean });
  const of = (action: string) => lines.filter((line) => line.action === action);
  // The password was set from home in the setup; the sign-in above came through the door.
  expect(of('password_change').map((line) => line.remote)).toEqual([undefined]);
  expect(of('login_success').map((line) => line.remote)).toEqual([true]);
  expect(of('login_failure').map((line) => line.remote)).toEqual([true]);
  expect(of('remote_door_opened')).toHaveLength(1);
});

test('a family picture is refused with no sign-in and never left for a shared cache with one', async () => {
  const picture = '/api/backgrounds/serve?file=door-test%2Ffamily.png';
  expect((await outside.get(picture)).status()).toBe(401);
  const res = await signedIn.get(picture);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toBe('image/png');
  const rule = res.headers()['cache-control'];
  expect(rule).toContain('private');
  expect(rule).not.toContain('public');
});

test('what a Pi\'s own scripts ask for stays at home, even for a signed-in grown-up', async () => {
  const bundle = await signedIn.get('/api/display/kiosk-bundle?display=main');
  expect(bundle.status()).toBe(403);
  const stats = await signedIn.post('/api/display/hw-stats', { data: { displayId: 'main', hwStats: {} } });
  expect(stats.status()).toBe(403);
});

test('a visitor cannot write the hub\'s own marks on a request', async () => {
  const res = await outside.get('/api/chores', {
    headers: { 'x-hs-remote': '0', 'x-hs-client-ip': '127.0.0.1', 'x-middleware-subrequest': 'src/proxy:src/proxy:src/proxy' },
  });
  expect(res.status()).toBe(401);
  // The door's own secret, made up: the request reaches nothing, at the door as on the hub's own port.
  for (const base of [door, home]) {
    const pretending = await outside.get(`${base}/api/chores`, { headers: { 'x-hs-remote': '0', 'x-hs-door': 'a-guess', 'x-hs-client-ip': '127.0.0.1' } });
    expect([pretending.status(), await pretending.json()], base).toEqual([400, { error: 'Home Screens could not take that request.' }]);
  }
});

// Last on purpose: it changes the hub's password.
test('a password too short for the outside closes the door and leaves home as it was', async ({ playwright }) => {
  const atHome = await playwright.request.newContext({ baseURL: home, extraHTTPHeaders: { origin: home } });
  expect((await atHome.post('/api/auth/login', { data: { password: PASSWORD } })).ok()).toBe(true);
  const shorter = 'kettle-99';
  expect((await atHome.post('/api/auth/password', { data: { currentPassword: PASSWORD, newPassword: shorter } })).ok()).toBe(true);

  const page = await outside.get('/login', { headers: { accept: 'text/html' }, maxRedirects: 0 });
  expect(page.status()).toBe(403);
  expect(await page.text()).toContain('12 or more characters');
  expect((await outside.post('/api/auth/login', { data: { password: shorter } })).status()).toBe(403);
  expect((await signedIn.get('/api/config')).status()).toBe(403);

  // At home the shorter password is as good as ever.
  expect((await atHome.get('/api/config')).status()).toBe(200);
  await atHome.dispose();
});
