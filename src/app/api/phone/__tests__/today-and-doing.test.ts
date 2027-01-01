/** What the phone app reads and does with its key, through the real routes and the real files. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import * as login from '@/app/api/auth/login/route';
import * as dinnerPhoto from '../dinner-photo/route';
import * as keys from '../keys/route';
import * as photos from '../photos/route';
import * as requests from '../requests/[id]/route';
import * as shopping from '../shopping/route';
import * as shoppingItem from '../shopping/[itemId]/route';
import * as timer from '../timer/route';
import * as today from '../today/route';
import * as walls from '../walls/route';
import { clearAuthCache, setPassword } from '@/lib/auth';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';
import { calendarReads } from '@/lib/calendar-read';
import { resetCalendarSourceState } from '@/lib/calendar-source-status';
import { __resetForTests as resetDisplays, drainCommands, setDisplayStatus } from '@/lib/display-commands';
import { libraryRoot } from '@/lib/library-files';
import { __resetPhoneKeysForTests } from '@/lib/phone-keys-file';
import { readMealData } from '@/lib/meal-data';
import { forgetModuleManifestForTests, setModuleManifestForTests } from '@/lib/module-manifest-file';
import { readRewardData, requestReward } from '@/lib/reward-data';
import { readTodoData } from '@/lib/todo-data';
import { startSession } from '@/lib/timer-logic';
import { readSessionCached, updateSessionAtomic } from '@/lib/timer-data';
import { addIsoDays } from '@/lib/iso-date';
import { isoDateInTZ } from '@/lib/timezone';
import { seedDataFile } from '@/test-utils';

const icalEvents = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ical-calendar', () => ({ fetchICalEvents: icalEvents }));

const mealie = vi.hoisted(() => ({ block: vi.fn(), image: vi.fn() }));
vi.mock('@/lib/mealie-plan', async (original) => ({ ...await original<object>(), buildDefaultMealieBlock: mealie.block }));
vi.mock('@/lib/mealie', async (original) => ({ ...await original<object>(), fetchMealieImage: mealie.image }));

const PASSWORD = 'a-long-password-for-tests';
const ZONE = 'America/Chicago';
const at = '2026-01-01T00:00:00.000Z';
let key = '';
let visitor = 0;

function ask(url: string, init: { method?: string; cookie?: string; body?: unknown; form?: FormData; key?: string | null } = {}): NextRequest {
  const held = init.key === undefined ? key : init.key;
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? (init.body || init.form ? 'POST' : 'GET'),
    headers: { [CLIENT_IP_HEADER]: `192.168.7.${visitor}`, ...(held ? { authorization: `Bearer ${held}` } : {}), ...(init.cookie ? { cookie: init.cookie } : {}) },
    ...(init.form ? { body: init.form } : init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const readToday = async () => (await today.GET(ask('/api/phone/today'))).json();
const refused = async (res: Response, status: number, code: string) => {
  const body = await res.json();
  expect([res.status, body.code]).toEqual([status, code]);
  expect(body.error).toEqual(expect.any(String));
  return body;
};

const config = (settings: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({
  version: 1, screens: [], settings: { timezone: ZONE, locale: 'en-US', calendar: {}, ...settings }, ...rest,
});
const seedConfig = async (...args: Parameters<typeof config>) => {
  await seedDataFile('data/config.json', config(...args));
  __resetConfigReadCacheForTests();
};

beforeEach(async () => {
  visitor += 1;
  await fs.rm(path.join(process.cwd(), 'data'), { recursive: true, force: true });
  await fs.rm(libraryRoot(), { recursive: true, force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  resetDisplays();
  calendarReads.cache.clear();
  resetCalendarSourceState();
  icalEvents.mockReset();
  await seedConfig({}, { displays: [{ id: 'main', name: 'Kitchen' }, { id: 'hall', name: 'Hallway' }] });
  await seedDataFile('data/family.json', { members: [
    { id: 'noah', name: 'Noah', color: '#22c55e', emoji: '⚽', createdAt: at, updatedAt: at },
    { id: 'mia', name: 'Mia', color: '#60a5fa', emoji: 'ice-cream', createdAt: at, updatedAt: at },
  ], migrated: true });
  await setPassword(PASSWORD);
  const signedIn = await login.POST(ask('/api/auth/login', { key: null, body: { password: PASSWORD, rememberMe: false } }));
  const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0];
  key = (await (await keys.POST(ask('/api/phone/keys', { key: null, cookie, body: { name: 'Test iPhone', platform: 'ios' } }))).json()).key;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('every route', () => {
  it('opens to a phone\'s key and nothing else', async () => {
    const nobody = { key: null, body: {} };
    const params = Promise.resolve({ id: 'x', itemId: 'x' });
    for (const res of [
      await today.GET(ask('/api/phone/today', { key: null })), await walls.GET(ask('/api/phone/walls', { key: null })),
      await dinnerPhoto.GET(ask('/api/phone/dinner-photo', { key: null })),
      await timer.POST(ask('/api/phone/timer', nobody)), await photos.POST(ask('/api/phone/photos', nobody)),
      await shopping.POST(ask('/api/phone/shopping', nobody)), await shoppingItem.POST(ask('/api/phone/shopping/x', nobody), { params }),
      await requests.POST(ask('/api/phone/requests/x', nobody), { params }),
    ]) await refused(res, 401, 'phone.unknown');
  });
});

describe('today', () => {
  it('answers a household with nothing in it as nothing, not as missing', async () => {
    const answer = await readToday();
    expect(answer).toEqual({
      at: expect.any(Number), date: isoDateInTZ(new Date(), ZONE), timeZone: ZONE, hubName: 'Kitchen', language: 'en-US',
      people: [], events: [], dinner: null, shopping: null, requests: [], timer: null,
      ahead: [1, 2, 3, 4, 5, 6].map((day) => ({ date: addIsoDays(isoDateInTZ(new Date(), ZONE), day), events: [], dinner: null })),
    });
  });

  it('counts each person\'s chores as the wall does', async () => {
    const date = isoDateInTZ(new Date(), ZONE);
    const chore = (id: string, assignees: string[]) => ({ id, name: id, emoji: '🧹', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: assignees, rotation: 'fixed', createdAt: at });
    await seedDataFile('data/chores.json', { chores: [chore('dishes', ['noah', 'mia']), chore('bins', ['noah'])] });
    await seedDataFile('data/chore-completions.json', { completions: [{ choreId: 'dishes', memberId: 'noah', date, completedAt: new Date().toISOString() }] });
    expect((await readToday()).people).toEqual([
      { id: 'noah', name: 'Noah', emoji: '⚽', color: '#22c55e', choresDone: 1, choresOwed: 2 },
      // A drawn icon is no emoji, so the app is not handed its name.
      { id: 'mia', name: 'Mia', emoji: null, color: '#60a5fa', choresDone: 0, choresOwed: 1 },
    ]);
  });

  it('leaves out the chores and the dinner of a hub whose modules file turns them off', async () => {
    const date = isoDateInTZ(new Date(), ZONE);
    await seedDataFile('data/chores.json', { chores: [{ id: 'dishes', name: 'dishes', emoji: '🧹', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['noah'], rotation: 'fixed', createdAt: at }] });
    await seedDataFile('data/meals.json', { savedMeals: [{ id: 't', name: 'Tacos', emoji: '🌮' }], plan: [{ date, slot: 'dinner', mealId: 't', time: '18:00' }], groceryChecked: {}, settings: {} });
    setModuleManifestForTests({ modules: { mode: 'except', names: ['chore-chart', 'fullscreen-chore-chart', 'meal-planner', 'fullscreen-meal-planner'] } });
    try {
      const answer = await readToday();
      expect(answer.people).toEqual([]);
      expect(answer.dinner).toBeNull();
      expect(answer.missing).toBeUndefined();
    } finally {
      forgetModuleManifestForTests();
    }
    expect((await readToday()).people).toHaveLength(1);
  });

  it('says what is for dinner and when to start on it', async () => {
    const date = isoDateInTZ(new Date(), ZONE);
    await seedDataFile('data/meals.json', {
      savedMeals: [{ id: 't', name: 'Tacos', emoji: '🌮', prepTime: 15, cookTime: 30, ingredients: [{ name: 'Beef', amount: '1 lb' }] }],
      plan: [{ date, slot: 'dinner', mealId: 't', time: '18:00' }], groceryChecked: {}, settings: {},
    });
    const { dinner, shopping: list } = await readToday();
    expect(dinner).toMatchObject({ name: 'Tacos', emoji: '🌮' });
    expect(new Date(dinner.startCookingAt).toLocaleTimeString('en-US', { timeZone: ZONE, hour12: false, hour: '2-digit', minute: '2-digit' })).toBe('17:15');
    expect(list).toMatchObject({ listId: 'groceries', items: [{ text: 'Beef (1 lb)' }], more: 0 });
  });

  it('has photos of the dinners that come from Mealie and are planned, and of nothing else', async () => {
    const photo = (mark: string | null) => dinnerPhoto.GET(ask(`/api/phone/dinner-photo?photo=${mark}`));
    const date = isoDateInTZ(new Date(), ZONE);
    await seedDataFile('data/meals.json', { savedMeals: [{ id: 't', name: 'Tacos' }], plan: [{ date, slot: 'dinner', mealId: 't' }], groceryChecked: {}, settings: {} });
    expect((await readToday()).dinner).toMatchObject({ name: 'Tacos', photo: null });
    for (const mark of [null, '', 'undefined', '0123456789abcdef']) await refused(await photo(mark), 404, 'phone.noPhoto');

    const [chicken, soup, later] = ['0', '1', '2'].map((first) => `${first}f1e2d3c-4b5a-4968-8776-655443322110`);
    const served = (version: string) => mealie.block.mockResolvedValue({
      status: 'ok',
      plan: [{ date, slot: 'dinner', mealId: chicken }, { date: addIsoDays(date, 2), slot: 'dinner', mealId: soup }, { date: addIsoDays(date, 7), slot: 'dinner', mealId: later }],
      meals: [chicken, soup, later].map((id) => ({ id, name: `Dish ${id[0]}`, photoUrl: `/api/mealie/image/${id}?v=${version}` })),
    });
    await seedDataFile('data/meals.json', { savedMeals: [], plan: [], groceryChecked: {}, settings: { planSource: 'mealie' } });
    served('one');
    mealie.image.mockImplementation(async (id: string) => new Response(new TextEncoder().encode(id)));
    const { dinner, ahead } = await readToday();
    expect(dinner).toMatchObject({ name: 'Dish 0', photo: expect.stringMatching(/^[0-9a-f]{16}$/) });
    expect(ahead.map((day: { dinner: { name: string } | null }) => day.dinner?.name ?? null)).toEqual([null, 'Dish 1', null, null, null, null]);
    for (const [mark, id] of [[dinner.photo, chicken], [ahead[1].dinner.photo, soup]]) {
      const answer = await photo(mark);
      expect([answer.status, answer.headers.get('content-type'), await answer.text()]).toEqual([200, 'image/webp', id]);
      expect(mealie.image).toHaveBeenLastCalledWith(id, 'min-original');
    }
    // A new photo of the same dish is one the phone has not got yet.
    served('two');
    expect((await readToday()).dinner.photo).not.toBe(dinner.photo);
    await refused(await photo(dinner.photo), 404, 'phone.noPhoto');
  });

  it('shows who is asking, with everything they have', async () => {
    const reward = { id: 'trip', name: 'Ice cream trip', emoji: '🍦', cost: 25, description: '', memberIds: [], enabled: true };
    await seedDataFile('data/rewards.json', { rewards: [reward], balances: { mia: 31 }, redemptions: [], askFirst: true });
    const { request } = await requestReward(reward, 'mia', 'Mia');
    expect((await readToday()).requests).toEqual([
      { id: request.id, memberId: 'mia', memberName: 'Mia', rewardName: 'Ice cream trip', emoji: '🍦', cost: 25, balance: 31, askedAt: Date.parse(request.askedAt) },
    ]);
  });

  describe('events', () => {
    const NOW = new Date('2026-12-22T18:00:00.000Z'); // noon at home
    const event = (id: string, start: string, end: string) => ({ id, title: id, start, end, allDay: !start.includes('T'), calendarColor: '#60a5fa', sourceId: 's' });
    const withCalendar = () => seedConfig({ calendar: { icalSources: [{ id: 's', name: 'Family', url: 'https://example.com/a.ics', color: '#60a5fa', enabled: true }] } });

    it('are those not over yet today, all-day first', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
      await withCalendar();
      icalEvents.mockResolvedValue({ results: [{ id: 's', name: 'Family', ok: true }], events: [
        event('breakfast', '2026-12-22T14:00:00Z', '2026-12-22T15:00:00Z'),
        event('soccer', '2026-12-22T22:00:00Z', '2026-12-22T23:00:00Z'),
        event('lunch', '2026-12-22T17:30:00Z', '2026-12-22T18:30:00Z'),
        event('holiday', '2026-12-22', '2026-12-23'),
        event('late', '2026-12-23T05:30:00Z', '2026-12-23T06:30:00Z'),
        event('tomorrow', '2026-12-23', '2026-12-24'),
        event('past midnight', '2026-12-23T06:00:00Z', '2026-12-23T07:00:00Z'),
      ] });
      const { events } = await readToday();
      expect(events.map((e: { id: string }) => e.id)).toEqual(['holiday', 'lunch', 'soccer', 'late']);
      expect(events[0]).toEqual({ id: 'holiday', title: 'holiday', start: Date.parse('2026-12-22T06:00:00Z'), end: Date.parse('2026-12-23T06:00:00Z'), allDay: true, color: '#60a5fa' });
    });

    it('of the next days are with their day, at most four of each', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: NOW });
      await withCalendar();
      const many = [5, 4, 3, 2, 1].map((hour) => event(`party ${hour}`, `2026-12-25T1${hour}:00:00Z`, `2026-12-25T1${hour}:30:00Z`));
      icalEvents.mockResolvedValue({ results: [{ id: 's', name: 'Family', ok: true }], events: [
        // Both go on into the 23rd at home, and only the holiday is of that day too.
        event('late', '2026-12-23T05:30:00Z', '2026-12-23T06:30:00Z'), event('trip', '2026-12-22', '2026-12-24'),
        event('piano', '2026-12-23T23:00:00Z', '2026-12-24T00:00:00Z'), ...many,
        event('last', '2026-12-28', '2026-12-29'), event('too far', '2026-12-29', '2026-12-30'),
      ] });
      const { ahead } = await readToday();
      const days = Object.fromEntries(ahead.map((day: { date: string; events: { id: string }[] }) => [day.date, day.events.map(({ id }) => id)]));
      expect(days).toEqual({
        '2026-12-23': ['trip', 'piano'], '2026-12-24': [], '2026-12-25': ['party 1', 'party 2', 'party 3', 'party 4'], '2026-12-26': [], '2026-12-27': [], '2026-12-28': ['last'],
      });
    });

    it('are named as missing when no calendar answers', async () => {
      await withCalendar();
      icalEvents.mockRejectedValue(new Error('no'));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      expect(await readToday()).toMatchObject({ events: [], missing: ['events'], people: [] });
    });

    it('do not hold up the rest when a calendar is slow, and one that is known is used', async () => {
      await withCalendar();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      let arrive = (_: unknown) => {};
      icalEvents.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
      const began = Date.now();
      expect(await readToday()).toMatchObject({ events: [], missing: ['events'] });
      expect(Date.now() - began).toBeLessThan(4500);
      // The slow answer came in after all, and the next ask has it at once.
      const now = Date.now();
      arrive({ results: [{ id: 's', name: 'Family', ok: true }], events: [event('soon', new Date(now - 60_000).toISOString(), new Date(now + 60_000).toISOString())] });
      await vi.waitFor(async () => expect((await readToday()).events).toMatchObject([{ id: 'soon' }]));
      expect(icalEvents).toHaveBeenCalledTimes(1);
    }, 15_000);
  });
});

describe('a grown-up\'s answer', () => {
  it('counts once, whoever gives it, and says what stands to the other', async () => {
    const reward = { id: 'trip', name: 'Ice cream trip', emoji: '🍦', cost: 25, description: '', memberIds: [], enabled: true };
    await seedDataFile('data/rewards.json', { rewards: [reward], balances: { mia: 31 }, redemptions: [], askFirst: true });
    const { request: { id } } = await requestReward(reward, 'mia', 'Mia');
    const answer = (said: unknown, of = id) => requests.POST(ask(`/api/phone/requests/${of}`, { body: { answer: said } }), { params: Promise.resolve({ id: of }) });
    await refused(await answer('perhaps'), 400, 'phone.badRequest');
    const both = await Promise.all([answer('yes'), answer('yes')]);
    expect(await Promise.all(both.map((res) => res.json()))).toEqual([{ request: { id, status: 'yes' } }, { request: { id, status: 'yes' } }]);
    expect(await refused(await answer('notYet'), 409, 'phone.alreadyAnswered')).toMatchObject({ request: { id, status: 'yes' } });
    await refused(await answer('yes', 'nobody'), 404, 'phone.requestGone');
    expect(await readRewardData()).toMatchObject({ balances: { mia: 6 }, redemptions: [{ rewardId: 'trip' }] });
  });
});

describe('the shopping list', () => {
  const add = (body: Record<string, unknown>) => shopping.POST(ask('/api/phone/shopping', { body }));
  const tick = (id: string, done: unknown, listId = 'groceries') => shoppingItem.POST(ask(`/api/phone/shopping/${id}`, { body: { listId, done } }), { params: Promise.resolve({ itemId: id }) });
  beforeEach(async () => {
    const date = isoDateInTZ(new Date(), ZONE);
    await seedDataFile('data/todos.json', { migratedFromConfig: true, lists: [{ id: 'l1', name: 'Shopping', slug: 'shopping', repeat: 'never', createdAt: at, updatedAt: at, items: [] }] });
    await seedDataFile('data/meals.json', {
      savedMeals: [{ id: 't', name: 'Tacos', ingredients: [{ name: 'Crème fraîche / dip', amount: '' }] }],
      plan: [{ date, slot: 'dinner', mealId: 't' }], groceryChecked: {}, settings: { groceryExtrasListId: 'l1' },
    });
  });

  it('adds once for one clientId, and once for the same words', async () => {
    const first = await (await add({ text: ' Paper  towels ', clientId: 'c-1' })).json();
    expect(first.item).toMatchObject({ text: 'Paper towels' });
    expect(await (await add({ text: 'Paper towels', clientId: 'c-1' })).json()).toEqual(first);
    expect(await (await add({ listId: 'groceries', text: 'paper towels', clientId: 'c-2' })).json()).toEqual(first);
    expect((await readTodoData()).lists[0].items).toHaveLength(1);
  });

  it('ticks and puts back what today showed, wherever it came from', async () => {
    await add({ text: 'Milk' });
    const shown = async () => (await readToday()).shopping.items.map((item: { text: string }) => item.text);
    const { items } = (await readToday()).shopping;
    expect(items.map((item: { text: string }) => item.text)).toEqual(['Crème fraîche / dip', 'Milk']);
    for (const { id } of items) {
      expect(id).toMatch(/^[\w-]+$/);
      expect(await (await tick(id, true)).json()).toEqual({ item: { id, done: true } });
      expect((await tick(id, true)).status).toBe(200);
    }
    expect(await shown()).toEqual([]);
    expect(Object.values((await readMealData()).groceryChecked).flat()).toHaveLength(1);
    await tick(items[0].id, false);
    expect(await shown()).toEqual(['Crème fraîche / dip']);
  });

  it('shows six and counts the rest', async () => {
    for (const text of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) await add({ text });
    const { shopping: list } = await readToday();
    expect(list.items).toHaveLength(6);
    expect(list.more).toBe(2);
  });

  it('refuses in words the app can show', async () => {
    await refused(await add({ text: '  ' }), 400, 'phone.textMissing');
    await refused(await add({ text: 'x'.repeat(201) }), 400, 'phone.textTooLong');
    await refused(await add({ text: 'Milk', listId: 'l1' }), 404, 'phone.listGone');
    await refused(await add({ text: 'Milk', clientId: 'not one!' }), 400, 'phone.badRequest');
    await refused(await tick('nonsense', true), 404, 'phone.itemGone');
    const { item } = await (await add({ text: 'Milk' })).json();
    await refused(await tick(item.id, 'yes'), 400, 'phone.badRequest');
    await seedDataFile('data/meals.json', { savedMeals: [], plan: [], groceryChecked: {}, settings: {} });
    await refused(await add({ text: 'Eggs' }), 409, 'phone.noShoppingList');
    await refused(await tick(item.id, true), 404, 'phone.itemGone');
  });
});

describe('the timer', () => {
  const press = async (id: string, action: string, clientId?: string) => timer.POST(ask('/api/phone/timer', { body: { id, action, clientId } }));
  const start = async (sec = 300) => {
    const session = startSession({ kind: 'quick', durationSec: sec, targets: 'all' }, Date.now());
    await updateSessionAtomic(() => ({ session }));
    return session;
  };

  it('is in today with a name in the household\'s language', async () => {
    const { id, startedAt } = await start();
    expect((await readToday()).timer).toEqual({ id, label: '5 minute timer', stepLabel: null, startedAt, endsAt: startedAt + 300_000, durationSec: 300, pausedAt: null, waiting: false });
    await seedConfig({ locale: 'de-DE' });
    expect((await readToday()).timer.label).toBe('Timer für 5 Minuten');
  });

  it('adds one minute for one press, however often it is sent', async () => {
    const { id } = await start();
    const [one, two] = await Promise.all([press(id, 'addMinute', 'tap-1'), press(id, 'addMinute', 'tap-1')]);
    expect(await one.json()).toEqual(await two.json());
    expect((await readSessionCached()).session!.steps[0].durationSec).toBe(360);
    await press(id, 'addMinute', 'tap-2');
    expect((await readSessionCached()).session!.steps[0].durationSec).toBe(420);
  });

  it('pauses, resumes and stops, and has nothing to do once it is over', async () => {
    const { id } = await start();
    expect(await (await press(id, 'pause')).json()).toMatchObject({ timer: { endsAt: null, pausedAt: expect.any(Number) } });
    expect((await press(id, 'pause')).status).toBe(200);
    expect(await (await press(id, 'resume')).json()).toMatchObject({ timer: { endsAt: expect.any(Number), pausedAt: null } });
    expect(await (await press(id, 'stop')).json()).toEqual({ timer: null });
    expect(await (await press(id, 'addMinute')).json()).toEqual({ timer: null });
    expect((await readToday()).timer).toBeNull();
  });

  it('leaves another timer alone and says which one it is', async () => {
    const old = await start();
    const now = await start(60);
    expect(await refused(await press(old.id, 'stop'), 409, 'phone.timerChanged')).toMatchObject({ timer: { id: now.id } });
    expect((await readSessionCached()).session!.status).toBe('running');
    await refused(await press(now.id, 'explode'), 400, 'phone.badRequest');
  });
});

describe('pictures', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from('JFIF\0'), Buffer.alloc(200)]);
  const form = (fields: Record<string, string>, file: File | null = new File([JPEG], 'IMG 1.jpeg', { type: 'image/jpeg' })) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    if (file) data.set('file', file);
    return data;
  };
  const send = (...args: Parameters<typeof form>) => photos.POST(ask('/api/phone/photos', { form: form(...args) }));
  const online = (id: string) => setDisplayStatus({ currentScreen: { id: 's', name: 'S', index: 0 }, screenCount: 1 } as never, id);
  beforeEach(async () => { await fs.mkdir(path.join(libraryRoot(), 'Trips', '2026'), { recursive: true }); });

  it('can go to every wall and every album', async () => {
    expect(await (await walls.GET(ask('/api/phone/walls'))).json()).toEqual({
      walls: [{ id: 'main', name: 'Kitchen' }, { id: 'hall', name: 'Hallway' }],
      albums: [{ path: '', name: 'Main folder' }, { path: 'Trips', name: 'Trips' }, { path: 'Trips/2026', name: '2026' }],
    });
    await seedConfig();
    expect((await (await walls.GET(ask('/api/phone/walls'))).json()).walls).toHaveLength(1);
  });

  it('are kept once and shown on the wall that was picked', async () => {
    online('hall');
    drainCommands('hall');
    const sent = { album: 'Trips', wallId: 'hall', showNow: '1', clientId: 'photo-1' };
    const [one, two] = await Promise.all([send(sent), send(sent)]);
    expect(await one.json()).toEqual({ path: 'Trips/IMG_1.jpg', shown: true });
    expect(await two.json()).toEqual({ path: 'Trips/IMG_1.jpg', shown: true });
    expect(await fs.readdir(path.join(libraryRoot(), 'Trips'))).toEqual(['2026', 'IMG_1.jpg']);
    expect(drainCommands('hall')).toMatchObject([{ type: 'show-photo', payload: { kind: 'image', durationMs: 60_000, url: expect.stringContaining('IMG_1.jpg') } }]);
    expect(drainCommands('main')).toEqual([]);
  });

  it('are kept but not shown when the wall is off, gone or not asked to', async () => {
    expect(await (await send({ album: '', wallId: 'main', showNow: '1' })).json()).toEqual({ path: 'IMG_1.jpg', shown: false });
    online('main');
    expect(await (await send({ album: '', wallId: 'attic', showNow: '1' })).json()).toEqual({ path: 'IMG_1-2.jpg', shown: false });
    expect(await (await send({ album: '', wallId: 'main' })).json()).toMatchObject({ shown: false });
    // Nobody named: the main wall.
    expect(await (await send({ album: '', showNow: '1' })).json()).toMatchObject({ shown: true });
  });

  it('are refused when they are not a JPEG, too big, or for an album that is not there', async () => {
    await refused(await send({ album: '' }, null), 400, 'phone.badRequest');
    await refused(await send({ album: '' }, new File([JPEG], 'a.png', { type: 'image/png' })), 400, 'phone.photoKind');
    await refused(await send({ album: '' }, new File(['<script>'], 'a.jpg', { type: 'image/jpeg' })), 400, 'library.badType');
    for (const album of ['Nowhere', '../..', 'Trips/']) await refused(await send({ album }), 404, 'phone.albumGone');
    await refused(await send({ album: '' }, new File([JPEG, Buffer.alloc(10 * 1024 * 1024)], 'a.jpg', { type: 'image/jpeg' })), 413, 'library.tooBig');
    expect((await send({ album: '' }, new File([JPEG, Buffer.alloc(12 * 1024 * 1024)], 'a.jpg', { type: 'image/jpeg' }))).status).toBe(413);
    expect(await fs.readdir(libraryRoot())).toEqual(['Trips']);
  });
});
