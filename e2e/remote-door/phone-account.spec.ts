import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { test, expect, type APIRequestContext } from '@playwright/test';
import { STAND_IN_HUB_KEY } from '@/lib/__tests__/helpers/stand-in-backup-service';
import { baseConfig } from '../helpers/config-fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';
import { getFreePort, launchServer, type HsServer } from '../helpers/server';

// A phone that signs in through the family's account, on a running hub and
// through its real remote door, with a made-up service that gives the passes.
// The routes and the door are bundled apart, so only a built hub shows that a
// phone turned away by one is turned away by all.

const PASSWORD = 'e2e-phone-account-password';

let service: FakeRemoteService;
let server: HsServer;
let door: string;
let outside: APIRequestContext;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ playwright }) => {
  service = await startFakeRemoteService();
  service.hubKeys.add(STAND_IN_HUB_KEY);
  const doorPort = await getFreePort();
  server = await launchServer({
    'config.json': baseConfig(),
    'remote-access.json': { linking: null, linked: { hubKey: STAND_IN_HUB_KEY, label: 'Home', linkedAt: 1 }, ended: null, access: null },
  }, { HS_REMOTE_ACCESS: '1', HS_REMOTE_SERVICE_URL: service.url, HS_REMOTE_HELPER_PATH: 'none', HS_REMOTE_DOOR: '1', HS_REMOTE_PORT: String(doorPort) });
  door = `http://127.0.0.1:${doorPort}`;
  const atHome = await playwright.request.newContext({ baseURL: server.baseURL, extraHTTPHeaders: { origin: server.baseURL } });
  const early = await atHome.post('/api/phone/sign-in', { data: { pass: service.givePass('sign-in-too-early'), name: 'Too soon', platform: 'ios' } });
  // A pass is for the door: at home it is not looked at, and is not used up.
  expect([early.status(), (await early.json()).code]).toEqual([403, 'phone.onlyFromOutside']);
  expect(service.passes.size).toBe(1);
  expect((await atHome.post('/api/auth/password', { data: { newPassword: PASSWORD } })).ok()).toBe(true);
  await atHome.dispose();
  // As the app asks: no origin, no cookie.
  outside = await playwright.request.newContext({ baseURL: door });
});

test.afterAll(async () => {
  await outside?.dispose();
  await server?.stop();
  await service?.close();
});

