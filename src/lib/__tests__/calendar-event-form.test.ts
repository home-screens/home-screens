import { describe, expect, it } from 'vitest';
import {
  afterChangeRefusal,
  changeRequestBody,
  defaultStartMinutes,
  draftToSend,
  entryForModule,
  newEventDraft,
  preselectedCalendar,
  repeatEditable,
  repeatWasChanged,
  saveScope,
  seriesStartAfterMove,
  shouldRememberCalendar,
  calendarToSend,
  timesWereChanged,
  type LoadedEvent,
} from '../calendar-event-form';
import type { EventDraft } from '../calendar-write';
import { peopleSelection } from '../calendar-people';

const TZ = 'America/Chicago';

describe('defaultStartMinutes', () => {
  // 3:10 PM on Monday November 23 in Chicago: 9:10 PM in UTC, 10:10 PM in Berlin.
  const now = new Date('2026-11-23T21:10:00Z');

  it('offers the next whole hour on the household clock, whatever zone the device keeps', () => {
    expect(defaultStartMinutes('2026-11-23', now, TZ)).toBe(16 * 60);
    expect(defaultStartMinutes('2026-11-23', now, 'Europe/Berlin')).toBe(23 * 60);
  });

  it('offers 9:00 on any other day, and knows which day is today in the household', () => {
    expect(defaultStartMinutes('2026-11-24', now, TZ)).toBe(9 * 60);
    // Already the 24th in UTC, still the 23rd at home.
    const lateEvening = new Date('2026-11-24T03:30:00Z');
    expect(defaultStartMinutes('2026-11-23', lateEvening, TZ)).toBe(22 * 60);
    expect(defaultStartMinutes('2026-11-24', lateEvening, TZ)).toBe(9 * 60);
  });

  it('answers midnight after 11 PM, for each form to hold to what it can show', () => {
    expect(defaultStartMinutes('2026-11-23', new Date('2026-11-24T05:20:00Z'), TZ)).toBe(24 * 60);
  });
});

describe('newEventDraft', () => {
  const entry = { timezone: TZ, defaultMinutes: 60 };
  // Monday November 23 2026, 3:20 PM in Chicago.
  const now = new Date('2026-11-23T21:20:00Z');

  it('starts today at the next whole hour and lasts the usual length', () => {
    expect(newEventDraft('2026-11-23', now, entry)).toEqual({
      title: '', date: '2026-11-23', allDay: false, startTime: '16:00', endTime: '17:00',
      lastDate: '2026-11-23', location: '', repeat: null,
    });
  });

  it('starts any other day at 9:00', () => {
    const draft = newEventDraft('2026-11-25', now, { timezone: TZ, defaultMinutes: 45 });
    expect([draft.startTime, draft.endTime, draft.lastDate]).toEqual(['09:00', '09:45', '2026-11-25']);
  });

  it('offers 11 PM at the latest, with an end that reads past midnight', () => {
    const lateEvening = new Date('2026-11-24T05:20:00Z'); // 11:20 PM in Chicago
    const draft = newEventDraft('2026-11-23', lateEvening, entry);
    expect([draft.startTime, draft.endTime]).toEqual(['23:00', '00:00']);
    expect(newEventDraft('2026-11-23', lateEvening, { timezone: TZ, defaultMinutes: 90 }).endTime).toBe('00:30');
  });

  it('reads today and the hour on the household clock, not the device', () => {
    // The same instant is 10:20 PM in Berlin.
    expect(newEventDraft('2026-11-23', now, { timezone: 'Europe/Berlin', defaultMinutes: 30 }).startTime).toBe('23:00');
  });
});

describe('preselectedCalendar', () => {
  const entry = { calendars: [{ id: 'family' }, { id: 'school' }], defaultCalendarId: 'family' };

  it('offers the calendar used last time while it still takes events', () => {
    expect(preselectedCalendar(entry, 'school')).toBe('school');
  });

  it('falls back to the default when the remembered one is gone or nothing is remembered', () => {
    expect(preselectedCalendar(entry, 'removed')).toBe('family');
    expect(preselectedCalendar(entry, null)).toBe('family');
    expect(preselectedCalendar(entry, '')).toBe('family');
  });

  it('picks none when there is no default either', () => {
    expect(preselectedCalendar({ calendars: [{ id: 'school' }], defaultCalendarId: null }, 'removed')).toBe('');
    expect(preselectedCalendar({ calendars: [], defaultCalendarId: null }, null)).toBe('');
  });
});

