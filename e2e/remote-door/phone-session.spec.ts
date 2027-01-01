import { writeFileSync } from 'fs';
import path from 'path';
import { test, expect, request, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { baseConfig, choreChartModule, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { doorCookieForBrowser, seedFamily } from '../helpers/api';
import { getFreePort, launchServer, type HsServer } from '../helpers/server';

// What a phone signed in with its own key can do on the family's pages, on a
// running hub and through its real remote door: every tab works with nothing
// refused behind it, and everything a thief would want is refused. Then the
// same phone handed to a child.

const PASSWORD = 'e2e-phone-session-password';
const APP = 'HomeScreensApp/1.0 (iPhone)';
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env.HS_PHONE_SHOTS;

let server: HsServer;
let door: string;
let outside: APIRequestContext;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }) => {
  const doorPort = await getFreePort();
  server = await launchServer({
    'config.json': baseConfig({
      screens: [makeScreen('screen-1', 'Kitchen', [
        choreChartModule(), buildModuleInstance('meal-planner'), buildModuleInstance('notes'), buildModuleInstance('calendar'),
        buildModuleInstance('photo-slideshow', { photoSource: { kind: 'library', folder: '' } }),
      ])],
      settings: { autoBackup: { enabled: true }, backupReminder: { enabled: true, intervalDays: 1 } },
    }),
    'chores.json': { chores: [
      { id: 'dishes', name: 'Dishes', emoji: '', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['noah', 'mia'], rotation: 'fixed', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'bins', name: 'Take out the bins', emoji: '', points: 2, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['noah'], rotation: 'fixed', createdAt: '2026-01-01T00:00:00.000Z' },
    ] },
    'rewards.json': { rewards: [{ id: 'trip', name: 'Ice cream trip', emoji: '', cost: 5, description: '', memberIds: [], enabled: true }], balances: { mia: 20, noah: 20 }, redemptions: [] },
  }, { HS_REMOTE_DOOR: '1', HS_REMOTE_PORT: String(doorPort), HS_REMOTE_ACCESS: '1' });
  seedFamily(server.sandboxDir, [{ id: 'noah', name: 'Noah', color: '#22c55e' }, { id: 'mia', name: 'Mia', color: '#f59e0b' }]);
  door = `http://127.0.0.1:${doorPort}`;
  const atHome = await playwright.request.newContext({ baseURL: server.baseURL, extraHTTPHeaders: { origin: server.baseURL } });
  expect((await atHome.post('/api/auth/password', { data: { newPassword: PASSWORD } })).ok()).toBe(true);
  await atHome.dispose();
  outside = await playwright.request.newContext({ baseURL: door, extraHTTPHeaders: { origin: door } });
});

test.afterAll(async () => {
  await outside?.dispose();
  await server?.stop();
});

const cookieFrom = (header: string | undefined) => (header ?? '').split(';')[0];
const withKey = (key: string) => ({ authorization: `Bearer ${key}` });
const code = async (res: { json(): Promise<unknown> }) => (await res.json() as { code?: string }).code;

/**
 * Sign a phone in the way the app does: its own requests, its own user agent, no cookies kept.
 * Through the door, or at home when `base` is the hub's own address: a key is good at the one it was made at.
 */
async function signPhoneIn(name: string, base = door): Promise<{ id: string; key: string }> {
  // A context of its own: `outside` keeps the cookies it is sent, and a sign-in typed with a phone's cookie along is that phone's.
  const app = await request.newContext({ baseURL: base, extraHTTPHeaders: { 'user-agent': APP, origin: base } });
  try {
    const login = await app.post('/api/auth/login', { data: { password: PASSWORD, rememberMe: false } });
    expect(login.status()).toBe(200);
    const cookie = cookieFrom(login.headers()['set-cookie']);
    // The password typed into the app is worth the key and nothing else.
    expect((await app.get('/api/config', { headers: { cookie } })).status()).toBe(403);
    const made = await app.post('/api/phone/keys', { headers: { cookie }, data: { name, platform: 'ios' } });
    expect(made.status()).toBe(200);
    return await made.json() as { id: string; key: string };
  } finally {
    await app.dispose();
  }
}
/** The pages' sign-in for a key, asked at the address the key was made at. Neither is any good at the other. */
const sessionOf = async (key: string, base = door) => cookieFrom((await outside.post(`${base}/api/phone/session`, { headers: { ...withKey(key), origin: base } })).headers()['set-cookie']);
const setView = (key: string, view: unknown, password?: string, base = door) => outside.put(`${base}/api/phone/view`, { headers: { ...withKey(key), origin: base }, data: { view, ...(password ? { password } : {}) } });

