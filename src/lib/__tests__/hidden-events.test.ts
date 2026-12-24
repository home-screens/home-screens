import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '@/types/config';
import { HIDDEN_EVENTS_LIMITS, type HiddenEvent } from '@/types/hidden-events';
import {
  addHiddenEvent, applyHiddenEvents, canHideEveryTime, followReaddedLinks, hiddenEventFrom, hiddenEventsList, hiddenOnShownCalendars,
  removeHiddenEvent, sweepHiddenEvents, validateHiddenEventsData, wallMayShowAgain,
} from '../hidden-events';

const TZ = 'America/Chicago';
const ev = (more: Partial<CalendarEvent>): CalendarEvent => ({
  id: 'school:pta@x:2026-12-20T00:00:00.000Z', title: 'PTA board meeting', start: '2026-12-20T00:00:00.000Z', end: '2026-12-20T01:00:00.000Z',
  allDay: false, calendarColor: '#4073ff', sourceId: 'school', sourceName: 'School', ...more,
} as CalendarEvent);
const entry = (more: Partial<HiddenEvent>): HiddenEvent => ({
  id: 'h1', scope: 'event', key: 'k', title: 'T', start: '2026-12-19', allDay: true, lastDay: '2026-12-19', sourceId: 's', hiddenAt: '2026-12-19T12:00:00.000Z', ...more,
});

/** The key an Every time hide of this event is stored under, or null when it cannot be one. */
const eventSeriesKey = (event: CalendarEvent) =>
  hiddenEventFrom({ scope: 'series', event }, 'h', new Date('2026-12-19T12:00:00Z'), 'America/Chicago')?.key ?? null;

describe('the key of a whole series', () => {
  it('names a calendar link series by the id without its day', () => {
    expect(eventSeriesKey(ev({ repeats: true }))).toBe('school:pta@x');
    expect(eventSeriesKey(ev({ repeats: true, id: 'school:uid:with:colons:2026-12-19', allDay: true }))).toBe('school:uid:with:colons');
  });

  it('names a Google series by its calendar and series id', () => {
    expect(eventSeriesKey(ev({ id: 'abc_20261219', sourceId: 'me@example.com', seriesId: 'abc', repeats: true }))).toBe('me@example.com\nabc');
  });

  it('has none for an event that happens once', () => {
    expect(eventSeriesKey(ev({}))).toBeNull();
    expect(canHideEveryTime(ev({}))).toBe(false);
    expect(canHideEveryTime(ev({ repeats: true }))).toBe(true);
  });
});

describe('applyHiddenEvents', () => {
  const monday = ev({ repeats: true });
  const nextWeek = ev({ repeats: true, id: 'school:pta@x:2026-12-27T00:00:00.000Z' });
  const other = ev({ id: 'school:band:2026-12-21T01:00:00.000Z', title: 'Band boosters' });

  it('hands back the same list when nothing is hidden or nothing matches', () => {
    const events = [monday, other];
    expect(applyHiddenEvents(events, [])).toBe(events);
    expect(applyHiddenEvents(events, [entry({ key: 'something else' })])).toBe(events);
  });

  it('leaves out one day and keeps the rest of the series', () => {
    expect(applyHiddenEvents([monday, nextWeek, other], [entry({ key: monday.id })])).toEqual([nextWeek, other]);
  });

  it('leaves out every day of a hidden series', () => {
    expect(applyHiddenEvents([monday, nextWeek, other], [entry({ scope: 'series', key: 'school:pta@x' })])).toEqual([other]);
  });

  it('never matches a series key against an event that only happens once', () => {
    const once = ev({ id: 'school:pta@x' });
    expect(applyHiddenEvents([once], [entry({ scope: 'series', key: 'school:pta@x' })])).toEqual([once]);
  });
});

