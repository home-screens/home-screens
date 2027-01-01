/** The words of a daily summary and of a reminder, in the household's language. */
import { describe, expect, it } from 'vitest';
import { LOCALES } from '@/i18n/manifest';
import { serverTranslate } from '@/i18n/server-translate';
import type { OverviewEvent } from '../day-overview-rules';
import { NEWS_TAB } from '../phone-news';
import { SCHEDULE_TABS, reminderWords, summaryWords } from '../phone-schedule-words';
import { parseDateInTZ } from '../timezone';

const ZONE = 'America/Chicago';
const times = { timeFormat: '12h', locale: 'en-US', timezone: ZONE } as const;
const wall = (text: string) => parseDateInTZ(text, ZONE).getTime();
const event = (time: string, title: string, more: Partial<OverviewEvent> = {}): OverviewEvent => ({
  id: title, title, start: wall(`2027-01-07T${time}:00`), end: wall(`2027-01-07T${time}:00`) + 3_600_000, allDay: false, color: null, place: null, person: null, kind: null, age: null, ...more,
});
const day = (more: object = {}) => ({
  day: 'today' as const,
  calendar: { events: [] as OverviewEvent[], out: [] as { name: string | null; lastReadAt: number | null }[], unread: false },
  dinner: null, chores: null, due: { items: [], more: 0 }, ...more,
});
const person = (name: string, left: number) => ({ id: name, name, emoji: '', color: '', done: 0, owed: left });
const todo = (text: string) => ({ id: text, listId: 'l', listName: 'To do', text, dueDate: '2027-01-07', late: false });

describe('a daily summary', async () => {
  const t = await serverTranslate('en-US', 'core');

  it('leads with the events, then the birthday, dinner, chores left and what is due', () => {
    const words = summaryWords(t, times, day({
      calendar: {
        events: [
          event('08:10', 'Dentist', { person: 'Mia' }), event('16:15', 'Soccer practice', { person: 'Noah' }), event('18:30', 'School concert'),
          event('00:00', 'Liam', { kind: 'birthday', allDay: true, age: 8 }),
        ],
        out: [], unread: false,
      },
      dinner: { meal: { name: 'Tacos', emoji: '🌮', startCookingAt: null } },
      chores: [person('Noah', 2), person('Mia', 3), { ...person('Ruby', 1), done: 1 }],
      due: { items: [todo('Library books'), todo('Permission slip')], more: 0 },
    }));
    expect(words).toEqual({
      title: 'Today: 3 events',
      body: '8:10 AM Dentist, Mia\n4:15 PM Soccer practice, Noah\n6:30 PM School concert\n🎂 Liam (8)\nDinner: Tacos\nChores: Noah 2, Mia 3\nDue: Library books, Permission slip',
      tab: 'today',
    });
  });

  it('lists six events and counts the rest', () => {
    const events = ['08', '09', '10', '11', '12', '13', '14', '15'].map((hour) => event(`${hour}:00`, `Thing ${hour}`));
    const words = summaryWords(t, times, day({ calendar: { events, out: [], unread: false } }))!;
    expect(words.title).toBe('Today: 8 events');
    expect(words.body.split('\n')).toHaveLength(7);
    expect(words.body.split('\n').at(-1)).toBe('and 2 more');
  });

  it('says one event as one, and a day-long one without a time', () => {
    expect(summaryWords(t, times, day({ calendar: { events: [event('00:00', 'Book fair', { allDay: true })], out: [], unread: false } }))).toMatchObject({ title: 'Today: 1 event', body: 'All day: Book fair' });
  });

  it('about tomorrow says so and opens Today on Tomorrow', () => {
    expect(summaryWords(t, times, day({ day: 'tomorrow', calendar: { events: [event('09:00', 'Swim meet')], out: [], unread: false } }))).toMatchObject({ title: 'Tomorrow: 1 event', tab: 'tomorrow' });
  });

  it('is sent for a day with no events when there is dinner, a chore or something due', () => {
    expect(summaryWords(t, times, day({ dinner: { meal: { name: 'Pancakes', emoji: null, startCookingAt: null } }, chores: [person('Mia', 1)] })))
      .toMatchObject({ title: 'Nothing on the calendar today', body: 'Dinner: Pancakes\nChores: Mia 1' });
    expect(summaryWords(t, times, day({ due: { items: ['a', 'b', 'c'].map(todo), more: 2 } }))).toMatchObject({ body: 'Due: a, b, c and 2 more' });
  });

  it('is not sent for a day with nothing at all', () => {
    expect(summaryWords(t, times, day())).toBeNull();
    expect(summaryWords(t, times, day({ calendar: null, dinner: { meal: null }, chores: [{ ...person('Mia', 1), done: 1 }] }))).toBeNull();
  });

  it('names a calendar that did not answer, and never calls that day empty', () => {
    const out = [{ name: 'Lincoln Elementary', lastReadAt: null }];
    expect(summaryWords(t, times, day({ calendar: { events: [event('16:15', 'Soccer practice')], out, unread: false } })))
      .toMatchObject({ title: 'Today: 1 event, maybe more', body: '4:15 PM Soccer practice\nCould not read: Lincoln Elementary' });
    expect(summaryWords(t, times, day({ calendar: { events: [], out, unread: true } }))).toMatchObject({ title: 'Today', body: 'Could not read the calendar' });
    expect(summaryWords(t, times, day({ calendar: { events: [], out: [], unread: true } }))).toMatchObject({ title: 'Today', body: 'Could not read the calendar' });
  });
});