/** The app's web view: its user agent and the phone's sign-in, noting every request the hub refuses and every script error. */
async function webView(browser: Browser, cookie: string, userAgent = APP): Promise<{ page: Page; refused: string[]; asked: Set<string> }> {
  const context = await browser.newContext({ viewport: PHONE, userAgent });
  await context.addCookies([doorCookieForBrowser(cookie, door)]);
  const page = await context.newPage();
  const refused: string[] = [];
  const asked = new Set<string>();
  page.on('response', (res) => {
    const { pathname } = new URL(res.url());
    asked.add(`${res.request().method()} ${pathname}`);
    if (res.status() === 401 || res.status() === 403) refused.push(`${res.status()} ${res.request().method()} ${pathname}`);
  });
  page.on('pageerror', (error) => refused.push(`script error: ${error.message}`));
  return { page, refused, asked };
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

test('a drawing somebody uploaded runs no script when it is opened by itself', async ({ browser }) => {
  const { key } = await signPhoneIn('Drawing');
  const cookie = await sessionOf(key);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/><script>document.documentElement.setAttribute("data-ran", "yes")</script></svg>';
  const send = (name: string, mimeType: string, headers: Record<string, string>) => outside.post('/api/backgrounds', { headers, multipart: { file: { name, mimeType, buffer: Buffer.from(svg) } } });
  // Not from a phone, whatever it is said to be.
  for (const type of ['image/svg+xml', 'image/png']) {
    const refused = await send('drawing.svg', type, { cookie });
    expect([refused.status(), await code(refused)], type).toEqual([400, 'library.badType']);
  }
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD, rememberMe: false } });
  const password = cookieFrom(login.headers()['set-cookie']);
  expect((await send('drawing.svg', 'image/svg+xml', { cookie: password })).status()).toBe(201);
  const { page } = await webView(browser, cookie);
  const opened = await page.goto(`${door}/api/backgrounds/serve?file=drawing.svg`);
  expect([opened?.status(), opened?.headers()['content-type']]).toEqual([200, 'image/svg+xml']);
  await expect(page.locator('rect')).toHaveCount(1);
  expect(await page.locator('svg').getAttribute('data-ran')).toBeNull();
  // The library is handed out at a second address too, for what is there when the hub starts.
  for (const url of [`${door}/backgrounds/default.svg`, `${server.baseURL}/backgrounds/default.svg`]) {
    const plain = await outside.get(url, { headers: { cookie: password } });
    expect([plain.status(), plain.headers()['content-security-policy']], url).toEqual([200, expect.stringMatching(/^default-src 'none';.*sandbox$/)]);
  }
  await page.context().close();
});

