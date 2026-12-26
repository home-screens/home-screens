import { randomBytes } from 'crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { HOME_PROOF_USE, proofForPhone } from '@/lib/phone-proof';
import { getFreePort, launchServer, type HsServer } from '../helpers/server';
import { baseConfig } from '../helpers/config-fixtures';

// A phone's whole life on a running hub: signed in and used through the
// remote door, seen and removed by a grown-up in Settings. The routes, the
// page gate and the door are bundled apart, so only a built hub shows that a
// removal in one is known to the others.

const PASSWORD = 'e2e-phones-password-123';

let server: HsServer;
let home: string;
let door: string;
/** Answers cookies only when a test hands them over: the hub marks them Secure and the door here speaks http. */
let outside: APIRequestContext;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }) => {
  const doorPort = await getFreePort();
  server = await launchServer({ 'config.json': baseConfig() }, { HS_REMOTE_DOOR: '1', HS_REMOTE_PORT: String(doorPort) });
  home = server.baseURL;
  door = `http://127.0.0.1:${doorPort}`;
  const atHome = await playwright.request.newContext({ baseURL: home, extraHTTPHeaders: { origin: home } });
  // With no password yet, a phone at home joins for the asking, as anybody there gets the pages. Setting one ends its key.
  const joined = await atHome.post('/api/phone/keys', { data: { name: 'Before the password', platform: 'ios' } });
  expect(joined.status()).toBe(200);
  const { key: earlyKey, hubName } = await joined.json() as { key: string; hubName: string };
  // At home a phone is told what the household calls this hub before it has a key: the same name the key comes with.
  expect(await (await atHome.get('/api/phone/hello')).json()).toEqual({ app: 1, password: false, name: hubName });
  const early = { authorization: `Bearer ${earlyKey}` };
  expect(await (await atHome.get('/api/phone/me', { headers: early })).json()).toMatchObject({ kidLock: 'none', view: { kind: 'grownUp' } });
  // Kid view there is left with a PIN, which a grown-up's phone sets first.
  const kid = { view: { kind: 'kid', everybody: true } };
  expect((await atHome.put('/api/phone/view', { headers: early, data: kid })).status()).toBe(400);
  expect((await atHome.put('/api/phone/kid-pin', { headers: early, data: { pin: '12' } })).status()).toBe(400);
  expect((await atHome.put('/api/phone/kid-pin', { headers: early, data: { pin: '4321' } })).status()).toBe(200);
  expect((await atHome.put('/api/phone/view', { headers: early, data: kid })).status()).toBe(200);
  expect(await (await atHome.get('/api/phone/me', { headers: early })).json()).toMatchObject({ kidLock: 'pin', view: { kind: 'kid' } });
  // What it is told there names the PIN, since there is no password to name: by the hub, and on the kids' page in the app.
  const held = await atHome.put('/api/phone/kid-pin', { headers: early, data: { pin: '9999' } });
  expect([held.status(), await held.json()]).toEqual([403, { error: 'This phone is in kid view. A grown-up can switch it back with the PIN for kid view.', code: 'phone.kidView' }]);
  const wrongPin = await atHome.put('/api/phone/view', { headers: early, data: { view: { kind: 'grownUp' }, password: '9999' } });
  expect([wrongPin.status(), await wrongPin.json()]).toEqual([401, { error: 'That PIN isn\'t right.', code: 'invalid_password' }]);
  const inApp = { 'user-agent': 'HomeScreensApp/1.0 (iPhone)', cookie: ((await atHome.post('/api/phone/session', { headers: early })).headers()['set-cookie'] ?? '').split(';')[0] };
  const kidsPage = await (await atHome.get('/chores', { headers: { ...inApp, accept: 'text/html' } })).text();
  // The row as it is drawn. The page also carries every sentence of its language, so the whole page says nothing.
  const row = kidsPage.match(/<a [^>]*data-testid="phone-kid-view"[\s\S]*?<\/a>/)?.[0] ?? '';
  expect(row).toContain('Turn off kid view');
  expect(row).toContain('For grown-ups. It takes the PIN for kid view.');
  expect(row).not.toContain('password');
  const beyond = await atHome.get('/api/config', { headers: inApp });
  expect([beyond.status(), await beyond.json()]).toEqual([403, { error: 'This phone is in kid view. Switch it back with the PIN for kid view to do this.', code: 'phone.kidView' }]);
  expect((await atHome.put('/api/phone/view', { headers: early, data: { view: { kind: 'grownUp' }, password: '4321' } })).status()).toBe(200);
  // A grown-up's phone again: the row that hands it to a child names the PIN too, on the remote and on the kids' page.
  const grownUp = { 'user-agent': 'HomeScreensApp/1.0 (iPhone)', cookie: ((await atHome.post('/api/phone/session', { headers: early })).headers()['set-cookie'] ?? '').split(';')[0] };
  for (const url of ['/chores', '/remote?tab=chores']) {
    const drawn = (await (await atHome.get(url, { headers: { ...grownUp, accept: 'text/html' } })).text()).match(/<a [^>]*data-testid="phone-kid-view"[\s\S]*?<\/a>/)?.[0] ?? '';
    expect(drawn, url).toContain('Hand this phone to a child');
    expect(drawn, url).toContain('Kid view shows only chores and rewards until you type the PIN for kid view.');
    expect(drawn, url).not.toContain('password');
  }
  expect((await atHome.post('/api/auth/password', { data: { newPassword: PASSWORD } })).ok()).toBe(true);
  expect((await atHome.get('/api/phone/me', { headers: early })).status()).toBe(401);
  await atHome.dispose();
  outside = await playwright.request.newContext({ baseURL: door, extraHTTPHeaders: { origin: door } });
});