describe('a reminder', async () => {
  const t = await serverTranslate('en-US', 'core');
  const start = wall('2027-01-07T16:15:00');
  const practice = { title: 'Soccer practice', place: 'Riverside Park, Field 3', start, shifted: false };

  it('says how long until it starts, with the time and the place under it', () => {
    expect(reminderWords(t, times, practice, start - 45 * 60_000)).toEqual({ title: 'Soccer practice in 45 minutes', body: '4:15 PM · Riverside Park, Field 3', tab: 'calendar' });
    expect(reminderWords(t, times, { ...practice, place: null }, start - 120 * 60_000)).toMatchObject({ title: 'Soccer practice in 2 hours', body: '4:15 PM' });
    expect(reminderWords(t, times, practice, start - 60 * 60_000).title).toBe('Soccer practice in 1 hour');
  });

  it('sent a few minutes late says the minutes that are left', () => {
    expect(reminderWords(t, times, practice, start - 42 * 60_000).title).toBe('Soccer practice in 42 minutes');
  });

  it('sent ahead of quiet time names the day and the time, and says why it comes now', () => {
    const meet = { title: 'Swim meet', place: 'City Pool', start: wall('2027-01-08T06:30:00'), shifted: true };
    expect(reminderWords(t, times, meet, wall('2027-01-07T20:55:00'))).toEqual({ title: 'Tomorrow at 6:30 AM: Swim meet', body: 'City Pool · You hear it now because of your quiet time.', tab: 'calendar' });
    expect(reminderWords(t, times, { ...meet, start: wall('2027-01-07T15:00:00') }, wall('2027-01-07T08:55:00')).title).toBe('Today at 3:00 PM: Swim meet');
  });
});

describe('in every language', () => {
  it.each(Object.keys(LOCALES))('%s has every word, with the numbers in it', async (locale) => {
    const t = await serverTranslate(locale, 'core');
    const localTimes = { ...times, locale };
    const out = [{ name: 'School', lastReadAt: null }];
    for (const count of [1, 2, 5, 22]) {
      const events = Array.from({ length: count }, (_, index) => event('09:00', `Thing ${index}`));
      for (const which of ['today', 'tomorrow'] as const) {
        for (const calendar of [{ events, out: [], unread: false }, { events, out, unread: false }]) {
          const words = summaryWords(t, localTimes, day({ day: which, calendar, dinner: { meal: { name: 'Soup', emoji: null, startCookingAt: null } }, chores: [person('Mia', 1)], due: { items: [todo('a')], more: count + 2 } }))!;
          expect(`${words.title}\n${words.body}`).not.toMatch(/phoneNews\.|\{|\}/);
          expect(words.title).toContain(String(count));
        }
      }
      const start = wall('2027-01-07T16:15:00');
      for (const minutes of [count, count * 60]) {
        const words = reminderWords(t, localTimes, { title: 'Practice', place: null, start, shifted: false }, start - minutes * 60_000);
        expect(words.title).not.toMatch(/phoneNews\.|\{|\}/);
        expect(words.title).toContain(String(count));
      }
    }
    for (const empty of [day(), day({ day: 'tomorrow' })]) {
      const words = summaryWords(t, localTimes, { ...empty, dinner: { meal: { name: 'Soup', emoji: null, startCookingAt: null } } })!;
      expect(words.title).not.toMatch(/phoneNews\.|\{|\}/);
    }
    for (const now of ['2027-01-07T08:55:00', '2027-01-06T20:55:00']) {
      const words = reminderWords(t, localTimes, { title: 'Practice', place: null, start: wall('2027-01-07T15:00:00'), shifted: true }, wall(now));
      expect(`${words.title}\n${words.body}`).not.toMatch(/phoneNews\.|\{|\}/);
    }
  });

  it('a tap opens a tab both apps take', () => {
    for (const tab of Object.values(SCHEDULE_TABS)) expect(tab).toMatch(NEWS_TAB);
  });
});
