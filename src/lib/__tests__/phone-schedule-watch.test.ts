/**
 * The clock behind the daily summary and the event reminders. Real files and
 * the real way of reading the day; only the clock, the calendar's feed and
 * the sending are ours.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { seedDataFile, silenceConsole } from '@/test-utils';
import { clearAuthCache, currentSignInMark, setPassword } from '../auth';
import { calendarReads, fetchCalendars, prepareCalendarRead } from '../calendar-read';
import { resetCalendarSourceState } from '../calendar-source-status';
import { __resetConfigReadCacheForTests } from '../config-cache';
import { canDeliver, deliverToOne } from '../phone-delivery';
import { changePhone, changePhoneView, createPhone } from '../phone-keys';
import { __resetPhoneKeysForTests, type PhoneEntry } from '../phone-keys-file';
import { __lookForTests, __stopPhoneScheduleForTests, startPhoneSchedule } from '../phone-schedule-watch';
import { parseDateInTZ } from '../timezone';

silenceConsole();
const icalEvents = vi.hoisted(() => vi.fn());
vi.mock('@/lib/ical-calendar', () => ({ fetchICalEvents: icalEvents }));
vi.mock('../phone-delivery', () => ({ canDeliver: vi.fn(async () => true), deliverToOne: vi.fn(async () => true), deliverToday: vi.fn(async () => {}), deliverNews: vi.fn(async () => {}) }));

const ZONE = 'America/Chicago';
const at = '2026-01-01T00:00:00.000Z';
const wall = (text: string) => parseDateInTZ(text, ZONE).getTime();
/** Looks at this time on the household's clock. */
async function lookAt(text: string) {
  vi.setSystemTime(wall(text));
  await __lookForTests(Date.now());
}
/** What was sent, as `phone: title`. */
const sent = () => vi.mocked(deliverToOne).mock.calls.map(([phone, words]) => `${phone.name}: ${words.title}`);
const practice = (start = '2026-12-31T16:15:00', title = 'Soccer practice') => ({
  id: `${title}-${start}`, title, start: new Date(wall(start)).toISOString(), end: new Date(wall(start) + 3_600_000).toISOString(), allDay: false, sourceId: 's', sourceName: 'School', location: 'Field 3',
});
const answers = (...events: unknown[]) => icalEvents.mockImplementation(async () => ({ events, results: [{ id: 's', name: 'School', ok: true }] }));

async function addPhone(name: string, change: Partial<Pick<PhoneEntry, 'summary' | 'reminders' | 'quiet'>>): Promise<PhoneEntry> {
  const mark = (await currentSignInMark())!;
  const { phone } = await createPhone({ name, platform: 'android', mark, door: 'remote' });
  return (await changePhone(phone.id, mark, { push: { token: `${name}-token-`.padEnd(30, 'x'), environment: 'android' }, ...change }))!;
}
const morning = { summary: { at: '07:00', about: 'today' as const } };
const before45 = { reminders: { minutes: 45, calendarIds: ['s'] } };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: wall('2026-12-31T06:00:00') });
  vi.mocked(deliverToOne).mockReset().mockResolvedValue(true);
  vi.mocked(canDeliver).mockReset().mockResolvedValue(true);
  icalEvents.mockReset();
  answers(practice());
  await fs.rm(path.join(process.cwd(), 'data'), { recursive: true, force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  calendarReads.cache.clear();
  resetCalendarSourceState();
  await seedDataFile('data/config.json', { version: 1, screens: [], settings: { timezone: ZONE, locale: 'en-US', timeFormat: '12h', calendar: { icalSources: [{ id: 's', name: 'School', url: 'https://example.com/a.ics', color: '#60a5fa', enabled: true }] } } });
  __resetConfigReadCacheForTests();
  await seedDataFile('data/family.json', { members: [{ id: 'mia', name: 'Mia', color: '#60a5fa', emoji: '🦊', createdAt: at, updatedAt: at }], migrated: true });
  await seedDataFile('data/todos.json', { migratedFromConfig: true, lists: [] });
  await setPassword('a-long-password-for-tests');
});
afterEach(() => {
  __stopPhoneScheduleForTests();
  vi.useRealTimers();
});