describe('hiddenEventFrom', () => {
  const now = new Date('2026-12-19T18:00:00.000Z');

  it('keeps what the list needs to say, and the household day the event is on', () => {
    // 6 pm Saturday in Chicago is already Sunday in UTC.
    const made = hiddenEventFrom({ scope: 'event', event: ev({}) }, 'h1', now, TZ);
    expect(made).toEqual({
      id: 'h1', scope: 'event', key: 'school:pta@x:2026-12-20T00:00:00.000Z', title: 'PTA board meeting',
      start: '2026-12-20T00:00:00.000Z', allDay: false, lastDay: '2026-12-19', sourceId: 'school', sourceName: 'School',
      color: '#4073ff', hiddenAt: now.toISOString(),
    });
  });

  it('keys every time by the series, and refuses it for an event that happens once', () => {
    expect(hiddenEventFrom({ scope: 'series', event: ev({ repeats: true }) }, 'h', now, TZ)?.key).toBe('school:pta@x');
    expect(hiddenEventFrom({ scope: 'series', event: ev({}) }, 'h', now, TZ)).toBeNull();
  });

  it('ends an all-day event on the day before its end, and a timed one that ends at midnight on the day it started', () => {
    expect(hiddenEventFrom({ scope: 'event', event: ev({ allDay: true, start: '2026-12-21', end: '2026-12-24' }) }, 'h', now, TZ)?.lastDay).toBe('2026-12-23');
    expect(hiddenEventFrom({ scope: 'event', event: ev({ allDay: true, start: '2026-12-21', end: undefined }) }, 'h', now, TZ)?.lastDay).toBe('2026-12-21');
    expect(hiddenEventFrom({ scope: 'event', event: ev({ start: '2026-12-22T02:00:00.000Z', end: '2026-12-22T06:00:00.000Z' }) }, 'h', now, TZ)?.lastDay).toBe('2026-12-21');
  });

  it('tidies and caps the words, and drops a colour that is not one', () => {
    const made = hiddenEventFrom({ scope: 'event', event: { ...ev({}), title: `  Long\n ${'a'.repeat(500)}`, calendarColor: 'red' } }, 'h', now, TZ)!;
    expect(made.title.startsWith('Long a')).toBe(true);
    expect(Array.from(made.title).length).toBe(HIDDEN_EVENTS_LIMITS.maxTitleLength);
    expect(made.color).toBeUndefined();
  });

  it('refuses what does not name an event', () => {
    for (const bad of [{}, { scope: 'event' }, { scope: 'all', event: ev({}) }, { scope: 'event', event: { ...ev({}), id: '' } },
      { scope: 'event', event: { ...ev({}), start: 'soon' } }, { scope: 'event', event: [] }]) {
      expect(hiddenEventFrom(bad, 'h', now, TZ)).toBeNull();
    }
  });
});

describe('the day a hidden event ends on', () => {
  const lastDay = (event: Partial<CalendarEvent>) => hiddenEventFrom({ scope: 'event', event: ev(event) }, 'h', new Date('2026-12-19T12:00:00Z'), 'America/Chicago')?.lastDay;

  it('reads a time with no zone as the household clock, whatever clock the hub runs on', () => {
    expect(lastDay({ start: '2026-12-19T23:30:00', end: '2026-12-19T23:45:00' })).toBe('2026-12-19');
    expect(lastDay({ start: '2026-12-19T00:15:00', end: '2026-12-19T01:00:00' })).toBe('2026-12-19');
  });

  it('puts an instant on the household day, and an end at midnight on the day before', () => {
    // 05:30Z is 11:30 PM the evening before in Chicago.
    expect(lastDay({ start: '2026-12-20T05:30:00.000Z', end: '2026-12-20T05:45:00.000Z' })).toBe('2026-12-19');
    expect(lastDay({ start: '2026-12-19T20:00:00', end: '2026-12-20T00:00:00' })).toBe('2026-12-19');
    expect(lastDay({ start: '2026-12-19T20:00:00', end: '2026-12-20T01:00:00' })).toBe('2026-12-20');
  });
});