const timed: EventDraft = { title: 'Practice', date: '2026-11-24', allDay: false, startTime: '18:00', endTime: '19:00', location: 'Gym', repeat: { frequency: 'weekly' } };
const allDay: EventDraft = { title: 'Camp', date: '2026-11-23', allDay: true };

describe('timesWereChanged', () => {
  it('is false for a new name, place or repeat', () => {
    expect(timesWereChanged({ ...timed, title: 'Soccer practice', location: 'Field 2', repeat: null }, timed)).toBe(false);
  });

  it('is true for a new day, start, end, or all day', () => {
    expect(timesWereChanged({ ...timed, date: '2026-11-25' }, timed)).toBe(true);
    expect(timesWereChanged({ ...timed, startTime: '18:30' }, timed)).toBe(true);
    expect(timesWereChanged({ ...timed, endTime: '19:30' }, timed)).toBe(true);
    expect(timesWereChanged({ ...timed, allDay: true }, timed)).toBe(true);
  });

  it('reads an all-day event with no last day as one day, and ignores clock times left in the form', () => {
    expect(timesWereChanged({ ...allDay, lastDate: '2026-11-23', startTime: '09:00', endTime: '10:00' }, allDay)).toBe(false);
    expect(timesWereChanged({ ...allDay, lastDate: '2026-11-24' }, allDay)).toBe(true);
  });
});

describe('repeats', () => {
  const known = { repeat: { kind: 'known', rule: { frequency: 'weekly' } } } as const;

  it('counts a changed or removed repeat, and not one left as it was', () => {
    expect(repeatWasChanged({ frequency: 'weekly' }, known)).toBe(false);
    expect(repeatWasChanged({ frequency: 'daily' }, known)).toBe(true);
    expect(repeatWasChanged(null, known)).toBe(true);
    expect(repeatWasChanged(undefined, { repeat: { kind: 'none' } })).toBe(false);
  });

  it('never counts a repeat the form cannot change, or a new event', () => {
    expect(repeatEditable({ repeat: { kind: 'other' } })).toBe(false);
    expect(repeatWasChanged(null, { repeat: { kind: 'other' } })).toBe(false);
    expect(repeatWasChanged({ frequency: 'daily' }, null)).toBe(false);
    expect(repeatEditable(null)).toBe(true);
  });
});

describe('draftToSend', () => {
  it('sends only the fields the shape has', () => {
    expect(draftToSend({ ...timed, lastDate: '2026-11-24' }, { repeatEditable: true })).toEqual({
      title: 'Practice', date: '2026-11-24', allDay: false, startTime: '18:00', endTime: '19:00', location: 'Gym', repeat: { frequency: 'weekly' },
    });
    expect(draftToSend({ ...allDay, startTime: '09:00', endTime: '10:00' }, { repeatEditable: true })).toEqual({
      title: 'Camp', date: '2026-11-23', allDay: true, lastDate: '2026-11-23', location: undefined, repeat: null,
    });
  });

  it('carries the end day of an event of a day or more, and leaves out a repeat set up elsewhere', () => {
    const sent = draftToSend({ ...timed, endDate: '2026-11-26' }, { repeatEditable: false });
    expect(sent.endDate).toBe('2026-11-26');
    expect(sent).not.toHaveProperty('repeat');
  });
});

describe('saveScope', () => {
  it('asks which days for one day of a repeating event', () => {
    expect(saveScope({ seriesId: 'soccer' }, false)).toBe('ask');
  });

  it('means every time when the repeat itself changed, and the one event otherwise', () => {
    expect(saveScope({ seriesId: 'soccer' }, true)).toBe('series');
    expect(saveScope({}, false)).toBe('instance');
    expect(saveScope({}, true)).toBe('instance');
    expect(saveScope(null, false)).toBe('instance');
  });
});