test('a sign-in somebody was sent at an old address opens nothing at the one the family has now', async () => {
  const { key } = await signPhoneIn('Moved iPhone');
  const old = { host: 'old.homescreens.link', origin: 'http://old.homescreens.link' };
  const asked = await outside.post('/api/phone/session', { headers: { ...withKey(key), ...old } });
  const cookie = cookieFrom(asked.headers()['set-cookie']);
  const typed = await outside.post('/api/auth/login', { headers: { cookie, ...old }, data: { password: PASSWORD } });
  expect([asked.status(), typed.status()]).toEqual([200, 200]);
  for (const held of [cookie, cookieFrom(typed.headers()['set-cookie'])]) {
    expect((await outside.get('/api/family', { headers: { cookie: held, ...old } })).status()).toBe(200);
    for (const base of [door, server.baseURL]) expect((await outside.get(`${base}/api/family`, { headers: { cookie: held } })).status(), base).toBe(401);
  }
  // A browser that typed the password there, and stayed signed in, is held to that address the same way.
  const stayed = await outside.post('/api/auth/login', { headers: old, data: { password: PASSWORD, rememberMe: true } });
  const browserCookie = cookieFrom(stayed.headers()['set-cookie']);
  expect((await outside.get('/api/family', { headers: { cookie: browserCookie, ...old } })).status()).toBe(200);
  expect((await outside.get('/api/family', { headers: { cookie: browserCookie } })).status()).toBe(401);
});

test('every tab works from outside with the phone\'s own sign-in, and nothing behind them is refused', async ({ browser }) => {
  test.setTimeout(120_000);
  const { key } = await signPhoneIn('Everyday iPhone');
  const { page, refused, asked } = await webView(browser, await sessionOf(key));
  const press = async (name: string | RegExp) => {
    const button = page.getByRole('button', { name }).or(page.getByRole('tab', { name })).first();
    await button.click();
  };

  // Each tab with something only it asks for, so none passes as an empty shell.
  const tabs = {
    today: '/api/today', control: '/api/display/status', timers: '/api/timers/routines', chores: '/api/chores', lists: '/api/todo/lists',
    calendar: '/api/calendar', notes: '/api/notes', meals: '/api/meals/data', photos: '/api/backgrounds/inventory',
  };
  for (const [tab, reads] of Object.entries(tabs)) {
    asked.clear();
    await page.goto(`${door}/remote?tab=${tab}`);
    expect(new URL(page.url()).pathname, tab).toBe('/remote');
    await expect.poll(() => [...asked], { message: tab }).toContain(`GET ${reads}`);
    if (tab === 'control') {
      await press('Settings');
      await expect(page.getByTestId('phone-app-settings')).toHaveAttribute('href', 'homescreens://settings');
      await expect(page.getByTestId('phone-kid-view')).toHaveAttribute('href', 'homescreens://kid-view');
      await expect(page.getByTestId('phone-kid-view')).toContainText('Hand this phone to a child');
      await expect(page.getByTestId('phone-kid-view')).toBeInViewport();
      await expect(page.getByTestId('remote-sign-out')).toHaveCount(0);
      await expect(page.getByTestId('remote-with-password')).toHaveAttribute('href', '/login?from=%2Fremote%3Fsettings%3D1&needs=password');
      // Nothing is offered that the hub would refuse.
      await expect(page.getByRole('dialog').getByRole('button', { name: /^(Restart|Reboot|Back ?up|Restore|Grown-up code)/ })).toHaveCount(0);
      await shot(page, 'settings-top');
      await press(/^Family/);
      await expect.poll(() => [...asked]).toContain('GET /api/family');
    }
    if (tab === 'chores') {
      await expect(page.getByTestId('phone-kid-view')).toBeVisible();
      await press('Manage');
      await press('Rewards');
      await expect(page.getByTestId('ask-first-switch').or(page.getByText('Ice cream trip')).first()).toBeVisible();
      await shot(page, 'rewards');
    }
  }
  expect(refused).toEqual([]);
  await page.context().close();
});

