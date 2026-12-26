/**
 * When a phone with widgets is told that something on them changed. Real files
 * and the real way of saving them; only the clock and the sending are ours.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { seedDataFile, silenceConsole } from '@/test-utils';
import { clearAuthCache, currentSignInMark, setPassword } from '../auth';
import { calendarReads, fetchCalendars, prepareCalendarRead } from '../calendar-read';
import { resetCalendarSourceState } from '../calendar-source-status';
import { updateCompletionsAtomic } from '../chore-completion-data';
import { __resetConfigReadCacheForTests } from '../config-cache';
import { updateMealData } from '../meal-data';
import { deliverToday } from '../phone-delivery';
import { changePhone, createPhone } from '../phone-keys';
import { __resetPhoneKeysForTests, type PhoneEntry } from '../phone-keys-file';
import { __lookedForTests, __stopPhoneWidgetsForTests, startPhoneWidgets } from '../phone-widgets';
import { addItemIfNew } from '../todo-actions';
import { updateTodoData } from '../todo-data';

silenceConsole();
const icalEvents = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ical-calendar', () => ({ fetchICalEvents: icalEvents }));
vi.mock('../phone-delivery', () => ({ deliverToday: vi.fn(async () => {}), deliverNews: vi.fn(async () => {}) }));

const ZONE = 'America/Chicago';
const DATE = '2026-12-24';
const at = '2026-01-01T00:00:00.000Z';
const MINUTE = 60_000;
/** Who was told, one list for each time. */
const told = () => vi.mocked(deliverToday).mock.calls.map(([phones]) => phones.map((phone) => phone.name));

/**
 * Lets `ms` go by, and waits for whatever that set off. In small steps: reading
 * the files takes real time, and a part that takes three seconds of this clock
 * is given up on.
 */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 2_000) {
    await vi.advanceTimersByTimeAsync(Math.min(left, 2_000));
    await __lookedForTests();
  }
}
const settle = () => pass(3_000);

async function addPhone(name: string, { widgets = true, kid = false } = {}): Promise<PhoneEntry> {
  const mark = (await currentSignInMark())!;
  const { phone } = await createPhone({ name, platform: 'android', mark, door: 'remote' });
  phone.view = kid ? { kind: 'kid', memberId: 'mia', everybody: false } : { kind: 'grownUp' };
  return (await changePhone(phone.id, mark, { push: { token: `${name}-token-`.padEnd(30, 'x'), environment: 'android', ...(widgets ? { widgets: true } : {}) } }))!;
}

const chore = (id: string) => ({ id, name: id, emoji: '🧹', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['mia'], rotation: 'fixed', createdAt: at });
const tick = (choreId: string) => updateCompletionsAtomic((data) => ({ ...data, completions: [...data.completions, { choreId, memberId: 'mia', date: DATE, completedAt: at }] }));
const untick = () => updateCompletionsAtomic((data) => ({ ...data, completions: [] }));
const buy = (text: string) => updateTodoData((data) => addItemIfNew(data, 'l1', { text }).data);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: new Date('2026-12-24T18:00:00Z') });
  vi.mocked(deliverToday).mockClear();
  icalEvents.mockReset();
  await fs.rm(path.join(process.cwd(), 'data'), { recursive: true, force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  calendarReads.cache.clear();
  resetCalendarSourceState();
  await seedDataFile('data/config.json', { version: 1, screens: [], settings: { timezone: ZONE, locale: 'en-US', calendar: { icalSources: [{ id: 's', name: 'Family', url: 'https://example.com/a.ics', color: '#60a5fa', enabled: true }] } } });
  __resetConfigReadCacheForTests();
  await seedDataFile('data/family.json', { members: [{ id: 'mia', name: 'Mia', color: '#60a5fa', emoji: '🦊', createdAt: at, updatedAt: at }], migrated: true });
  await seedDataFile('data/chores.json', { chores: ['bins', 'dishes'].map(chore) });
  await seedDataFile('data/todos.json', { migratedFromConfig: true, lists: [{ id: 'l1', name: 'Shopping', slug: 'shopping', repeat: 'never', createdAt: at, updatedAt: at, items: [] }] });
  await seedDataFile('data/meals.json', { savedMeals: [{ id: 'soup', name: 'Soup', ingredients: [] }], plan: [], groceryChecked: {}, settings: { groceryExtrasListId: 'l1' } });
  await setPassword('a-long-password-for-tests');
});
afterEach(async () => {
  await __lookedForTests();
  __stopPhoneWidgetsForTests();
  vi.useRealTimers();
});

async function begin() {
  startPhoneWidgets();
  await settle();
  expect(told()).toEqual([]);
}