describe('changeRequestBody', () => {
  const loaded: LoadedEvent = { etag: '"i1"', seriesId: 'practice', seriesEtag: '"s1"', draft: timed, repeat: { kind: 'known', rule: { frequency: 'weekly' } } };

  it('sends a rename with the times marked as untouched', () => {
    const draft = { ...timed, title: 'Soccer practice' };
    expect(changeRequestBody(loaded, { draft, scope: 'instance', repeatChanged: false })).toEqual({
      draft,
      etag: '"i1"',
      scope: 'instance',
      seriesId: 'practice',
      dayWas: '2026-11-24',
      timeWas: { allDay: false, startTime: '18:00', endTime: '19:00' },
      repeatChanged: false,
      timesChanged: false,
      titleChanged: true,
      placeChanged: false,
    });
  });

  it('sends the series version for every time, and says when the times changed', () => {
    const body = changeRequestBody(loaded, { draft: { ...timed, startTime: '18:30', endTime: '19:30' }, scope: 'series', repeatChanged: false });
    expect(body).toMatchObject({ etag: '"s1"', scope: 'series', timesChanged: true, dayWas: '2026-11-24', timeWas: { startTime: '18:00', endTime: '19:00' } });
    // The day's own name and place go back as they were, marked unchanged, so they never spread to the series.
    expect(body).toMatchObject({ titleChanged: false, placeChanged: false });
  });

  it('says the place changed only when it did, spaces aside', () => {
    const atPark = { ...timed, location: 'Lakefront Park' };
    const fromPark: LoadedEvent = { ...loaded, draft: atPark };
    expect(changeRequestBody(fromPark, { draft: { ...atPark, location: ' Lakefront Park ' }, scope: 'series', repeatChanged: false })).toMatchObject({ placeChanged: false });
    expect(changeRequestBody(fromPark, { draft: { ...atPark, location: '' }, scope: 'series', repeatChanged: false })).toMatchObject({ placeChanged: true });
  });

  it('names the iCloud object, and the day as it was for an all-day event', () => {
    const icloud: LoadedEvent = { etag: '"o1"', sourceRef: 'https://p52-caldav.icloud.com/1/calendars/home/x.ics', draft: { ...allDay, lastDate: '2026-11-24' }, repeat: { kind: 'none' } };
    expect(changeRequestBody(icloud, { draft: { ...allDay, lastDate: '2026-11-25' }, scope: 'instance', repeatChanged: false })).toMatchObject({
      sourceRef: 'https://p52-caldav.icloud.com/1/calendars/home/x.ics',
      timeWas: { allDay: true, lastDate: '2026-11-24' },
      timesChanged: true,
    });
  });

  it('sends no times to measure from for an event of a day or more', () => {
    const long: LoadedEvent = { etag: '"t1"', draft: { ...timed, date: '2026-11-27', endTime: '16:00', endDate: '2026-11-29' }, repeat: { kind: 'none' } };
    const body = changeRequestBody(long, { draft: { ...long.draft, title: 'Cabin trip' }, scope: 'instance', repeatChanged: false });
    expect(body).not.toHaveProperty('timeWas');
    expect(body.timesChanged).toBe(false);
  });
});

describe('afterChangeRefusal', () => {
  it('reloads on a change made elsewhere, closes on an event that is gone, and stays for the rest', () => {
    expect(afterChangeRefusal('calendarWrite.changedElsewhere')).toBe('reload');
    expect(afterChangeRefusal('calendarWrite.gone')).toBe('close');
    expect(afterChangeRefusal('calendarWrite.unreachable')).toBe('stay');
    expect(afterChangeRefusal('calendarWrite.notAllowed')).toBe('stay');
    expect(afterChangeRefusal(undefined)).toBe('stay');
  });
});

describe('seriesStartAfterMove', () => {
  const day = (startTime: string): EventDraft => ({ title: 'Practice', date: '2026-11-23', allDay: false, startTime, endTime: '23:00' });
  it('moves the series by however far this day moved, from its own time', () => {
    // A 9:30 series, this Monday kept at 9:00, now typed 10:00: every time lands at 10:30.
    expect(seriesStartAfterMove({ seriesStartTime: '09:30', draft: day('09:00') }, day('10:00'))).toBe('10:30');
  });
  it('says nothing when the start did not move, the series is all day, or it would cross midnight', () => {
    expect(seriesStartAfterMove({ seriesStartTime: '09:30', draft: day('09:00') }, day('09:00'))).toBeNull();
    expect(seriesStartAfterMove({ draft: day('09:00') }, day('10:00'))).toBeNull();
    expect(seriesStartAfterMove({ seriesStartTime: '23:30', draft: day('21:00') }, day('22:00'))).toBeNull();
    expect(seriesStartAfterMove({ seriesStartTime: '09:30', draft: day('09:00') }, { title: 'Practice', date: '2026-11-23', allDay: true })).toBeNull();
  });
});