test('what outlasts a lost phone is refused, at the door and at home', async () => {
  const attacks: [string, string, unknown?][] = [
    // A way back in once the phone is removed, or a way to take over.
    ['POST', '/api/plugins/install', { url: 'https://example.com/plugin.tgz' }], ['POST', '/api/phone/keys', { name: 'Second', platform: 'ios' }],
    ['GET', '/api/secrets'], ['PUT', '/api/secrets', { openweathermap_key: 'x' }], ['GET', '/api/config'], ['PUT', '/api/config', baseConfig()],
    ['GET', '/api/auth/display-token'], ['POST', '/api/auth/display-token', {}], ['POST', '/api/auth/password', { action: 'disable', currentPassword: PASSWORD }],
    ['PUT', '/api/auth/ip-allowlist', { allowlist: [], bypassAuth: true, restrictAccess: false }], ['POST', '/api/backup', {}], ['GET', '/api/backup'],
    ['POST', '/api/system/power', { action: 'restart-service' }], ['GET', '/api/phones'], ['PUT', '/api/grown-up-code', { code: '1234' }], ['DELETE', '/api/grown-up-code/unlock'],
    // Letting in or removing a wall.
    ['POST', '/api/display/walls', { id: 'x', action: 'let-in' }], ['DELETE', '/api/display/walls?id=x'], ['POST', '/api/display/walls/keep', {}],
    ['GET', '/api/display/commands'], ['POST', '/api/display/reload', {}],
    ['GET', '/_next/image?url=%2Fbackgrounds%2Fx.jpg&w=640&q=75'],
  ];
  for (const base of [door, server.baseURL]) {
    const { key } = await signPhoneIn('Stolen iPhone', base);
    // The key opens nothing at the other address, the pages' sign-in least of all.
    const other = base === door ? server.baseURL : door;
    expect((await outside.post(`${other}/api/phone/session`, { headers: { ...withKey(key), origin: other } })).status()).toBe(401);
    const cookie = await sessionOf(key, base);
    for (const [method, url, data] of attacks) {
      // At home that one address is a picture anybody there may see.
      if (base !== door && url.startsWith('/_next/')) continue;
      const res = await outside.fetch(`${base}${url}`, { method, headers: { cookie, origin: base }, ...(data === undefined ? {} : { data }) });
      expect([res.status(), await code(res)], `${base === door ? 'outside' : 'home'} ${method} ${url}`).toEqual([403, 'auth.passwordSignInNeeded']);
    }
    const editor = await outside.get(`${base}/editor?section=plugins`, { headers: { cookie, accept: 'text/html' }, maxRedirects: 0 });
    expect([editor.status(), editor.headers().location.replace(base, '')]).toEqual([307, '/login?from=%2Feditor%3Fsection%3Dplugins&needs=password']);
  }
});