test.afterAll(async () => {
  await outside?.dispose();
  await server?.stop();
});

const cookieFrom = (header: string | undefined) => (header ?? '').split(';')[0];
const withKey = (key: string) => ({ authorization: `Bearer ${key}` });

async function signPhoneIn(name: string): Promise<{ id: string; key: string; sealKey: string }> {
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  const made = await outside.post('/api/phone/keys', { headers: { cookie: cookieFrom(login.headers()['set-cookie']) }, data: { name, platform: 'ios' } });
  expect(made.status()).toBe(200);
  return await made.json() as { id: string; key: string; sealKey: string };
}

test('a phone signs in from outside, and its key opens its own routes only', async () => {
  expect(await (await outside.get('/api/phone/hello')).json()).toEqual({ app: 1 });
  const { id, key, sealKey } = await signPhoneIn('Outside iPhone');
  // Before it sends the key, the phone has the hub show who it is. The proof names the door's address, and at home it is made for another use.
  const nonce = randomBytes(32).toString('base64');
  const hello = await outside.post('/api/phone/hello', { data: { phone: id, nonce } });
  expect(await hello.json()).toEqual({ app: 1, proof: proofForPhone({ id, sealKey }, nonce, new URL(door).host) });
  const spoofed = await fetch(`${server.baseURL}/api/phone/hello`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hs-remote': '1' }, body: JSON.stringify({ phone: id, nonce }) });
  // A header anybody can write does not make a request at home one from outside: the answer is the proof for home.
  expect(await spoofed.json()).toEqual({ app: 1, proof: proofForPhone({ id, sealKey }, nonce, new URL(server.baseURL).host, HOME_PROOF_USE) });
  // Nor does a made-up secret of the door get the proof for outside at home: it is answered before any route, with no proof at all.
  const pretending = await fetch(`${server.baseURL}/api/phone/hello`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hs-door': 'x', host: new URL(door).host }, body: JSON.stringify({ phone: id, nonce }) });
  expect([pretending.status, await pretending.json()]).toEqual([400, { error: 'Home Screens could not take that request.' }]);
  expect((await fetch(`${server.baseURL}/api/phone/me`, { headers: { ...withKey(key), 'x-hs-door': 'x' } })).status).toBe(400);
  // With a password the PIN is not taken, and never from outside whatever the hub has.
  const pin = await outside.put('/api/phone/kid-pin', { headers: withKey(key), data: { pin: '4321' } });
  expect([pin.status(), (await pin.json() as { code: string }).code]).toEqual([400, 'phone.badRequest']);
  expect(await (await outside.get('/api/phone/me', { headers: withKey(key) })).json()).toMatchObject({ kidLock: 'password' });
  // And the key made through the door is nobody's at home.
  expect((await fetch(`${server.baseURL}/api/phone/me`, { headers: withKey(key) })).status).toBe(401);
  expect(await (await outside.get('/api/phone/me', { headers: withKey(key) })).json()).toMatchObject({ id, name: 'Outside iPhone' });
  expect((await outside.put('/api/phone/me', { headers: withKey(key), data: { quiet: { from: '21:00', to: '07:00' } } })).status()).toBe(200);
  expect((await outside.put('/api/phone/push', { headers: withKey(key), data: { token: 'ab'.repeat(32), environment: 'sandbox' } })).status()).toBe(200);
  for (const url of ['/api/config', '/api/phones', '/api/chores', `/api/phone/me?key=${key}`]) {
    expect((await outside.get(url, { headers: url.includes('?') ? {} : withKey(key) })).status(), url).toBe(401);
  }
});

test('its key does each of the app\'s jobs from outside', async () => {
  const { key } = await signPhoneIn('Busy iPhone');
  const headers = withKey(key);
  const today = await outside.get('/api/phone/today', { headers });
  expect(today.status()).toBe(200);
  const day = await today.json();
  expect(day).toMatchObject({ people: [], events: [], requests: [], timer: null });
  expect(day.ahead).toHaveLength(6);
  const photo = await outside.get('/api/phone/dinner-photo?photo=0123456789abcdef', { headers });
  expect([photo.status(), (await photo.json()).code]).toEqual([404, 'phone.noPhoto']);
  const { walls, albums } = await (await outside.get('/api/phone/walls', { headers })).json();
  expect([walls.length, albums[0].path]).toEqual([1, '']);

  // Four megabytes, past what the door takes from anybody else.
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.alloc(4 * 1024 * 1024)]);
  const send = () => outside.post('/api/phone/photos', { headers, multipart: { album: '', wallId: walls[0].id, showNow: '1', clientId: 'photo-1', file: { name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: jpeg } } });
  const first = await send();
  expect([first.status(), await first.json()]).toEqual([200, { path: 'IMG_1.jpg', shown: false }]);
  expect(await (await send()).json()).toEqual({ path: 'IMG_1.jpg', shown: false });

  // Nothing to do on this hub, said by each route rather than by the door.
  const answers = [
    await outside.post('/api/phone/shopping', { headers, data: { text: 'Milk', clientId: 'milk-1' } }),
    await outside.post('/api/phone/shopping/gone', { headers, data: { listId: 'groceries', done: true } }),
    await outside.post('/api/phone/requests/gone', { headers, data: { answer: 'yes' } }),
  ];
  expect(await Promise.all(answers.map(async (answer) => [answer.status(), (await answer.json() as { code: string }).code]))).toEqual([
    [409, 'phone.noShoppingList'], [404, 'phone.itemGone'], [404, 'phone.requestGone'],
  ]);
  const timer = await outside.post('/api/phone/timer', { headers, data: { id: 'gone', action: 'stop' } });
  expect(await timer.json()).toEqual({ timer: null });
});