describe('entryForModule', () => {
  const cal = (id: string) => ({ id, name: id, color: '#000', source: 'google' as const });
  const entry = { calendars: [cal('family'), cal('kids'), cal('dana'), cal('home')], defaultCalendarId: 'family' as string | null, readOnlyShown: 'links' as const, timezone: TZ };
  const ids = (e: { calendars: readonly { id: string }[] }) => e.calendars.map((c) => c.id);
  // Dana owns her own calendar and Mia owns Kids; Family and Home are shared.
  const people = [
    { id: 'dana', name: 'Dana', color: '#8e24aa', sourceIds: ['dana'] },
    { id: 'mia', name: 'Mia', color: '#16a34a', sourceIds: ['kids'] },
  ];

  it('hands the entry back untouched when the module shows every calendar', () => {
    expect(entryForModule(entry, {})).toBe(entry);
    expect(entryForModule(entry, { sourceFilter: [], people: null })).toBe(entry);
  });

  it('hands it back untouched when the choice leaves nothing out', () => {
    expect(entryForModule(entry, { sourceFilter: ['family', 'kids', 'dana', 'home', 'holidays'] })).toBe(entry);
  });

  it('offers only the one calendar a module shows, and makes it the one the form starts on', () => {
    const one = entryForModule(entry, { sourceFilter: ['kids'] });
    expect(ids(one)).toEqual(['kids']);
    expect(one.defaultCalendarId).toBe('kids');
    expect(preselectedCalendar(one, 'family')).toBe('kids');
    expect(one.timezone).toBe(TZ);
  });

  it('offers several in the household order, and keeps the default while it is still one of them', () => {
    const some = entryForModule(entry, { sourceFilter: ['dana', 'family', 'holidays'] });
    expect(ids(some)).toEqual(['family', 'dana']);
    expect(some.defaultCalendarId).toBe('family');
  });

  it('offers nothing when the module shows only calendars that cannot take events', () => {
    const none = entryForModule(entry, { sourceFilter: ['holidays'] });
    expect(ids(none)).toEqual([]);
    expect(none.defaultCalendarId).toBeNull();
  });

  it('drops the read-only note once the list is narrowed: it was about the whole household', () => {
    expect(entryForModule(entry, { sourceFilter: ['kids'] })).not.toHaveProperty('readOnlyShown');
  });

  it('follows "Show only these people": their own calendars and the shared ones', () => {
    const selection = peopleSelection({ groupIds: [], memberIds: ['mia'], includeShared: true }, people, []);
    expect(ids(entryForModule(entry, { people: selection }))).toEqual(['family', 'kids', 'home']);
  });

  it('leaves the shared calendars out when the people filter does', () => {
    const selection = peopleSelection({ groupIds: [], memberIds: ['mia'], includeShared: false }, people, []);
    const only = entryForModule(entry, { people: selection });
    expect(ids(only)).toEqual(['kids']);
    expect(only.defaultCalendarId).toBe('kids');
  });

  it('needs a calendar to pass both choices', () => {
    const selection = peopleSelection({ groupIds: [], memberIds: ['mia'], includeShared: false }, people, []);
    expect(ids(entryForModule(entry, { sourceFilter: ['family', 'dana'], people: selection }))).toEqual([]);
    expect(ids(entryForModule(entry, { sourceFilter: ['family', 'kids'], people: selection }))).toEqual(['kids']);
  });

  it('offers nothing while the family list has not arrived, as the module shows no events then', () => {
    const pending = peopleSelection({ groupIds: [], memberIds: ['mia'], includeShared: true }, undefined, [], 'loading');
    expect(ids(entryForModule(entry, { people: pending }))).toEqual([]);
  });
});

describe('calendarToSend', () => {
  const two = { calendars: [{ id: 'family' }, { id: 'kids' }], defaultCalendarId: 'family' };
  it('sends the calendar picked while it is still offered', () => {
    expect(calendarToSend(two, 'kids', 'family')).toBe('kids');
  });
  it('moves to the calendar the form would have started on once the picked one is gone', () => {
    expect(calendarToSend({ calendars: [{ id: 'kids' }, { id: 'dana' }], defaultCalendarId: 'kids' }, 'family', 'dana')).toBe('dana');
    expect(calendarToSend({ calendars: [{ id: 'kids' }], defaultCalendarId: 'kids' }, 'family', 'family')).toBe('kids');
  });
  it('never sends a default that is not offered either', () => {
    expect(calendarToSend({ calendars: [{ id: 'kids' }], defaultCalendarId: 'family' }, 'family', null)).toBe('kids');
  });
  it('sends nothing when nothing is offered', () => {
    expect(calendarToSend({ calendars: [], defaultCalendarId: null }, 'family', 'family')).toBe('');
  });
});

describe('shouldRememberCalendar', () => {
  it('remembers only where there was a choice', () => {
    expect(shouldRememberCalendar({ calendars: [1, 2] })).toBe(true);
    expect(shouldRememberCalendar({ calendars: [1] })).toBe(false);
    expect(shouldRememberCalendar({ calendars: [] })).toBe(false);
  });
});