test('a phone with several Home Screens sees which one this is, and the way to the others', async ({ browser }) => {
  const { key } = await signPhoneIn('Phone with two');
  const session = await sessionOf(key);
  const { page: one } = await webView(browser, session);
  await one.goto(`${door}/remote?tab=control`);
  await expect(one.getByRole('heading', { name: 'Remote' })).toBeVisible();
  await expect(one.getByTestId('phone-app-switch')).toHaveCount(0);
  await one.context().close();

  const { page } = await webView(browser, session, `${APP} HomeScreensSeveral/1`);
  await page.goto(`${door}/remote?tab=control`);
  const others = page.getByTestId('phone-app-switch');
  await expect(others).toHaveAttribute('href', 'homescreens://settings');
  await expect(others).toHaveAccessibleName(/\. Switch to another Home Screens$/);
  await expect(page.getByRole('heading', { name: 'Remote' })).toHaveCount(0);
  await shot(page, 'one-of-several');
  // The other tabs say it over their own title, so the milk goes on the right list.
  const name = await others.innerText();
  await page.getByRole('button', { name: 'Lists', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Lists', exact: true }).locator('..')).toContainText(name);
  await page.context().close();
});

test('the password typed on the phone\'s pages opens the rest for an hour, and ends with the switch to kid view', async ({ browser }) => {
  const { key } = await signPhoneIn('Grown-up iPhone');
  const { page } = await webView(browser, await sessionOf(key));
  await page.goto(`${door}/remote?tab=control`);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByTestId('remote-with-password').click();
  await expect(page.getByText('This part needs the Home Screens password')).toBeVisible();
  // Smaller letters and an iPhone zooms in on the box, with the page off its side.
  expect(await page.locator('input[type="password"]').evaluate((box) => parseFloat(getComputedStyle(box).fontSize))).toBeGreaterThanOrEqual(16);
  await expect(page.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/remote?tab=control');
  await shot(page, 'login-needs-password');
  // The hub marks the cookie Secure and this door speaks http, so it is carried over by hand.
  const answer = page.waitForResponse('**/api/auth/login');
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  const setCookie = (await (await answer).allHeaders())['set-cookie'];
  expect(setCookie).toContain('Max-Age=3600');
  const cookie = cookieFrom(setCookie);
  expect((await outside.get('/api/config', { headers: { cookie } })).status()).toBe(200);
  await page.context().addCookies([doorCookieForBrowser(cookie, door)]);
  // The sign-in page goes on by itself. Opening the same address while it does would cut one of the two off.
  await page.waitForURL((url) => url.pathname === '/remote');
  // Where the sign-in page goes next: the settings are open again, with the rest in them.
  await page.goto(`${door}/remote?settings=1`);
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  // Settings is on Control, and the one-time `settings` is gone from the address.
  expect(new URL(page.url()).search).toBe('?tab=control');
  await expect(page.getByTestId('remote-with-password')).toHaveCount(0);
  // On what the password opened, with the title and the way out still there.
  await expect(page.getByRole('button', { name: /^Back up everything/ })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Close settings' })).toBeInViewport();
  await expect(page.getByRole('dialog').getByRole('button', { name: /^(Restart|Reboot|Back ?up|Restore|Grown-up code)/ })).toHaveCount(5);
  // The whole of Settings opens now too. In the app it says nothing of what is paid for elsewhere; in a browser it does.
  const offers = async (userAgent?: string) => (await outside.get('/api/config', { headers: { cookie, ...(userAgent ? { 'user-agent': userAgent } : {}) } })).headers()['x-hub-remote-access'];
  expect([await offers(APP), await offers()]).toEqual([undefined, '1']);
  for (const url of ['/editor/settings', '/editor/settings?page=data', '/editor/settings?page=remoteAccess']) {
    await page.goto(`${door}${url}`);
    await expect(page.getByRole('navigation').first(), url).toBeVisible();
    await expect(page.getByText('Home Screens Plus'), url).toHaveCount(0);
  }

  // And one typed at home, on a phone that joined there.
  const home = { origin: server.baseURL };
  const atHome = await signPhoneIn('Grown-up iPad', server.baseURL);
  const typedAtHome = await outside.post(`${server.baseURL}/api/auth/login`, { headers: { cookie: await sessionOf(atHome.key, server.baseURL), ...home }, data: { password: PASSWORD } });
  const held = [[door, cookie], [server.baseURL, cookieFrom(typedAtHome.headers()['set-cookie'])]];
  const opens = () => Promise.all(held.map(async ([base, its]) => (await outside.get(`${base}/api/config`, { headers: { cookie: its } })).status()));
  expect(await opens()).toEqual([200, 200]);
  expect((await setView(key, { kind: 'kid', everybody: true })).status()).toBe(200);
  expect(await opens()).toEqual([401, 200]);
  expect((await setView(atHome.key, { kind: 'kid', everybody: true }, undefined, server.baseURL)).status()).toBe(200);
  expect(await opens()).toEqual([401, 401]);
  await page.context().close();
});

test('a child\'s phone gets the kids\' page for that child, and nothing else', async ({ browser }) => {
  const { id, key } = await signPhoneIn('Mia\'s iPhone');
  const atHome = await signPhoneIn('Mia\'s tablet', server.baseURL);
  const keyAt = (base: string) => base === door ? key : atHome.key;
  const before = [[door, await sessionOf(key)], [server.baseURL, await sessionOf(atHome.key, server.baseURL)]];
  expect((await setView(key, { kind: 'kid', memberId: 'mia' })).status()).toBe(200);
  expect((await setView(atHome.key, { kind: 'kid', memberId: 'mia' }, undefined, server.baseURL)).status()).toBe(200);
  // The grown-up sign-in from before the switch.
  for (const [base, old] of before) {
    expect((await outside.get(`${base}/api/family`, { headers: { cookie: old } })).status(), base).toBe(401);
    expect((await outside.get(`${base}/remote`, { headers: { cookie: old, accept: 'text/html' }, maxRedirects: 0 })).headers().location).toContain('/login');
  }
  expect((await outside.post('/api/chores', { headers: { cookie: before[0][1] }, data: { choreId: 'dishes', memberId: 'noah', date: '2026-01-01' } })).status()).toBe(401);

  const cookie = await sessionOf(key);
  const { page, refused } = await webView(browser, cookie);
  for (const url of ['/remote', '/editor', '/login', '/']) {
    await page.goto(`${door}${url}`);
    expect(new URL(page.url()).pathname, url).toBe('/chores');
  }
  await expect(page.getByRole('button', { name: /Dishes/ }).first()).toBeVisible();
  await expect(page.getByText('Take out the bins')).toHaveCount(0);
  await expect(page.getByText('Noah')).toHaveCount(0);
  // Straight to the password. The app has no signing out in kid view, so nothing here promises it.
  await expect(page.getByTestId('phone-kid-view')).toHaveAttribute('href', 'homescreens://kid-view');
  await expect(page.getByTestId('phone-kid-view')).toContainText('Turn off kid view');
  // This hub has a password, and that is what the row names.
  await expect(page.getByTestId('phone-kid-view')).toContainText('For grown-ups. It takes the password.');
  // And at the top, where a grown-up looks first.
  await expect(page.getByTestId('phone-grown-ups')).toHaveAttribute('href', 'homescreens://kid-view');
  await expect(page.getByTestId('phone-grown-ups')).toBeInViewport();
  await shot(page, 'kid-one-child');
  const ticked = page.waitForResponse((res) => res.request().method() === 'POST' && res.url().endsWith('/api/chores'));
  await page.getByRole('button', { name: /Dishes/ }).first().click();
  expect((await ticked).status()).toBe(200);
  await page.getByRole('button', { name: 'Rewards' }).or(page.getByRole('tab', { name: 'Rewards' })).first().click();
  await expect(page.getByText('Ice cream trip')).toBeVisible();
  await expect(page.getByText('Noah')).toHaveCount(0);
  await shot(page, 'kid-rewards');
  expect(refused).toEqual([]);

  // Everything beyond that page, asked for by hand.
  const day = new Date().toISOString().slice(0, 10);
  const attacks: [string, string, unknown?][] = [
    ['POST', '/api/chores', { choreId: 'dishes', memberId: 'noah', date: day, direction: 'complete' }], ['POST', '/api/chores/grab', { choreId: 'dishes', memberId: 'noah', action: 'grab' }],
    ['POST', '/api/rewards', { rewardId: 'trip', memberId: 'noah' }], ['POST', '/api/rewards/goal', { rewardId: 'trip', memberId: 'noah' }], ['GET', '/api/rewards/ledger?member=noah'],
    ['PUT', '/api/family', {}], ['POST', '/api/rewards/requests/x', { answer: 'yes' }], ['POST', '/api/rewards/data', {}], ['POST', '/api/chores/skip', {}],
    ['POST', '/api/plugins/install', {}], ['GET', '/api/secrets'], ['GET', '/api/config'], ['PUT', '/api/config', baseConfig()], ['POST', '/api/phone/keys', { name: 'x', platform: 'ios' }],
    ['PUT', `/api/phones/${id}`, { view: { kind: 'grownUp' } }], ['POST', '/api/auth/login', { password: PASSWORD }],
  ];
  for (const base of [door, server.baseURL]) {
    const its = await sessionOf(keyAt(base), base);
    for (const [method, url, data] of attacks) {
      const res = await outside.fetch(`${base}${url}`, { method, headers: { cookie: its, origin: base }, ...(data === undefined ? {} : { data }) });
      expect([res.status(), await code(res)], `${base === door ? 'outside' : 'home'} ${method} ${url}`).toEqual([403, 'phone.kidView']);
    }
  }
  for (const [method, url, data] of [['POST', '/api/phone/requests/x', { answer: 'yes' }], ['GET', '/api/phone/walls'], ['PUT', '/api/phone/me', { memberId: 'noah' }], ['PUT', '/api/phone/view', { view: { kind: 'grownUp' } }]] as const) {
    const res = await outside.fetch(url, { method, headers: withKey(key), ...(data ? { data } : {}) });
    expect([res.status(), await code(res)], url).toEqual([403, 'phone.kidView']);
  }

  expect((await setView(key, { kind: 'grownUp' }, 'not the password')).status()).toBe(401);
  const back = await setView(key, { kind: 'grownUp' }, PASSWORD);
  expect([back.status(), back.headers()['set-cookie']]).toEqual([200, undefined]);
  await page.context().close();
});

test('a grown-up hands a phone over in Settings, and its child leaving the family leaves it for nobody', async ({ browser }) => {
  const { id, key } = await signPhoneIn('Handed-over iPhone');
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const home = server.baseURL;
  await page.goto(`${home}/login`);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForURL('**/editor');
  await page.goto(`${home}/editor/settings?section=defaults&page=security`);
  const choice = page.getByLabel('What Handed-over iPhone is for');
  await expect(choice).toHaveValue('grownUp');
  await choice.selectOption({ label: 'Kid view: Noah' });
  await expect(choice).toHaveValue('one:noah');
  await page.getByTestId('phones-panel').scrollIntoViewIfNeeded();
  await shot(page, 'settings-phones');
  expect((await (await outside.get('/api/phone/me', { headers: withKey(key) })).json() as { view: unknown }).view).toEqual({ kind: 'kid', memberId: 'noah', everybody: false });

  // Noah leaves. The page the phone already had open turns to nobody's, and so does a new one.
  const cookie = await sessionOf(key);
  const family = await (await context.request.get(`${home}/api/family`)).json() as { members: { id: string }[]; revision: string };
  const gone = await context.request.put(`${home}/api/family`, { headers: { origin: home }, data: { members: family.members.filter((member) => member.id !== 'noah'), revision: family.revision, removedIds: ['noah'] } });
  expect(gone.status()).toBe(200);
  await expect(page.getByTestId(`phone-${id}`).getByRole('combobox')).toHaveValue('nobody', { timeout: 20_000 });
  for (const held of [cookie, await sessionOf(key)]) {
    const { page: kids } = await webView(browser, held);
    await kids.goto(`${door}/chores`);
    if (new URL(kids.url()).pathname === '/chores') {
      await expect(kids.getByTestId('chores-for-nobody')).toBeVisible();
      await expect(kids.getByText('Dishes')).toHaveCount(0);
      await expect(kids.getByTestId('phone-kid-view')).toBeVisible();
      await shot(kids, 'kid-nobody');
    }
    const res = await outside.post('/api/chores', { headers: { cookie: held }, data: { choreId: 'dishes', memberId: 'mia', date: '2026-01-01' } });
    expect([401, 403]).toContain(res.status());
    await kids.context().close();
  }
  await context.close();
});

test('a phones file somebody damaged closes every phone out and leaves the grown-up\'s sign-in alone', async () => {
  const { key } = await signPhoneIn('Unlucky iPhone');
  const atHome = await signPhoneIn('Unlucky tablet', server.baseURL);
  const held = [[door, await sessionOf(key)], [server.baseURL, await sessionOf(atHome.key, server.baseURL)]];
  writeFileSync(path.join(server.sandboxDir, 'data', 'phone-keys.json'), '{ broken');
  for (const [base, cookie] of held) {
    const res = await outside.get(`${base}/api/family`, { headers: { cookie } });
    expect(res.status(), base).toBe(401);
    expect(await res.text()).not.toContain('broken');
  }
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect((await outside.get('/api/config', { headers: { cookie: cookieFrom(login.headers()['set-cookie']) } })).status()).toBe(200);
});
