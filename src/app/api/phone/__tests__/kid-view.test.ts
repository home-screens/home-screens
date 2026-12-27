/**
 * Kid view, from handing a phone to a child to getting it back, through the
 * real routes, the real files and the real page gate. What it must hold: the
 * child gets the kids' page for themselves and nothing a grown-up has, and
 * only the password brings the rest back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';
import * as login from '@/app/api/auth/login/route';
import * as password from '@/app/api/auth/password/route';
import * as chores from '@/app/api/chores/route';
import * as grab from '@/app/api/chores/grab/route';
import * as putBack from '@/app/api/chores/put-back/route';
import * as config from '@/app/api/config/route';
import * as rewards from '@/app/api/rewards/route';
import * as goal from '@/app/api/rewards/goal/route';
import * as ledger from '@/app/api/rewards/ledger/route';
import * as rewardAnswer from '@/app/api/rewards/requests/[id]/route';
import * as onePhone from '@/app/api/phones/[id]/route';
import * as phones from '@/app/api/phones/route';
import * as dinnerPhoto from '../dinner-photo/route';
import * as keys from '../keys/route';
import * as me from '../me/route';
import * as photos from '../photos/route';
import * as push from '../push/route';
import * as requests from '../requests/[id]/route';
import * as session from '../session/route';
import * as shopping from '../shopping/route';
import * as timer from '../timer/route';
import * as today from '../today/route';
import * as view from '../view/route';
import * as walls from '../walls/route';
import { clearAuthCache, headersHoldSignIn, hasSignedInSession, revokeAllSessions, sessionIn, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';
import { familyRevision, readFamilyData, replaceFamilyMembers } from '@/lib/family-data';
import { changePhoneView, createPhone } from '@/lib/phone-keys';
import { __resetPhoneKeysForTests, phonesUnder } from '@/lib/phone-keys-file';
import { currentSignInMark } from '@/lib/auth';
import { phonesListening } from '@/lib/phone-news';
import { readRewardData, requestReward } from '@/lib/reward-data';
import { isoDateInTZ } from '@/lib/timezone';
import { seedDataFile, silenceConsole } from '@/test-utils';

silenceConsole();

const PASSWORD = 'a-long-password-for-tests';
const ZONE = 'America/Chicago';
const at = '2026-01-01T00:00:00.000Z';
const FILE = () => path.join(process.cwd(), 'data', 'phone-keys.json');
const day = () => isoDateInTZ(new Date(), ZONE);

let visitor = 0;
interface Init { method?: string; key?: string; cookie?: string; body?: unknown; headers?: Record<string, string> }
function ask(url: string, init: Init = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers: {
      [CLIENT_IP_HEADER]: `192.168.${1 + Math.floor(visitor / 200)}.${1 + (visitor % 200)}`,
      ...(init.key ? { authorization: `Bearer ${init.key}` } : {}),
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...init.headers,
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0];
const says = async (res: Response, status: number, code?: string) => {
  const body = await res.json();
  expect([res.status, body.code]).toEqual([status, code]);
  expect(body.detail).toBeUndefined();
  return body;
};
const signIn = async (init: Init = {}) => login.POST(ask('/api/auth/login', { body: { password: PASSWORD, rememberMe: true }, ...init }));
const addPhone = async () => (await (await keys.POST(ask('/api/phone/keys', { cookie: cookieOf(await signIn()), body: { name: 'Test iPhone', platform: 'ios' } }))).json()) as { id: string; key: string };
const pages = async (key: string) => cookieOf(await session.POST(ask('/api/phone/session', { method: 'POST', key })));
const kindOf = async (cookie: string) => (await sessionIn(new Headers({ cookie })))?.kind ?? null;
const setView = (key: string, wanted: unknown, typed?: unknown) => view.PUT(ask('/api/phone/view', { method: 'PUT', key, body: { view: wanted, ...(typed === undefined ? {} : { password: typed }) } }));
const MIA = { kind: 'kid', memberId: 'mia' };
const ALL = { kind: 'kid', everybody: true };
const GROWN_UP = { kind: 'grownUp' };
const tick = (cookie: string, memberId: unknown, choreId = 'dishes') => chores.POST(ask('/api/chores', { cookie, body: { choreId, memberId, date: day(), direction: 'complete' } }));

beforeEach(async () => {
  visitor += 1;
  await fs.rm(path.join(process.cwd(), 'data'), { recursive: true, force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  await seedDataFile('data/config.json', { version: 1, screens: [], settings: { timezone: ZONE, locale: 'en-US', calendar: {} } });
  __resetConfigReadCacheForTests();
  await seedDataFile('data/family.json', { members: [
    { id: 'noah', name: 'Noah', color: '#22c55e', createdAt: at, updatedAt: at },
    { id: 'mia', name: 'Mia', color: '#60a5fa', createdAt: at, updatedAt: at },
  ], migrated: true });
  const chore = (id: string, assigneeIds: string[], extra = {}) => ({ id, name: id, emoji: '', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds, rotation: 'fixed', createdAt: at, ...extra });
  await seedDataFile('data/chores.json', { chores: [chore('dishes', ['noah', 'mia']), chore('bins', ['noah'])] });
  await seedDataFile('data/rewards.json', { rewards: [{ id: 'trip', name: 'Trip', emoji: '', cost: 5, description: '', memberIds: [], enabled: true }], balances: { mia: 20, noah: 20 }, redemptions: [] });
  await setPassword(PASSWORD);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('switching to kid view', () => {
  it('takes only the key, and ends every grown-up sign-in the phone had at once', async () => {
    const { key } = await addPhone();
    const old = await pages(key);
    const typed = cookieOf(await signIn({ cookie: old }));
    expect([await kindOf(old), await kindOf(typed)]).toEqual(['phone', 'password']);

    const res = await setView(key, MIA);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await says(res, 200)).toEqual({ view: { kind: 'kid', memberId: 'mia', everybody: false } });

    // The day's sign-in on the pages, and the password somebody typed there.
    for (const cookie of [old, typed]) {
      expect(await kindOf(cookie)).toBeNull();
      expect((await config.GET(ask('/api/config', { cookie }))).status).toBe(401);
      expect((proxy(ask('/remote', { cookie })) as Response).headers.get('location')).toContain('/login');
      // And neither is worth more than no sign-in for a child's own writes from outside.
      expect((await chores.POST(ask('/api/chores', { cookie: `__Host-${cookie}`, headers: { 'x-hs-remote': '1' }, body: { choreId: 'dishes', memberId: 'noah', date: day(), direction: 'complete' } }))).status).toBe(401);
    }
    const now = await pages(key);
    expect(await kindOf(now)).toBe('kid');
    expect(await headersHoldSignIn(new Headers({ cookie: now }))).toBe(false);
    // Saved, not only remembered.
    __resetPhoneKeysForTests();
    expect(await kindOf(old)).toBeNull();
    expect(await kindOf(now)).toBe('kid');
  });

  it('refuses a view that makes no sense, and changes nothing', async () => {
    const { key } = await addPhone();
    for (const bad of [undefined, null, 'kid', {}, { kind: 'admin' }, { kind: 'kid' }, { kind: 'kid', memberId: 'mia', everybody: true }, { kind: 'kid', memberId: 5 }, { kind: 'kid', everybody: 'yes' }]) {
      await says(await setView(key, bad), 400, 'phone.badRequest');
    }
    await says(await setView(key, { kind: 'kid', memberId: 'nobody' }), 400, 'phone.personUnknown');
    expect((await (await me.GET(ask('/api/phone/me', { key }))).json()).view).toEqual(GROWN_UP);
  });
});

describe('switching back', () => {
  it('takes the password in the same request, and leaves no sign-in behind', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const kid = await pages(key);
    await says(await setView(key, GROWN_UP), 403, 'phone.kidView');
    await says(await setView(key, GROWN_UP, ''), 400, 'password_required');
    await says(await setView(key, GROWN_UP, 'wrong'), 401, 'invalid_password');
    expect(await kindOf(kid)).toBe('kid');

    const res = await setView(key, GROWN_UP, PASSWORD);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await says(res, 200)).toEqual({ view: GROWN_UP });
    expect(await kindOf(kid)).toBeNull();
    expect(await kindOf(await pages(key))).toBe('phone');
  });

  it('takes it for another child and for everybody too, and not for the view it has', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    await says(await setView(key, ALL), 403, 'phone.kidView');
    await says(await setView(key, { kind: 'kid', memberId: 'noah' }), 403, 'phone.kidView');
    await says(await setView(key, MIA), 200);
    await says(await setView(key, ALL, PASSWORD), 200);
  });

  it('counts wrong tries with the sign-in page\'s, one count for both', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    for (let i = 0; i < 6; i += 1) await says(await setView(key, GROWN_UP, `wrong-${i}`), 401, 'invalid_password');
    for (let i = 0; i < 4; i += 1) await says(await signIn({ body: { password: `wrong-${i}` } }), 401, 'invalid_password');
    const waiting = await setView(key, GROWN_UP, PASSWORD);
    expect(Number(waiting.headers.get('retry-after'))).toBeGreaterThan(0);
    await says(waiting, 429, 'rate_limited');
    await says(await signIn(), 429, 'rate_limited');
    expect((await (await me.GET(ask('/api/phone/me', { key }))).json()).view).toMatchObject({ kind: 'kid' });
  });

  it('does not take the old view back from a file that could not be saved', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const kid = await pages(key);
    const write = vi.spyOn(fs, 'open').mockRejectedValue(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    expect((await setView(key, GROWN_UP, PASSWORD)).status).toBeGreaterThanOrEqual(500);
    // Nothing wider than what is on the disk.
    expect((await (await me.GET(ask('/api/phone/me', { key }))).json()).view).toMatchObject({ kind: 'kid' });
    expect(await kindOf(kid)).not.toBe('phone');
    write.mockRestore();
    await says(await setView(key, GROWN_UP, PASSWORD), 200);
  });
});

describe('what a child\'s phone may do with its key', () => {
  it('is the short list', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const params = Promise.resolve({ id: 'x', itemId: 'x' });
    const body = {};
    for (const res of [
      await dinnerPhoto.GET(ask('/api/phone/dinner-photo', { key })), await walls.GET(ask('/api/phone/walls', { key })), await timer.POST(ask('/api/phone/timer', { key, body })), await photos.POST(ask('/api/phone/photos', { key, body })),
      await shopping.POST(ask('/api/phone/shopping', { key, body })), await requests.POST(ask('/api/phone/requests/x', { key, body: { answer: 'yes' } }), { params }),
    ]) await says(res, 403, 'phone.kidView');
    expect((await push.PUT(ask('/api/phone/push', { method: 'PUT', key, body: { token: 'ab'.repeat(32), environment: 'production' } }))).status).toBeLessThan(300);
  });

  it('cannot say yes to a reward its child asked for, by key or by the pages', async () => {
    const { key } = await addPhone();
    const reward = { id: 'trip', name: 'Trip', emoji: '', cost: 5, description: '', memberIds: [], enabled: true };
    await seedDataFile('data/rewards.json', { rewards: [reward], balances: { mia: 20 }, redemptions: [], askFirst: true });
    const { request: { id } } = await requestReward(reward, 'mia', 'Mia');
    await setView(key, MIA);
    const params = Promise.resolve({ id });
    await says(await requests.POST(ask(`/api/phone/requests/${id}`, { key, body: { answer: 'yes' } }), { params }), 403, 'phone.kidView');
    await says(await rewardAnswer.POST(ask(`/api/rewards/requests/${id}`, { cookie: await pages(key), body: { answer: 'yes' } }), { params }), 403, 'phone.kidView');
  });

  it('changes its quiet hours and two choices about itself, and not whose it is', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const put = (body: unknown) => me.PUT(ask('/api/phone/me', { method: 'PUT', key, body }));
    for (const body of [{ name: 'Mine' }, { memberId: 'noah' }, { memberId: null }, { view: GROWN_UP }, { choices: { rewards: true } }, { quiet: null, name: 'Mine' }]) await says(await put(body), 403, 'phone.kidView');
    expect(await says(await put({ quiet: { from: '20:00', to: '07:00' }, choices: { timers: false, allDone: true } }), 200)).toMatchObject({ name: 'Test iPhone', quiet: { from: '20:00', to: '07:00' }, choices: { timers: false, allDone: true } });
  });

  it('reads about its own child, or the children', async () => {
    const { key } = await addPhone();
    const read = async () => {
      const [now, self] = [await today.GET(ask('/api/phone/today', { key })), await me.GET(ask('/api/phone/me', { key }))];
      return { today: await now.json(), people: (await self.json()).people.map((person: { id: string }) => person.id) };
    };
    expect((await read()).today.people).toHaveLength(2);
    await setView(key, MIA);
    const mia = await read();
    expect(mia.people).toEqual(['mia']);
    expect(mia.today).toMatchObject({ people: [{ id: 'mia', choresDone: 0, choresOwed: 1 }], events: [], dinner: null, shopping: null, requests: [], timer: null });
    expect(mia.today.missing).toBeUndefined();
    await setView(key, ALL, PASSWORD);
    expect((await read()).people).toEqual(['noah', 'mia']);
  });

  it('hears nothing about rewards or notes', async () => {
    const { key, id } = await addPhone();
    await me.PUT(ask('/api/phone/me', { method: 'PUT', key, body: { choices: { rewards: true, notes: true, allDone: true, timers: true } } }));
    await push.PUT(ask('/api/phone/push', { method: 'PUT', key, body: { token: 'ab'.repeat(32), environment: 'production' } }));
    const listening = async (kind: Parameters<typeof phonesListening>[1]) => phonesListening(phonesUnder((await currentSignInMark())!), kind).map((phone) => phone.id);
    const kinds = ['reward', 'note', 'allDone', 'timer'] as const;
    for (const kind of kinds) expect(await listening(kind), kind).toEqual([id]);
    await setView(key, MIA);
    for (const kind of kinds) expect(await listening(kind), kind).toEqual(kind === 'reward' || kind === 'note' ? [] : [id]);
  });
});

describe('what a child\'s phone may do on the kids\' page', () => {
  it('is for its own child: another child\'s id is refused on every write and on the ticket history', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const cookie = await pages(key);
    const post = (url: string, body: unknown) => ask(url, { cookie, body });
    const as = async (memberId: unknown) => [
      await tick(cookie, memberId),
      await grab.POST(post('/api/chores/grab', { choreId: 'dishes', memberId, action: 'grab' })),
      await rewards.POST(post('/api/rewards', { rewardId: 'trip', memberId })),
      await goal.POST(post('/api/rewards/goal', { memberId, rewardId: 'trip' })),
      await ledger.GET(ask(`/api/rewards/ledger?member=${String(memberId)}`, { cookie })),
    ];
    for (const res of await as('noah')) await says(res, 403, 'phone.kidView');
    for (const memberId of [undefined, null, ['mia'], { id: 'mia' }, '']) await says(await tick(cookie, memberId), 403, 'phone.kidView');
    const [ticked, , taken, saved, history] = await as('mia');
    expect([ticked.status, taken.status, saved.status, history.status]).toEqual([200, 200, 200, 200]);
    // The reading the page opens with is there too.
    expect((await chores.GET(ask('/api/chores', { cookie }))).status).toBe(200);
    expect((await rewards.GET(ask('/api/rewards', { cookie }))).status).toBe(200);
  });

  it('is every child\'s with everybody', async () => {
    const { key } = await addPhone();
    await setView(key, ALL);
    const cookie = await pages(key);
    expect((await tick(cookie, 'mia')).status).toBe(200);
    expect((await tick(cookie, 'noah')).status).toBe(200);
  });

  it('asks a grown-up first when the family has that on, and spends nothing', async () => {
    await seedDataFile('data/rewards.json', { rewards: [{ id: 'trip', name: 'Trip', emoji: '', cost: 5, description: '', memberIds: [], enabled: true }], balances: { mia: 20 }, redemptions: [], askFirst: true });
    const { key } = await addPhone();
    await setView(key, MIA);
    const asked = await rewards.POST(ask('/api/rewards', { cookie: await pages(key), body: { rewardId: 'trip', memberId: 'mia' } }));
    expect(asked.status).toBe(200);
    expect(await readRewardData()).toMatchObject({ redemptions: [], requests: [{ memberId: 'mia', status: 'waiting' }] });
  });

  it('never counts as a grown-up: the code is asked for, and grown-up routes refuse it', async () => {
    const { key } = await addPhone();
    await setView(key, ALL);
    const cookie = await pages(key);
    for (const url of ['/api/chores', '/api/rewards', '/api/grown-up-code']) expect(await hasSignedInSession(ask(url, { cookie }))).toBe(false);
    await says(await putBack.POST(ask('/api/chores/put-back', { cookie, body: { choreId: 'dishes', memberId: 'mia', date: day() } })), 403, 'phone.kidView');
    await says(await config.GET(ask('/api/config', { cookie })), 403, 'phone.kidView');
    await says(await phones.GET(ask('/api/phones', { cookie })), 403, 'phone.kidView');
    await says(await keys.POST(ask('/api/phone/keys', { cookie, body: { name: 'Second', platform: 'ios' } })), 403, 'phone.kidView');
  });
});

describe('getting round kid view', () => {
  it('is not done by asking for the grown-up view just as a grown-up switches the phone', async () => {
    const mark = await currentSignInMark();
    const { phone } = await createPhone({ name: 'Racer', platform: 'ios', mark: mark!, door: 'home' });
    const seen = phone.viewChanges;
    await changePhoneView(phone.id, mark, { kind: 'kid', memberId: null, everybody: true });
    await expect(changePhoneView(phone.id, mark, { kind: 'grownUp' }, seen)).rejects.toMatchObject({ status: 403, code: 'phone.kidView' });
    expect(phonesUnder(mark).find(({ id }) => id === phone.id)!.view.kind).toBe('kid');
  });

  it('is not done with the open sign-in route, on the page or with the cookie left out', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const cookie = await pages(key);
    // On the pages, not even with the right password: the app is where it is switched back.
    await says(await signIn({ cookie }), 403, 'phone.kidView');
    // From the app itself, a password gets a sign-in for making a key and nothing else.
    const setup = await signIn({ headers: { 'user-agent': 'HomeScreensApp/1' } });
    expect(setup.headers.get('set-cookie')).toContain('Max-Age=600');
    expect(await kindOf(cookieOf(setup))).toBe('setup');
    await says(await config.GET(ask('/api/config', { cookie: cookieOf(setup) })), 403, 'auth.passwordSignInNeeded');
    expect((proxy(ask('/remote', { cookie: cookieOf(setup) })) as Response).headers.get('location')).toContain('/login');
  });

  it('is not done by a password somebody typed on the pages before: it was the phone\'s, for an hour', async () => {
    const { key } = await addPhone();
    const typed = await signIn({ cookie: await pages(key) });
    expect(typed.headers.get('set-cookie')).toContain('Max-Age=3600');
    expect((await config.GET(ask('/api/config', { cookie: cookieOf(typed) }))).status).toBe(200);
    await setView(key, MIA);
    expect((await config.GET(ask('/api/config', { cookie: cookieOf(typed) }))).status).toBe(401);
  });

  it('is not done by changing the password on the pages and keeping that sign-in', async () => {
    const { key } = await addPhone();
    const typed = cookieOf(await signIn({ cookie: await pages(key) }));
    const changed = await password.POST(ask('/api/auth/password', { cookie: typed, body: { currentPassword: PASSWORD, newPassword: 'another-long-password' } }));
    expect(changed.status).toBe(200);
    expect(changed.headers.get('set-cookie')).toMatch(/^hs-session=;.*Max-Age=0/);
  });

  it('is not done by removing the phone or signing everyone out', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const cookie = await pages(key);
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key }))).status).toBeLessThan(300);
    expect(await kindOf(cookie)).toBeNull();
    const again = await addPhone();
    await setView(again.key, MIA);
    const second = await pages(again.key);
    await revokeAllSessions();
    expect(await kindOf(second)).toBeNull();
    await says(await setView(again.key, GROWN_UP, PASSWORD), 401, 'phone.unknown');
  });

  it('is not done by removing a phone that came through the account: its account sign-in brings it back in kid view', async () => {
    const mark = (await currentSignInMark())!;
    const outside = { 'x-hs-remote': '1' };
    const comeIn = async () => createPhone({ name: 'Mia phone', platform: 'ios', mark, signIn: 'account-sign-in-1', door: 'remote' });
    const first = await comeIn();
    expect((await view.PUT(ask('/api/phone/view', { method: 'PUT', key: first.key, headers: outside, body: { view: MIA } }))).status).toBe(200);
    // The one thing a kid's key may do that takes the phone off the list.
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: first.key, headers: outside }))).status).toBe(200);
    expect(phonesUnder(mark)).toEqual([]);

    // The pass a phone comes back with is from the same account sign-in, which the phone still holds.
    __resetPhoneKeysForTests();
    const back = await comeIn();
    expect(back.phone.id).not.toBe(first.phone.id);
    expect(back.phone.view).toEqual({ kind: 'kid', memberId: 'mia', everybody: false });
    await says(await view.PUT(ask('/api/phone/view', { method: 'PUT', key: back.key, headers: outside, body: { view: GROWN_UP } })), 403, 'phone.kidView');
    // Once more round, and still.
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: back.key, headers: outside }))).status).toBe(200);
    const third = await comeIn();
    expect(third.phone.view.kind).toBe('kid');

    // Another account sign-in is another phone, and a grown-up's.
    expect((await createPhone({ name: 'Dad', platform: 'ios', mark, signIn: 'account-sign-in-2', door: 'remote' })).phone.view).toEqual({ kind: 'grownUp' });

    // The password lets it out, and then nothing kept from before puts it back.
    expect((await view.PUT(ask('/api/phone/view', { method: 'PUT', key: third.key, headers: outside, body: { view: GROWN_UP, password: PASSWORD } }))).status).toBe(200);
    expect((await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: third.key, headers: outside }))).status).toBe(200);
    expect((await comeIn()).phone.view).toEqual({ kind: 'grownUp' });
  });

  it('keeps that kid view for nobody when the child leaves the family meanwhile', async () => {
    const mark = (await currentSignInMark())!;
    const outside = { 'x-hs-remote': '1' };
    const first = await createPhone({ name: 'Mia phone', platform: 'ios', mark, signIn: 'account-sign-in-1', door: 'remote' });
    await view.PUT(ask('/api/phone/view', { method: 'PUT', key: first.key, headers: outside, body: { view: MIA } }));
    await me.DELETE(ask('/api/phone/me', { method: 'DELETE', key: first.key, headers: outside }));
    const kept = JSON.parse(await fs.readFile(FILE(), 'utf8')) as { gone: unknown[] };
    expect(kept.gone).toEqual([{ id: first.phone.id, goneKey: null, since: expect.any(Number), installId: null, signIn: 'account-sign-in-1', view: { kind: 'kid', memberId: 'mia', everybody: false } }]);

    const family = await readFamilyData();
    await replaceFamilyMembers({ members: family.members.filter((member) => member.id !== 'mia'), revision: familyRevision(family), removedIds: ['mia'] });
    __resetPhoneKeysForTests();
    const back = await createPhone({ name: 'Mia phone', platform: 'ios', mark, signIn: 'account-sign-in-1', door: 'remote' });
    expect(back.phone.view).toEqual({ kind: 'kid', memberId: null, everybody: false });
  });
});

describe('when the child leaves the family', () => {
  const leave = async (id: string) => {
    const family = await readFamilyData();
    await replaceFamilyMembers({ members: family.members.filter((member) => member.id !== id), revision: familyRevision(family), removedIds: [id] });
  };

  it('the phone is for nobody and may change nothing, until the password says otherwise', async () => {
    const { key } = await addPhone();
    await setView(key, MIA);
    const cookie = await pages(key);
    await leave('mia');
    const nobody = { kind: 'kid', memberId: null, everybody: false };
    expect(await (await me.GET(ask('/api/phone/me', { key }))).json()).toMatchObject({ view: nobody, people: [] });
    expect((await (await today.GET(ask('/api/phone/today', { key }))).json()).people).toEqual([]);
    for (const held of [cookie, await pages(key)]) {
      expect(['kid', null]).toContain(await kindOf(held));
      for (const memberId of ['mia', 'noah', null]) expect([401, 403]).toContain((await tick(held, memberId)).status);
    }
    await says(await setView(key, { kind: 'kid', memberId: 'noah' }), 403, 'phone.kidView');
    await says(await setView(key, GROWN_UP, PASSWORD), 200);
  });

  it('a phone for everybody and a grown-up\'s phone stay what they are', async () => {
    const [all, own] = [await addPhone(), await addPhone()];
    await setView(all.key, ALL);
    await leave('mia');
    expect((await (await me.GET(ask('/api/phone/me', { key: all.key }))).json()).view).toEqual({ kind: 'kid', memberId: null, everybody: true });
    expect((await (await me.GET(ask('/api/phone/me', { key: own.key }))).json()).view).toEqual(GROWN_UP);
  });

  it('a damaged view in the file is a phone for nobody, never a grown-up\'s', async () => {
    const { key } = await addPhone();
    const saved = JSON.parse(await fs.readFile(FILE(), 'utf8'));
    for (const damaged of [undefined, null, 'grownUp', { kind: 'grownup' }, { kind: 'kid', everybody: 'true' }]) {
      saved.phones[0].view = damaged;
      await fs.writeFile(FILE(), JSON.stringify(saved));
      __resetPhoneKeysForTests();
      expect((await (await me.GET(ask('/api/phone/me', { key }))).json()).view, String(damaged)).toEqual({ kind: 'kid', memberId: null, everybody: false });
    }
  });
});

describe('a grown-up on the hub\'s own settings', () => {
  const put = (id: string, cookie: string, wanted: unknown) => onePhone.PUT(ask(`/api/phones/${id}`, { method: 'PUT', cookie, body: { view: wanted } }), { params: Promise.resolve({ id }) });

  it('sees and changes the view, with the password\'s sign-in and no other', async () => {
    const { id, key } = await addPhone();
    const old = await pages(key);
    await says(await put(id, old, MIA), 403, 'auth.passwordSignInNeeded');
    const grownUp = cookieOf(await signIn());
    expect(await says(await put(id, grownUp, MIA), 200)).toEqual({ view: { kind: 'kid', memberId: 'mia', everybody: false } });
    expect(await kindOf(old)).toBeNull();
    expect((await (await phones.GET(ask('/api/phones', { cookie: grownUp }))).json()).phones[0].view).toMatchObject({ kind: 'kid', memberId: 'mia' });
    await says(await put(id, await pages(key), GROWN_UP), 403, 'phone.kidView');
    await says(await put('no-such-phone', grownUp, MIA), 404, 'phone.notFound');
    await says(await put(id, grownUp, GROWN_UP), 200);
  });
});