describe('the daily summary', () => {
  it('is sent once at its time, with the day in it', async () => {
    await addPhone('Dana', morning);
    // A hub sends up to four minutes early, by an id of its own.
    await lookAt('2026-12-31T06:55:00');
    expect(sent()).toEqual([]);
    await lookAt('2026-12-31T07:00:00');
    await lookAt('2026-12-31T07:01:00');
    expect(sent()).toEqual(['Dana: Today: 1 event']);
    const [, words, how] = vi.mocked(deliverToOne).mock.calls[0];
    expect(words).toMatchObject({ kind: 'summary', body: '4:15 PM Soccer practice', tab: 'today' });
    expect(how).toEqual({ urgent: false, ttlSeconds: 4 * 60 * 60 });
  });

  it('is not sent again by a hub that restarted a minute later', async () => {
    await addPhone('Dana', morning);
    await lookAt('2026-12-31T07:00:00');
    __stopPhoneScheduleForTests();
    await lookAt('2026-12-31T07:01:00');
    expect(sent()).toHaveLength(1);
  });

  it('is sent by a hub that was off at its time and came back a minute after', async () => {
    await addPhone('Dana', morning);
    await lookAt('2026-12-31T07:01:00');
    expect(sent()).toHaveLength(1);
  });

  it('comes once when it could not be sent at seven and could at twenty past', async () => {
    await addPhone('Dana', morning);
    vi.mocked(deliverToOne).mockResolvedValue(false);
    await lookAt('2026-12-31T07:00:00');
    await lookAt('2026-12-31T07:10:00');
    vi.mocked(deliverToOne).mockClear().mockResolvedValue(true);
    await lookAt('2026-12-31T07:20:00');
    await lookAt('2026-12-31T07:21:00');
    expect(sent()).toEqual(['Dana: Today: 1 event']);
  });

  it('does not come at all when it could only be sent at ten', async () => {
    await addPhone('Dana', morning);
    vi.mocked(deliverToOne).mockResolvedValue(false);
    await lookAt('2026-12-31T07:00:00');
    vi.mocked(deliverToOne).mockClear().mockResolvedValue(true);
    await lookAt('2026-12-31T10:00:00');
    expect(sent()).toEqual([]);
  });

  it('is tried again only for the phone that missed it', async () => {
    await addPhone('Dana', morning);
    await addPhone('Alex', morning);
    vi.mocked(deliverToOne).mockImplementation(async (phone) => phone.name === 'Dana');
    await lookAt('2026-12-31T07:00:00');
    vi.mocked(deliverToOne).mockClear().mockResolvedValue(true);
    await lookAt('2026-12-31T07:01:00');
    expect(sent()).toEqual(['Alex: Today: 1 event']);
  });

  it('is not sent for a day with nothing at all, and says so when the calendar cannot be read', async () => {
    await addPhone('Dana', morning);
    answers();
    await lookAt('2026-12-31T07:00:00');
    expect(sent()).toEqual([]);

    await addPhone('Alex', { summary: { at: '08:00', about: 'today' } });
    calendarReads.cache.clear();
    icalEvents.mockImplementation(async () => ({ events: [], results: [{ id: 's', name: 'School', ok: false, error: 'down' }] }));
    await lookAt('2026-12-31T08:00:00');
    expect(sent()).toEqual(['Alex: Today']);
    expect(vi.mocked(deliverToOne).mock.calls[0][1].body).toBe('Could not read the calendar');
  });

  it('in the evening is about tomorrow and opens Today there', async () => {
    await addPhone('Dana', { summary: { at: '19:30', about: 'tomorrow' } });
    answers(practice('2027-01-01T09:00:00', 'Swim meet'));
    await lookAt('2026-12-31T19:30:00');
    expect(sent()).toEqual(['Dana: Tomorrow: 1 event']);
    expect(vi.mocked(deliverToOne).mock.calls[0][1]).toMatchObject({ body: '9:00 AM Swim meet', tab: 'tomorrow' });
  });
});