test('a phone removed in Settings is out at once, everywhere', async ({ page }) => {
  const { id, key } = await signPhoneIn('Lost iPhone');
  const session = await outside.post('/api/phone/session', { headers: withKey(key) });
  const cookie = cookieFrom(session.headers()['set-cookie']);
  expect((await outside.get('/remote', { headers: { cookie } })).status()).toBe(200);
  expect((await outside.get('/api/family', { headers: { cookie } })).status()).toBe(200);
  // What would go on working without the phone is not for its sign-in.
  expect((await outside.post('/api/phone/keys', { headers: { cookie }, data: { name: 'Second', platform: 'ios' } })).status()).toBe(403);

  await page.goto(`${home}/login`);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.locator('input[type="password"]').press('Enter');
  await page.waitForURL('**/editor');
  await page.goto(`${home}/editor/settings?section=defaults&page=security`);
  const panel = page.getByTestId('phones-panel');
  await expect(panel).toContainText('Outside iPhone');
  await page.getByTestId(`phone-${id}`).getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByTestId(`phone-${id}`)).toHaveCount(0);

  const answer = await outside.get('/api/phone/me', { headers: withKey(key) });
  expect([answer.status(), (await answer.json() as { code: string }).code]).toEqual([401, 'phone.unknown']);
  for (const base of [door, home]) {
    expect((await outside.get(`${base}/api/family`, { headers: { cookie } })).status(), base).toBe(401);
    const visit = await outside.get(`${base}/remote`, { headers: { cookie, accept: 'text/html' }, maxRedirects: 0 });
    expect([visit.status(), visit.headers().location], base).toEqual([307, expect.stringContaining('/login')]);
  }
  await expect(panel).toContainText('Outside iPhone');
});