describe('a change on the widgets', () => {
  it('is told within seconds, and three taps are one message', async () => {
    await addPhone('Dana');
    await addPhone('No widgets', { widgets: false });
    await begin();
    await tick('bins');
    await tick('dishes');
    await buy('Milk');
    expect(told()).toEqual([]);
    await settle();
    expect(told()).toEqual([['Dana']]);
    await pass(10 * MINUTE);
    expect(told()).toHaveLength(1);
  });

  it('is not told when nothing on them is different', async () => {
    await addPhone('Dana');
    await begin();
    const plan = (date: string) => updateMealData((data) => ({ ...data, plan: [{ date, slot: 'dinner', mealId: 'soup' }] }));
    await plan('2027-01-08');
    await plan('2026-12-31');
    await tick('bins');
    await untick();
    await settle();
    expect(told()).toEqual([]);
    await plan(DATE);
    await settle();
    expect(told()).toEqual([['Dana']]);
  });

  it('reaches a child\'s phone only for chores', async () => {
    await addPhone('Dana');
    await addPhone('Mia', { kid: true });
    await begin();
    await buy('Milk');
    await settle();
    await pass(MINUTE);
    await tick('bins');
    await settle();
    expect(told()).toEqual([['Dana'], ['Dana', 'Mia']]);
  });

  it('starts from what is there when the first phone comes', async () => {
    await begin();
    await tick('bins');
    await settle();
    await addPhone('Dana');
    // As the route does that saves a phone's address.
    (await import('../today-changes')).todayMayHaveChanged();
    await settle();
    expect(told()).toEqual([]);
    await tick('dishes');
    await settle();
    expect(told()).toEqual([['Dana']]);
  });
});

describe('many changes', () => {
  it('come at most once a minute, the last one included', async () => {
    await addPhone('Dana');
    await begin();
    await buy('Milk');
    await settle();
    await buy('Eggs');
    await pass(50_000);
    expect(told()).toHaveLength(1);
    await pass(10_000);
    expect(told()).toHaveLength(2);
  });

  it('leave room for notifications on the busiest day', async () => {
    await addPhone('Dana');
    await begin();
    // Something new each time that the hub looks, all day long.
    const end = Date.now() + 24 * 60 * MINUTE;
    for (let item = 1; Date.now() < end; item += 1) {
      await updateTodoData((data) => addItemIfNew({ ...data, lists: data.lists.map((list) => ({ ...list, items: [] })) }, 'l1', { text: `Item ${item}` }).data);
      await vi.advanceTimersToNextTimerAsync();
      await __lookedForTests();
    }
    expect(told().length).toBeGreaterThan(60);
    expect(told().length).toBeLessThanOrEqual(92);
  }, 30_000);
});

describe('the calendars', () => {
  const event = (id: string, start: string, end: string) => ({ id, title: id, start, end, allDay: false, calendarColor: '#60a5fa', sourceId: 's' });
  const soccer = event('soccer', '2026-12-24T19:00:00Z', '2026-12-24T20:00:00Z');
  const dentist = event('dentist', '2026-12-24T22:00:00Z', '2026-12-24T23:00:00Z');
  const answers = (...events: unknown[]) => icalEvents.mockImplementation(async () => ({ events, results: [{ id: 's', name: 'Family', ok: true }] }));
  /** As a wall that shows the whole month does. */
  const wallReads = async (timeMax = '2027-01-10T06:00:00Z') => fetchCalendars(await prepareCalendarRead({ timeMax }));

  it('are told about when a wall sees something new, and the phones then read the same', async () => {
    await addPhone('Dana');
    answers(soccer);
    await begin();
    await wallReads();
    await settle();
    expect(told()).toEqual([]);
    answers(soccer, dentist);
    await wallReads();
    await settle();
    expect(told()).toEqual([['Dana']]);
    const { phoneToday } = await import('../phone-today');
    expect((await phoneToday(new Date())).events.map(({ id }) => id)).toEqual(['soccer', 'dentist']);
    await pass(5 * MINUTE);
    expect(told()).toHaveLength(1);
  });

  it('are told about when one of the next days changes', async () => {
    await addPhone('Dana');
    answers(soccer);
    await begin();
    await wallReads();
    await settle();
    answers(soccer, event('party', '2026-12-28T19:00:00Z', '2026-12-28T20:00:00Z'));
    await wallReads();
    await settle();
    expect(told()).toEqual([['Dana']]);
  });

  it('are not told about when an event is over, or a day too far off changes, or nobody answers', async () => {
    await addPhone('Dana');
    answers(soccer);
    await begin();
    await wallReads();
    await settle();
    await pass(3 * 60 * MINUTE);
    answers(soccer, event('party', '2026-12-31T19:00:00Z', '2026-12-31T20:00:00Z'));
    await wallReads();
    await settle();
    // A wall that shows only next week.
    answers();
    await fetchCalendars(await prepareCalendarRead({ timeMin: '2026-12-27T06:00:00Z', timeMax: '2027-01-03T06:00:00Z' }));
    await settle();
    expect(told()).toEqual([]);
  });
});