describe('an event reminder', () => {
  it('is sent once, the minutes before, and is not worth delivering after the start', async () => {
    await addPhone('Dana', before45);
    await lookAt('2026-12-31T15:29:00');
    expect(sent()).toEqual([]);
    await lookAt('2026-12-31T15:30:00');
    await lookAt('2026-12-31T15:31:00');
    expect(sent()).toEqual(['Dana: Soccer practice in 45 minutes']);
    const [, words, how] = vi.mocked(deliverToOne).mock.calls[0];
    expect(words).toMatchObject({ kind: 'event', body: '4:15 PM · Field 3', tab: 'calendar', startsAt: wall('2026-12-31T16:15:00') });
    expect(how).toEqual({ urgent: true, ttlSeconds: 45 * 60 });
  });

  it('arrives exactly once from a hub restarted a minute before, and a minute after', async () => {
    await addPhone('Dana', before45);
    await lookAt('2026-12-31T15:29:00');
    __stopPhoneScheduleForTests();
    await lookAt('2026-12-31T15:30:00');
    __stopPhoneScheduleForTests();
    await lookAt('2026-12-31T15:31:00');
    expect(sent()).toEqual(['Dana: Soccer practice in 45 minutes']);
  });

  it('is told again for an event moved to a later time', async () => {
    await addPhone('Dana', before45);
    await lookAt('2026-12-31T15:30:00');
    calendarReads.cache.clear();
    answers(practice('2026-12-31T17:30:00'));
    // With no wall awake, the hub reads for itself an hour after the last time.
    await lookAt('2026-12-31T16:31:00');
    await lookAt('2026-12-31T16:45:00');
    expect(sent()).toEqual(['Dana: Soccer practice in 45 minutes', 'Dana: Soccer practice in 45 minutes']);
    expect(vi.mocked(deliverToOne).mock.calls[1][1].startsAt).toBe(wall('2026-12-31T17:30:00'));
  });

  it('is not sent for an event called off since the calendars were last read', async () => {
    await addPhone('Dana', before45);
    await lookAt('2026-12-31T15:00:00');
    calendarReads.cache.clear();
    answers();
    await lookAt('2026-12-31T15:30:00');
    expect(sent()).toEqual([]);
  });

  it('goes to a phone by its own minutes and calendars', async () => {
    await addPhone('Dana', before45);
    await addPhone('Alex', { reminders: { minutes: 15, calendarIds: ['s'] } });
    await addPhone('Sam', { reminders: { minutes: 45, calendarIds: [] } });
    await lookAt('2026-12-31T15:30:00');
    await lookAt('2026-12-31T16:00:00');
    expect(sent()).toEqual(['Dana: Soccer practice in 45 minutes', 'Alex: Soccer practice in 15 minutes']);
  });

  it('comes the evening before when it would fall in quiet time', async () => {
    await addPhone('Dana', { ...before45, quiet: { from: '21:00', to: '07:00' } });
    answers(practice('2027-01-01T06:30:00', 'Swim meet'));
    await lookAt('2026-12-31T20:55:00');
    await lookAt('2027-01-01T05:45:00');
    expect(sent()).toEqual(['Dana: Tomorrow at 6:30 AM: Swim meet']);
    expect(vi.mocked(deliverToOne).mock.calls[0][2]).toEqual({ urgent: true, ttlSeconds: 9 * 60 * 60 + 35 * 60 });
  });

  it('is never worth delivering for longer than the service takes a message', async () => {
    await addPhone('Dana', { ...before45, quiet: { from: '09:00', to: '08:00' } });
    answers(practice('2027-01-01T07:30:00', 'Swim meet'));
    await lookAt('2026-12-31T08:55:00');
    expect(sent()).toEqual(['Dana: Tomorrow at 7:30 AM: Swim meet']);
    expect(vi.mocked(deliverToOne).mock.calls[0][2]).toEqual({ urgent: true, ttlSeconds: 12 * 60 * 60 });
  });

  it('never arrives on a phone handed to a child after it was turned on', async () => {
    const phone = await addPhone('Dana', { ...before45, ...morning });
    await changePhoneView(phone.id, await currentSignInMark(), { kind: 'kid', memberId: 'mia', everybody: false });
    await lookAt('2026-12-31T07:00:00');
    await lookAt('2026-12-31T15:30:00');
    expect(sent()).toEqual([]);
  });

  it('stops at thirty in a day for one phone', async () => {
    await addPhone('Dana', before45);
    answers(...Array.from({ length: 35 }, (_, index) => practice('2026-12-31T16:15:00', `Thing ${index}`)));
    await lookAt('2026-12-31T15:30:00');
    expect(sent()).toHaveLength(30);
  });
});

describe('reading the calendars', () => {
  it('is not done while no phone asked, or while nothing can be sent', async () => {
    await lookAt('2026-12-31T07:00:00');
    await addPhone('Dana', { ...before45, ...morning });
    vi.mocked(canDeliver).mockResolvedValue(false);
    await lookAt('2026-12-31T07:00:00');
    await lookAt('2026-12-31T15:30:00');
    expect(icalEvents).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it('for reminders is once an hour while nothing is due, and once more just before something is', async () => {
    await addPhone('Dana', before45);
    for (let minute = 0; minute < 60; minute += 1) await lookAt(`2026-12-31T13:${String(minute).padStart(2, '0')}:00`);
    expect(icalEvents).toHaveBeenCalledTimes(1);
    await lookAt('2026-12-31T14:01:00');
    expect(icalEvents).toHaveBeenCalledTimes(2);
    await lookAt('2026-12-31T15:30:00');
    expect(icalEvents).toHaveBeenCalledTimes(3);
    expect(sent()).toHaveLength(1);
  });

  it('uses what a wall just read, and asks nothing more', async () => {
    await addPhone('Dana', before45);
    answers();
    startPhoneSchedule();
    await lookAt('2026-12-31T15:00:00');
    // A wall reads ten minutes later, and the practice is new.
    vi.setSystemTime(wall('2026-12-31T15:26:00'));
    answers(practice());
    await fetchCalendars(await prepareCalendarRead());
    await new Promise((resolve) => setImmediate(resolve));
    const asked = icalEvents.mock.calls.length;
    await lookAt('2026-12-31T15:30:00');
    expect(sent()).toEqual(['Dana: Soccer practice in 45 minutes']);
    expect(icalEvents).toHaveBeenCalledTimes(asked);
  });
});