test('a phone from outside gets a key for home through the door, and each key is good at its own door only', async () => {
  const { id, key } = await signPhoneIn('Home as well');
  const atHome = (method: string, url: string, headers: Record<string, string>) => fetch(`${home}${url}`, { method, headers });
  const code = async (res: Response) => [res.status, (await res.json() as { code?: string }).code];

  // At home the route is not there, for this key or any, whatever the request says of itself.
  expect(await code(await atHome('POST', '/api/phone/home', withKey(key)))).toEqual([403, 'phone.onlyFromOutside']);
  expect(await code(await atHome('POST', '/api/phone/home', { ...withKey(key), 'x-hs-remote': '1' }))).toEqual([403, 'phone.onlyFromOutside']);
  expect(await code(await atHome('DELETE', '/api/phone/home', { ...withKey(key), 'x-hs-remote': '1' }))).toEqual([403, 'phone.onlyFromOutside']);
  expect((await atHome('POST', '/api/phone/home', { ...withKey(key), 'x-hs-door': 'x' })).status).toBe(400);
  // Nor through the door without the key for outside.
  expect((await outside.post('/api/phone/home')).status()).toBe(401);
  expect((await outside.post('/api/phone/home', { headers: withKey(`hsp_${id}_${'1'.repeat(64)}`) })).status()).toBe(401);

  const given = await outside.post('/api/phone/home', { headers: withKey(key) });
  expect(given.status()).toBe(200);
  const { home: addresses, homeKey } = await given.json() as { home: string[]; homeKey: string };
  expect(homeKey).toMatch(new RegExp(`^hsp_${id}_[0-9a-f]{64}$`));
  expect(homeKey).not.toBe(key);
  expect(addresses.length).toBeGreaterThan(0);
  for (const address of addresses) expect(address).toMatch(/^http:\/\/[a-z0-9.-]+(:\d+)?$/);

  // The key for home at home, the key for outside through the door, and neither at the other.
  const mine = await atHome('GET', '/api/phone/me', withKey(homeKey));
  expect(mine.status).toBe(200);
  expect(await mine.json()).toMatchObject({ id, name: 'Home as well', home: addresses });
  expect(await (await outside.get('/api/phone/me', { headers: withKey(key) })).json()).toMatchObject({ id, home: addresses });
  expect((await atHome('GET', '/api/phone/me', withKey(key))).status).toBe(401);
  for (const [method, url] of [['get', '/api/phone/me'], ['post', '/api/phone/session'], ['post', '/api/phone/home'], ['delete', '/api/phone/home']] as const) {
    expect((await outside[method](url, { headers: withKey(homeKey) })).status(), `${method} ${url}`).toBe(401);
  }

  // The pages at home, asked for with the key for home, and kid view put on through the door ends them.
  const cookie = cookieFrom((await atHome('POST', '/api/phone/session', withKey(homeKey))).headers.get('set-cookie') ?? undefined);
  const inApp = { cookie, 'user-agent': 'HomeScreensApp/1.0 (iPhone)' };
  const signedIn = async () => (await (await atHome('GET', '/api/auth/status', inApp)).json() as { byPhoneKey: boolean }).byPhoneKey;
  expect(await signedIn()).toBe(true);
  expect((await outside.put('/api/phone/view', { headers: withKey(key), data: { view: { kind: 'kid', everybody: true } } })).status()).toBe(200);
  expect(await signedIn()).toBe(false);
  expect(await (await atHome('GET', '/api/phone/me', withKey(homeKey))).json()).toMatchObject({ view: { kind: 'kid' } });
  // A child turns it neither on nor off.
  expect(await code(await fetch(`${door}/api/phone/home`, { method: 'POST', headers: withKey(key) }))).toEqual([403, 'phone.kidView']);
  expect(await code(await fetch(`${door}/api/phone/home`, { method: 'DELETE', headers: withKey(key) }))).toEqual([403, 'phone.kidView']);
  expect((await fetch(`${home}/api/phone/view`, { method: 'PUT', headers: { ...withKey(homeKey), 'content-type': 'application/json' }, body: JSON.stringify({ view: { kind: 'grownUp' }, password: PASSWORD }) })).status).toBe(200);
  expect(await (await outside.get('/api/phone/me', { headers: withKey(key) })).json()).toMatchObject({ view: { kind: 'grownUp' } });

  // Asked again: a new one, and the one before is over. Turned off: none, and the key for outside is as it was.
  const again = await (await outside.post('/api/phone/home', { headers: withKey(key) })).json() as { homeKey: string };
  expect((await atHome('GET', '/api/phone/me', withKey(homeKey))).status).toBe(401);
  expect((await atHome('GET', '/api/phone/me', withKey(again.homeKey))).status).toBe(200);
  expect(await (await outside.delete('/api/phone/home', { headers: withKey(key) })).json()).toEqual({ ok: true });
  expect((await atHome('GET', '/api/phone/me', withKey(again.homeKey))).status).toBe(401);
  expect(await (await outside.delete('/api/phone/home', { headers: withKey(key) })).json()).toEqual({ ok: true });
  expect((await outside.get('/api/phone/me', { headers: withKey(key) })).status()).toBe(200);
});

test('"Sign everyone out" ends the phones too', async () => {
  const { key } = await signPhoneIn('Third iPhone');
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect((await outside.post('/api/auth/revoke-sessions', { headers: { cookie: cookieFrom(login.headers()['set-cookie']) } })).status()).toBe(200);
  expect((await outside.get('/api/phone/me', { headers: withKey(key) })).status()).toBe(401);
  expect((await fetch(`${home}/api/phone/me`, { headers: withKey(key) })).status).toBe(401);
});