interface Made { id: string; key: string; view: { kind: string } }
const withKey = (key: string) => ({ authorization: `Bearer ${key}` });
const signIn = (id: string, init: { key?: string; from?: string; pass?: string; name?: string } = {}) => outside.post('/api/phone/sign-in', {
  headers: { ...(init.key ? withKey(init.key) : {}), ...(init.from ? { 'x-forwarded-for': init.from } : {}) },
  data: { pass: init.pass ?? service.givePass(id), name: init.name ?? 'Account iPhone', platform: 'ios' },
});
async function comeIn(id: string, init: Parameters<typeof signIn>[1] = {}): Promise<Made> {
  const res = await signIn(id, init);
  expect(res.status()).toBe(200);
  return await res.json() as Made;
}
const answer = async (res: { status(): number; json(): Promise<unknown> }) => [res.status(), (await res.json() as { code?: string }).code];
const meStatus = async (key: string) => (await outside.get('/api/phone/me', { headers: withKey(key) })).status();
async function grownUp(): Promise<{ cookie: string; origin: string }> {
  const login = await outside.post('/api/auth/login', { headers: { origin: door }, data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  return { cookie: (login.headers()['set-cookie'] ?? '').split(';')[0], origin: door };
}
const dataFile = (name: string) => path.join(server.sandboxDir, 'data', name);

test('a pass from the account signs a phone in from outside, once', async () => {
  const pass = service.givePass('sign-in-first');
  const phone = await comeIn('', { pass });
  expect(phone.view).toEqual({ kind: 'grownUp' });
  expect(await meStatus(phone.key)).toBe(200);
  const session = await outside.post('/api/phone/session', { headers: withKey(phone.key) });
  const cookie = (session.headers()['set-cookie'] ?? '').split(';')[0];
  expect((await outside.get('/api/family', { headers: { cookie } })).status()).toBe(200);
  expect(await answer(await signIn('', { pass }))).toEqual([403, 'phone.passRefused']);
  expect((await outside.post('/api/phone/sign-in', { data: { pass: 'x'.repeat(9000) } })).status()).toBe(413);
});

test('a phone that signed in to the account again is the same phone, and once removed neither sign-in brings it back', async () => {
  const first = await comeIn('sign-in-dana-1');
  const again = await comeIn('sign-in-dana-2', { key: first.key });
  expect(again.id).toBe(first.id);
  // The answer with the new key may never have arrived, so the old key is good until the new one is used. Then it is over.
  expect([await meStatus(first.key), await meStatus(again.key), await meStatus(first.key)]).toEqual([200, 200, 401]);
  const removed = await outside.delete(`/api/phones/${first.id}`, { headers: await grownUp() });
  expect(removed.status()).toBe(200);
  expect(await meStatus(again.key)).toBe(401);
  for (const id of ['sign-in-dana-1', 'sign-in-dana-2']) expect(await answer(await signIn(id)), id).toEqual([403, 'phone.signInAgain']);
  await server.restart();
  for (const id of ['sign-in-dana-1', 'sign-in-dana-2']) expect(await answer(await signIn(id)), id).toEqual([403, 'phone.signInAgain']);
  expect((await comeIn('sign-in-dana-3')).id).not.toBe(first.id);
});

test('a phone in kid view stays in it, and two at the same moment are one', async () => {
  const phone = await comeIn('sign-in-kid', { name: 'Kid phone' });
  expect((await outside.put('/api/phone/view', { headers: withKey(phone.key), data: { view: { kind: 'kid', everybody: true } } })).status()).toBe(200);
  const both = await Promise.all([comeIn('sign-in-kid', { name: 'Kid phone' }), comeIn('sign-in-kid', { name: 'Kid phone' })]);
  expect(both.map(({ id, view }) => [id, view.kind])).toEqual([[phone.id, 'kid'], [phone.id, 'kid']]);
  const { phones } = await (await outside.get('/api/phones', { headers: await grownUp() })).json() as { phones: { name: string }[] };
  expect(phones.filter(({ name }) => name === 'Kid phone')).toHaveLength(1);
  expect(JSON.stringify(phones)).not.toContain('sign-in-');
});

test('a service that is out of reach is said, and wrong passes make only that visitor wait', async () => {
  service.down = true;
  expect(await answer(await signIn('sign-in-sam'))).toEqual([503, 'phone.accountUnreachable']);
  service.down = false;
  const guess = () => signIn('', { pass: `hst_${'z'.repeat(40)}`, from: '198.51.100.7' });
  for (let i = 0; i < 5; i += 1) expect(await answer(await guess())).toEqual([403, 'phone.passRefused']);
  expect(await answer(await guess())).toEqual([429, 'rate_limited']);
  expect(await answer(await signIn('sign-in-sam', { from: '198.51.100.7' }))).toEqual([429, 'rate_limited']);
  await grownUp();
  await comeIn('sign-in-sam', { from: '198.51.100.8' });
});

test('signing everyone out and a password file changed behind the hub both turn the phones away', async () => {
  await comeIn('sign-in-out');
  service.down = true;
  expect((await outside.post('/api/auth/revoke-sessions', { headers: await grownUp() })).status()).toBe(200);
  service.down = false;
  expect(await answer(await signIn('sign-in-out'))).toEqual([403, 'phone.signInAgain']);

  await comeIn('sign-in-file');
  writeFileSync(dataFile('auth.json'), JSON.stringify({ ...JSON.parse(readFileSync(dataFile('auth.json'), 'utf8')), cookieSecret: 'f'.repeat(64) }));
  expect(await answer(await signIn('sign-in-file'))).toEqual([403, 'phone.signInAgain']);
});

test('a phone removed on the account is signed out here too, and one that is still good is not', async () => {
  const [removed, kept] = [await comeIn('sign-in-removed'), await comeIn('sign-in-kept')];
  service.endedSignIns.add('sign-in-removed');
  service.down = true;
  await server.restart();
  expect([await meStatus(removed.key), await meStatus(kept.key)]).toEqual([200, 200]);
  service.down = false;
  // The hub asks when it starts, and then every so often.
  await server.restart();
  await expect.poll(() => meStatus(removed.key)).toBe(401);
  expect(await meStatus(kept.key)).toBe(200);
  expect(await answer(await signIn('sign-in-removed'))).toEqual([403, 'phone.signInAgain']);
});

test('a phone that joined at home and then comes through the account is one phone, with a key for each door', async () => {
  const home = server.baseURL;
  const inApp = { 'content-type': 'application/json', 'user-agent': 'HomeScreensApp/1.0 (iPhone)' };
  const typed = await fetch(`${home}/api/auth/login`, { method: 'POST', headers: { ...inApp, origin: home }, body: JSON.stringify({ password: PASSWORD }) });
  expect(typed.status).toBe(200);
  const joined = await fetch(`${home}/api/phone/keys`, { method: 'POST', headers: { ...inApp, origin: home, cookie: (typed.headers.get('set-cookie') ?? '').split(';')[0] }, body: JSON.stringify({ name: 'Joined at home', platform: 'ios' }) });
  expect(joined.status).toBe(200);
  const atHome = await joined.json() as { id: string; key: string; sealKey: string };
  const meAtHome = async (key: string) => (await fetch(`${home}/api/phone/me`, { headers: withKey(key) })).status;

  // Its key for home opens nothing through the door, and gets nothing there without a pass the account vouches for.
  expect(await meStatus(atHome.key)).toBe(401);
  expect((await outside.post('/api/phone/home', { headers: withKey(atHome.key) })).status()).toBe(401);
  expect(await answer(await outside.post('/api/phone/sign-in', { headers: withKey(atHome.key), data: { pass: `hst_${'x'.repeat(40)}`, platform: 'ios' } }))).toEqual([403, 'phone.passRefused']);

  // Beside a pass it says which phone this is: the same id and seal key, and the name it had at home, whatever name was sent.
  const merged = await outside.post('/api/phone/sign-in', { headers: withKey(atHome.key), data: { pass: service.givePass('sign-in-joined-at-home'), name: 'Sent with the pass', platform: 'ios' } });
  expect(merged.status()).toBe(200);
  const through = await merged.json() as { id: string; key: string; sealKey: string; view: unknown };
  expect(through).toMatchObject({ id: atHome.id, sealKey: atHome.sealKey, view: { kind: 'grownUp' } });
  expect(through.key).not.toBe(atHome.key);
  expect([await meStatus(through.key), await meAtHome(atHome.key), await meStatus(atHome.key), await meAtHome(through.key)]).toEqual([200, 200, 401, 401]);
  expect(await (await outside.get('/api/phone/me', { headers: withKey(through.key) })).json()).toMatchObject({ id: atHome.id, name: 'Joined at home' });
  const list = JSON.parse(readFileSync(dataFile('phone-keys.json'), 'utf8')) as { phones: { id: string }[] };
  expect(list.phones.filter(({ id }) => id === atHome.id)).toHaveLength(1);
  // Both keys last through a restart.
  await server.restart();
  expect([await meStatus(through.key), await meAtHome(atHome.key)]).toEqual([200, 200]);
});

test('nothing of the pass, the hub key or the account sign-in is in the audit log', () => {
  const log = readFileSync(dataFile('audit.log'), 'utf8');
  expect(log).toContain('"through":"account"');
  for (const secret of ['hst_', 'hsk_', 'hsp_', 'sign-in-']) expect(log).not.toContain(secret);
});
