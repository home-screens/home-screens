import { test, expect, type APIRequestContext } from '@playwright/test';
import { STAND_IN_HUB_KEY } from '@/lib/__tests__/helpers/stand-in-backup-service';
import { openSealed } from '@/lib/__tests__/helpers/open-sealed';
import { baseConfig } from '../helpers/config-fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';
import { launchServer, type HsServer } from '../helpers/server';

// Notifications on a running hub, up to the service that hands them to Apple and Google.
// The boot hook, the page routes and the phone routes are bundled apart, so
// only a built hub shows that a timer started in one is watched in another,
// and that a restart picks the watch up again.

const PASSWORD = 'e2e-phone-news-123';
const at = '2026-01-01T00:00:00.000Z';

let service: FakeRemoteService;
let server: HsServer;
let api: APIRequestContext;
interface Phone { id: string; key: string; sealKey: string; token: string; cookie: string }
let dana: Phone;
let sam: Phone;

test.describe.configure({ mode: 'serial' });

async function signPhoneIn(name: string, platform: 'ios' | 'android'): Promise<Phone> {
  const cookieOf = (header: string | undefined) => (header ?? '').split(';')[0];
  const login = await api.post('/api/auth/login', { data: { password: PASSWORD } });
  const made = await (await api.post('/api/phone/keys', { headers: { cookie: cookieOf(login.headers()['set-cookie']) }, data: { name, platform } })).json();
  const headers = { authorization: `Bearer ${made.key}` };
  const token = platform === 'ios' ? Buffer.from(name.padEnd(32, '.')).toString('hex') : `${name}_x-Y:APA91b${'Zz9'.repeat(40)}`;
  expect((await api.put('/api/phone/push', { headers, data: { token, environment: platform === 'ios' ? 'sandbox' : 'android' } })).status()).toBe(200);
  expect((await api.put('/api/phone/me', { headers, data: { choices: { rewards: true, allDone: true, notes: true, timers: true } } })).status()).toBe(200);
  const cookie = cookieOf((await api.post('/api/phone/session', { headers })).headers()['set-cookie']);
  return { id: made.id, key: made.key, sealKey: made.sealKey, token, cookie };
}

/** What this phone was told, opened with its own key. */
const heard = (phone: Phone) => service.pushes
  .filter(({ token }) => token === phone.token)
  .map(({ sealed }) => JSON.parse(openSealed(phone.sealKey, phone.id, sealed)) as { kind: string; title: string; body: string; sentAt: number });
const titles = (phone: Phone) => heard(phone).map(({ title }) => title);

test.beforeAll(async ({ playwright }) => {
  service = await startFakeRemoteService();
  service.hubKeys.add(STAND_IN_HUB_KEY);
  server = await launchServer({
    'config.json': baseConfig(),
    'family.json': { members: [{ id: 'mia', name: 'Mia', emoji: '🦊', color: '#f59e0b', createdAt: at, updatedAt: at }], migrated: true },
    'chores.json': { chores: [{ id: 'dishes', name: 'Dishes', emoji: '🍽️', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['mia'], rotation: 'fixed', createdAt: at }] },
    'rewards.json': { rewards: [{ id: 'trip', name: 'Ice cream trip', cost: 25, emoji: '🍦', description: '', memberIds: [], enabled: true }], balances: { mia: 31 }, redemptions: [], askFirst: true },
    'todos.json': { migratedFromConfig: true, lists: [{ id: 'school', name: 'School', slug: 'school', repeat: 'never', createdAt: at, updatedAt: at, items: [{ id: 'books', text: 'Library books', completed: false, createdAt: at, dueDate: '2026-01-02' }] }] },
    'remote-access.json': { linking: null, linked: { hubKey: STAND_IN_HUB_KEY, label: 'Home', linkedAt: 1 }, ended: null, access: null },
  }, { HS_REMOTE_ACCESS: '1', HS_REMOTE_SERVICE_URL: service.url, HS_REMOTE_HELPER_PATH: 'none' });
  api = await playwright.request.newContext({ baseURL: server.baseURL, extraHTTPHeaders: { origin: server.baseURL } });
  expect((await api.post('/api/auth/password', { data: { newPassword: PASSWORD } })).ok()).toBe(true);
  dana = await signPhoneIn('Dana', 'ios');
  sam = await signPhoneIn('Sam', 'android');
});
test.afterAll(async () => {
  await api?.dispose();
  await server?.stop();
  await service?.close();
});

test('a kid asks for a reward, and both phones hear it', async () => {
  expect((await api.post('/api/rewards', { headers: { cookie: '' }, data: { rewardId: 'trip', memberId: 'mia' } })).status()).toBe(200);
  await expect.poll(() => service.pushes.length).toBe(2);
  for (const phone of [dana, sam]) {
    expect(heard(phone)).toMatchObject([{ kind: 'reward', title: 'Mia is asking for a reward', body: '🍦 Ice cream trip, 25 tickets. Mia has 31.' }]);
  }
});

