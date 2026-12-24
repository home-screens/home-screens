import { randomBytes } from 'crypto';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { proofForPhone } from '@/lib/phone-proof';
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
  expect((await atHome.post('/api/phone/keys', { data: { name: 'Too soon', platform: 'ios' } })).status()).toBe(409);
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
  // Before it sends the key, the phone has the hub show who it is. The proof names the door's address, and at home there is none.
  const nonce = randomBytes(32).toString('base64');
  const hello = await outside.post('/api/phone/hello', { data: { phone: id, nonce } });
  expect(await hello.json()).toEqual({ app: 1, proof: proofForPhone({ id, sealKey }, nonce, new URL(door).host) });
  const spoofed = await fetch(`${server.baseURL}/api/phone/hello`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hs-remote': '1' }, body: JSON.stringify({ phone: id, nonce }) });
  expect(spoofed.status).toBe(403);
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

test('"Sign everyone out" ends the phones too', async () => {
  const { key } = await signPhoneIn('Third iPhone');
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect((await outside.post('/api/auth/revoke-sessions', { headers: { cookie: cookieFrom(login.headers()['set-cookie']) } })).status()).toBe(200);
  expect((await outside.get('/api/phone/me', { headers: withKey(key) })).status()).toBe(401);
  expect((await fetch(`${home}/api/phone/me`, { headers: withKey(key) })).status).toBe(401);
});