describe('the list', () => {
  it('drops a hidden day six weeks after it, keeps one just past, and keeps every time for good', () => {
    const data = { hidden: [
      entry({ id: 'old', lastDay: '2026-11-06' }),
      // A month view still shows these days, so what was hidden there stays hidden.
      entry({ id: 'six-weeks', lastDay: '2026-11-07' }),
      entry({ id: 'yesterday', lastDay: '2026-12-18' }),
      entry({ id: 'today', lastDay: '2026-12-19' }),
      entry({ id: 'series', scope: 'series', lastDay: '2020-01-01' }),
    ] };
    expect(sweepHiddenEvents(data, '2026-12-19').hidden.map((h) => h.id)).toEqual(['six-weeks', 'yesterday', 'today', 'series']);
    const fresh = { hidden: [entry({})] };
    expect(sweepHiddenEvents(fresh, '2026-12-19')).toBe(fresh);
  });

  it('hides once: the same day or series again answers what was there', () => {
    const first = addHiddenEvent({ hidden: [] }, entry({ id: 'a', key: 'x' }));
    const again = addHiddenEvent(first.data, entry({ id: 'b', key: 'x' }));
    expect(again.data).toBe(first.data);
    expect(again.entry.id).toBe('a');
    // One day and every time of the same key are two different things.
    expect(addHiddenEvent(first.data, entry({ id: 'c', key: 'x', scope: 'series' })).data.hidden).toHaveLength(2);
  });

  it('says so when the list is full', () => {
    const full = { hidden: Array.from({ length: HIDDEN_EVENTS_LIMITS.max }, (_, i) => entry({ id: `h${i}`, key: `k${i}` })) };
    expect(() => addHiddenEvent(full, entry({ id: 'more', key: 'more' }))).toThrow(expect.objectContaining({ code: 'hiddenEvents.tooMany', status: 409 }));
  });

  it('shows one again, and is the same object back when it was already showing', () => {
    const data = { hidden: [entry({ id: 'a' }), entry({ id: 'b', key: 'k2' })] };
    expect(removeHiddenEvent(data, 'a').hidden.map((h) => h.id)).toEqual(['b']);
    expect(removeHiddenEvent(data, 'nope')).toBe(data);
  });

  it('lets a wall take back only what was just hidden', () => {
    const e = entry({ hiddenAt: '2026-12-19T12:00:00.000Z' });
    expect(wallMayShowAgain(e, new Date('2026-12-19T12:04:59.000Z'))).toBe(true);
    expect(wallMayShowAgain(e, new Date('2026-12-19T12:05:01.000Z'))).toBe(false);
    expect(wallMayShowAgain(entry({ hiddenAt: 'never' }), new Date())).toBe(false);
  });

  it('reads every time first, A to Z, then single days soonest first', () => {
    const list = hiddenEventsList([
      entry({ id: '1', lastDay: '2026-12-22', title: 'Later' }), entry({ id: '2', scope: 'series', title: 'Zumba' }),
      entry({ id: '3', lastDay: '2026-12-19', title: 'Sooner' }), entry({ id: '4', scope: 'series', title: 'Band boosters' }),
    ]);
    expect(list.everyTime.map((h) => h.title)).toEqual(['Band boosters', 'Zumba']);
    expect(list.oneDay.map((h) => h.title)).toEqual(['Sooner', 'Later']);
  });

  it('checks a backup before it is restored', () => {
    expect(validateHiddenEventsData({ hidden: [entry({})] })).toBeNull();
    expect(validateHiddenEventsData({ hidden: [] })).toBeNull();
    for (const bad of [null, [], { hidden: 'x' }, { hidden: [{ ...entry({}), scope: 'all' }] }, { hidden: [{ ...entry({}), lastDay: 'someday' }] }, { hidden: [{ ...entry({}), color: 'red' }] }]) {
      expect(validateHiddenEventsData(bad)).toEqual(expect.any(String));
    }
  });
});

describe('a calendar that was removed', () => {
  const shows = (ids: string[], links: [string, string][] = [], switchedOff: string[] = []) => ({ ids: new Set(ids), configured: new Set([...ids, ...switchedOff]), links: new Map(links) });
  const onSchool = entry({ sourceId: 'school', key: 'school:pta@x', scope: 'series', link: 'print' });

  it('takes its hidden events off the list, and brings them back with it', () => {
    const google = entry({ id: 'g', sourceId: 'me@example.com' });
    expect(hiddenOnShownCalendars([onSchool, google], shows(['me@example.com']))).toEqual([google]);
    expect(hiddenOnShownCalendars([onSchool, google], shows(['school', 'me@example.com']))).toEqual([onSchool, google]);
  });

  it('keeps hiding the same events when its link is added again under a new id', () => {
    const calendars = shows(['new'], [['print', 'new']]);
    const [followed] = followReaddedLinks([onSchool], calendars);
    expect(followed).toMatchObject({ sourceId: 'new', key: 'new:pta@x' });
    expect(applyHiddenEvents([ev({ id: 'new:pta@x:2026-12-20T00:00:00.000Z', sourceId: 'new', repeats: true })], [followed])).toEqual([]);
  });

  it('leaves an entry alone while its calendar is there, or its link is another one', () => {
    const hidden = [onSchool];
    expect(followReaddedLinks(hidden, shows(['school', 'new'], [['print', 'new']]))).toBe(hidden);
    expect(followReaddedLinks(hidden, shows(['new'], [['other', 'new']]))).toBe(hidden);
  });

  it('keeps its hidden events when it is only switched off, though the same link is there twice', () => {
    const calendars = shows(['twin'], [['print', 'twin']], ['school']);
    const hidden = [onSchool];
    expect(followReaddedLinks(hidden, calendars)).toBe(hidden);
    expect(hiddenOnShownCalendars(hidden, calendars)).toEqual([]);
  });

  it('gives way when the list is full, before anything the family can see does', () => {
    const full = { hidden: Array.from({ length: HIDDEN_EVENTS_LIMITS.max }, (_, i) => entry({ id: `h${i}`, key: `k${i}`, sourceId: i < 3 ? 'gone' : 'here' })) };
    const next = addHiddenEvent(full, entry({ id: 'new', key: 'new', sourceId: 'here' }), shows(['here'])).data.hidden;
    expect(next).toHaveLength(HIDDEN_EVENTS_LIMITS.max - 2);
    expect(next.some((h) => h.sourceId === 'gone')).toBe(false);
  });
});