test('a phone that does something itself is not told, the others are', async () => {
  const { today } = await (await api.get('/api/chores')).json() as { today: string };
  expect((await api.post('/api/chores', { headers: { cookie: dana.cookie }, data: { choreId: 'dishes', memberId: 'mia', date: today, direction: 'complete' } })).status()).toBe(200);
  await expect.poll(() => titles(sam)).toContain('All chores are done');
  expect((await api.post('/api/notes', { headers: { cookie: sam.cookie }, data: { text: 'Dentist at 4' } })).status()).toBe(200);
  await expect.poll(() => titles(dana)).toContain('New note');
  expect(titles(dana)).not.toContain('All chores are done');
  expect(titles(sam)).not.toContain('New note');
});

test('a timer that ends is told, also when the hub restarted in between', async () => {
  test.setTimeout(60_000);
  const start = async (durationSec: number) => {
    const res = await api.post('/api/timers/session', { headers: { cookie: dana.cookie }, data: { action: 'start', kind: 'quick', durationSec, targets: 'all' } });
    expect(res.status()).toBe(200);
    return (await res.json()).session.startedAt as number;
  };
  const timers = (phone: Phone) => heard(phone).filter(({ kind }) => kind === 'timer');

  // The phone that started it is the one waiting for it.
  const first = await start(5);
  await expect.poll(() => timers(dana).length, { timeout: 15_000 }).toBe(1);
  expect(timers(dana)[0]).toMatchObject({ title: 'Time\'s up!', body: '5 second timer' });
  expect(timers(dana)[0].sentAt - first).toBeGreaterThanOrEqual(5000);
  expect(timers(dana)[0].sentAt - first).toBeLessThan(6500);

  const second = await start(12);
  await server.restart();
  await expect.poll(() => timers(sam).length, { timeout: 25_000 }).toBe(2);
  expect(timers(sam)[1].body).toBe('12 second timer');
  expect(timers(sam)[1].sentAt - second).toBeGreaterThanOrEqual(12_000);
});

test('a phone the app is gone from is not sent to again', async () => {
  service.goneTokens.add(dana.token);
  const note = async (text: string) => expect((await api.post('/api/notes', { headers: { cookie: sam.cookie }, data: { text } })).status()).toBe(200);
  await note('One');
  // The list of phones is for the password, not for a phone's own sign-in.
  const signedIn = await api.post('/api/auth/login', { data: { password: PASSWORD } });
  const grownUp = (signedIn.headers()['set-cookie'] ?? '').split(';')[0];
  await expect.poll(async () => {
    const { phones } = await (await api.get('/api/phones', { headers: { cookie: grownUp } })).json() as { phones: { name: string; notifications: boolean }[] };
    return phones.map(({ name, notifications }) => `${name} ${notifications}`).sort();
  }).toEqual(['Dana false', 'Sam true']);
  const before = service.pushes.length;
  await note('Two');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  expect(service.pushes).toHaveLength(before);
});

test('a daily summary arrives once at the time a phone picked, also across a restart', async () => {
  test.setTimeout(150_000);
  const headers = { authorization: `Bearer ${sam.key}` };
  // The household's clock, as the hub reads it.
  const { timeZone } = await (await api.get('/api/today', { headers: { cookie: sam.cookie } })).json() as { timeZone: string };
  const now = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  const saved = await api.put('/api/phone/me', { headers, data: { summary: { at: now, about: 'today' }, reminders: { minutes: 45, calendarIds: ['no-such-calendar'] } } });
  expect(saved.status()).toBe(200);
  expect(await saved.json()).toMatchObject({ summary: { at: now, about: 'today' }, reminders: { minutes: 45, calendarIds: [] }, calendars: [] });

  // The hub looks once a minute.
  const summaries = () => heard(sam).filter(({ kind }) => kind === 'summary');
  await expect.poll(() => summaries().length, { timeout: 90_000 }).toBe(1);
  expect(summaries()[0]).toMatchObject({ title: 'Nothing on the calendar today', body: 'Due: Library books', tab: 'today' });
  const sent = service.pushes.findLast(({ token }) => token === sam.token)!;
  expect(sent).toMatchObject({ ttlSeconds: 4 * 60 * 60 });
  expect(sent).not.toHaveProperty('urgent');

  // A minute later the hub looks again, and a restart forgets nothing.
  await server.restart();
  await new Promise((resolve) => setTimeout(resolve, 65_000));
  expect(summaries()).toHaveLength(1);
});
