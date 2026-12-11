import { describe, expect, it, vi } from 'vitest';
import type { TimeWas } from '../calendar-write';
import { normalizeEventDraft } from '../calendar-write';
import { draftFromGoogle } from '../google-calendar-write';
import { buildICloudEvent, changeICloudObject, locateOccurrence, removeICloudOccurrence, splitICloudEventId } from '../icloud-event-edit';
import { unfoldIcsLines } from '../ics-document';
import { TZ, NOW, opts, UID, ics, read, CHICAGO_VTIMEZONE, appleSeries, changedDay, timed, veventBlocks } from './helpers/icloud-events';

vi.mock('tsdav', () => ({ createDAVClient: vi.fn() }));
vi.mock('@/lib/google-auth', () => ({ getAuthenticatedClient: vi.fn() }));

// ── New events ────────────────────────────────────────────────────────

describe('buildICloudEvent', () => {
  it('writes a timed repeating event on the household clock with its VTIMEZONE and the marker', () => {
    const event = timed('2026-10-24', '09:00', '10:00', { repeat: { frequency: 'weekly', until: '2026-12-26' } });
    const text = buildICloudEvent(event, { uid: 'abc@homescreens.dev', now: NOW });
    const lines = unfoldIcsLines(text);
    expect(lines.slice(0, 4)).toEqual(['BEGIN:VCALENDAR', 'PRODID:-//Home Screens//EN', 'VERSION:2.0', 'CALSCALE:GREGORIAN']);
    expect(lines).toEqual(expect.arrayContaining([
      'TZID:America/Chicago',
      'UID:abc@homescreens.dev',
      'DTSTAMP:20261121T160000Z',
      'DTSTART;TZID=America/Chicago:20261024T090000',
      'DTEND;TZID=America/Chicago:20261024T100000',
      'SUMMARY:Soccer',
      'LOCATION:Lakefront Park',
      // The last second of December 26 in Chicago, in UTC.
      'RRULE:FREQ=WEEKLY;BYDAY=SA;UNTIL=20261227T055959Z',
      'X-HOME-SCREENS:1',
    ]));
    expect(text.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('writes an all-day event as dates with an exclusive end and no VTIMEZONE', () => {
    const event = normalizeEventDraft({ title: 'Grandma visiting', date: '2026-11-21', allDay: true, lastDate: '2026-11-22', repeat: { frequency: 'yearly' } }, opts);
    const lines = unfoldIcsLines(buildICloudEvent(event, { uid: 'u@homescreens.dev', now: NOW }));
    expect(lines).toEqual(expect.arrayContaining(['DTSTART;VALUE=DATE:20261121', 'DTEND;VALUE=DATE:20261123', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYMONTHDAY=21']));
    expect(lines.some((l) => l.startsWith('BEGIN:VTIMEZONE'))).toBe(false);
    expect(lines.some((l) => l.startsWith('LOCATION'))).toBe(false);
  });

  it('reads back through the wall parser with every awkward character intact', () => {
    const title = 'Piano, theory; and \\ "notes" 🎹 für Zoë at the Conservatory';
    const location = 'Room 4, 2nd floor; ring twice';
    const event = normalizeEventDraft({ title, location, date: '2026-11-23', allDay: false, startTime: '16:00', endTime: '16:45' }, opts);
    const text = buildICloudEvent(event, { uid: 'p@homescreens.dev', now: NOW });
    for (const physical of text.split('\r\n')) expect(new TextEncoder().encode(physical).length).toBeLessThanOrEqual(75);
    const [read1] = read(text);
    expect(read1).toMatchObject({ title, location, allDay: false, start: '2026-11-23T22:00:00.000Z', end: '2026-11-23T22:45:00.000Z' });
  });

  it('keeps a next-day end on the next day', () => {
    const event = normalizeEventDraft({ title: 'Sleepover', date: '2026-11-27', allDay: false, startTime: '18:00', endTime: '10:00' }, opts);
    const [read1] = read(buildICloudEvent(event, { uid: 's@homescreens.dev', now: NOW }));
    expect(read1).toMatchObject({ start: '2026-11-28T00:00:00.000Z', end: '2026-11-28T16:00:00.000Z' });
  });
});

// ── Ids ───────────────────────────────────────────────────────────────

describe('splitICloudEventId', () => {
  it('reads the occurrence from the end, so a UID may hold colons', () => {
    expect(splitICloudEventId('urn:uuid:abc:2026-11-21T15:00:00.000Z')).toEqual({ uid: 'urn:uuid:abc', occurrence: '2026-11-21T15:00:00.000Z' });
    expect(splitICloudEventId(`${UID}:2026-11-21`)).toEqual({ uid: UID, occurrence: '2026-11-21' });
    expect(splitICloudEventId('no-occurrence')).toBeNull();
    expect(splitICloudEventId(':2026-11-21')).toBeNull();
  });
});

// ── Changing stored text ──────────────────────────────────────────────

const change = (
  scope: 'instance' | 'series',
  event: ReturnType<typeof timed>,
  dayWas: string,
  repeatChanged = false,
  extra: { timesChanged?: boolean; titleChanged?: boolean; placeChanged?: boolean; timeWas?: TimeWas } = {},
) => ({ scope, event, dayWas, repeatChanged, timesChanged: true, titleChanged: true, placeChanged: true, timezone: TZ, now: NOW, ...extra }) as const;

describe('locateOccurrence', () => {
  it('finds one day of a series by its start and names it as RECURRENCE-ID would', () => {
    const located = locateOccurrence(appleSeries(), `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    expect(located).toMatchObject({
      uid: UID,
      series: true,
      recurrenceId: { instant: Date.parse('2026-11-21T15:00:00.000Z') },
      seriesStart: { dateTime: '2026-09-05T14:00:00.000Z' },
      masterZone: TZ,
      shown: { title: 'Soccer', start: '2026-11-21T15:00:00.000Z' },
    });
  });

  it('finds a changed day by where it sits now, and names it by where it was', () => {
    const text = appleSeries([], [changedDay('20261121T090000', '20261121T113000', '20261121T123000', 'Soccer (late)')]);
    const located = locateOccurrence(text, `${UID}:2026-11-21T17:30:00.000Z`, TZ);
    expect(located.recurrenceId).toEqual({ instant: Date.parse('2026-11-21T15:00:00.000Z') });
  });

  it('answers gone for a day the object no longer holds', () => {
    const text = appleSeries(['EXDATE;TZID=America/Chicago:20261121T090000']);
    expect(() => locateOccurrence(text, `${UID}:2026-11-21T15:00:00.000Z`, TZ)).toThrow(expect.objectContaining({ code: 'calendarWrite.gone', status: 404 }));
    expect(() => locateOccurrence(text, `other-uid:2026-11-28T15:00:00.000Z`, TZ)).toThrow(expect.objectContaining({ code: 'calendarWrite.gone' }));
  });
});

describe('changeICloudObject: a one-off', () => {
  const oneOff = ics([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Apple Inc.//macOS 15.1//EN',
    ...CHICAGO_VTIMEZONE,
    'BEGIN:VEVENT',
    `UID:${UID}`,
    'DTSTAMP:20261101T120000Z',
    'DTSTART;TZID=America/Chicago:20261124T150000',
    'DURATION:PT1H',
    'SUMMARY:Dentist',
    'LOCATION:Main St Dental',
    'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Main St Dental:geo:44.7,-93.4',
    'ATTENDEE;CN=Mom;PARTSTAT=ACCEPTED:mailto:mom@example.com',
    'DESCRIPTION:Bring the insurance card',
    'X-CUSTOM-THING:keep me',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-PT1H',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]);

  it('changes the name, place and times in place and keeps alarms, invitees, notes and other properties', () => {
    const located = locateOccurrence(oneOff, `${UID}:2026-11-24T21:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Dentist (Ava)', location: 'Oak Ave Dental', date: '2026-11-25', allDay: false, startTime: '08:30', endTime: '09:15' }, opts);
    const text = changeICloudObject(oneOff, located, change('instance', event, '2026-11-24'));
    const lines = unfoldIcsLines(text);
    expect(lines).toEqual(expect.arrayContaining([
      'SUMMARY:Dentist (Ava)',
      'LOCATION:Oak Ave Dental',
      'DTSTART;TZID=America/Chicago:20261125T083000',
      'DTEND;TZID=America/Chicago:20261125T091500',
      'ATTENDEE;CN=Mom;PARTSTAT=ACCEPTED:mailto:mom@example.com',
      'DESCRIPTION:Bring the insurance card',
      'X-CUSTOM-THING:keep me',
      'BEGIN:VALARM',
      'TRIGGER:-PT1H',
      'DTSTAMP:20261121T160000Z',
      'SEQUENCE:1',
      'PRODID:-//Apple Inc.//macOS 15.1//EN',
    ]));
    expect(lines.some((l) => l.startsWith('DURATION'))).toBe(false);
    // The map pin belonged to the old place.
    expect(lines.some((l) => l.startsWith('X-APPLE-STRUCTURED-LOCATION'))).toBe(false);
    // Only one VTIMEZONE: the object already had Chicago's.
    expect(lines.filter((l) => l === 'BEGIN:VTIMEZONE')).toHaveLength(1);
    expect(read(text)).toMatchObject([{ title: 'Dentist (Ava)', start: '2026-11-25T14:30:00.000Z', end: '2026-11-25T15:15:00.000Z' }]);
  });

  it('keeps the map pin when the place did not change, and drops a cleared place', () => {
    const located = locateOccurrence(oneOff, `${UID}:2026-11-24T21:00:00.000Z`, TZ);
    const same = normalizeEventDraft({ title: 'Dentist', location: 'Main St Dental', date: '2026-11-24', allDay: false, startTime: '15:00', endTime: '16:00' }, opts);
    expect(changeICloudObject(oneOff, located, change('instance', same, '2026-11-24'))).toContain('X-APPLE-STRUCTURED-LOCATION');
    const cleared = normalizeEventDraft({ title: 'Dentist', date: '2026-11-24', allDay: false, startTime: '15:00', endTime: '16:00' }, opts);
    const text = changeICloudObject(oneOff, located, change('instance', cleared, '2026-11-24'));
    expect(text).not.toMatch(/^LOCATION/m);
  });

  it('adds a VTIMEZONE when the object has none for the household zone', () => {
    const utcOneOff = ics(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'BEGIN:VEVENT', `UID:${UID}`, 'DTSTAMP:20261101T120000Z',
      'DTSTART:20261124T210000Z', 'DTEND:20261124T220000Z', 'SUMMARY:Dentist', 'END:VEVENT', 'END:VCALENDAR']);
    const located = locateOccurrence(utcOneOff, `${UID}:2026-11-24T21:00:00.000Z`, TZ);
    const text = changeICloudObject(utcOneOff, located, change('instance', timed('2026-11-24', '15:00', '16:30'), '2026-11-24'));
    const lines = unfoldIcsLines(text);
    expect(lines.indexOf('BEGIN:VTIMEZONE')).toBeLessThan(lines.indexOf('BEGIN:VEVENT'));
    expect(lines).toContain('DTSTART;TZID=America/Chicago:20261124T150000');
  });

  it('turns a one-off into a series when the repeat changed', () => {
    const located = locateOccurrence(oneOff, `${UID}:2026-11-24T21:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Dentist', date: '2026-11-24', allDay: false, startTime: '15:00', endTime: '16:00', repeat: { frequency: 'monthly' } }, opts);
    expect(changeICloudObject(oneOff, located, change('series', event, '2026-11-24', true))).toContain('RRULE:FREQ=MONTHLY');
  });
});

describe('changeICloudObject: "Just this day"', () => {
  it('writes a changed day for that occurrence that carries everything but the series timing', () => {
    const text0 = appleSeries();
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Soccer (away)', location: 'Eagan Fields', date: '2026-11-21', allDay: false, startTime: '09:30', endTime: '10:30' }, opts);
    const text = changeICloudObject(text0, located, change('instance', event, '2026-11-21'));
    const [master, day] = veventBlocks(text);
    expect(master).toContain('RRULE:FREQ=WEEKLY');
    expect(master).toContain('SUMMARY:Soccer\r\n');
    expect(day).toContain(`UID:${UID}`);
    expect(day).toContain('RECURRENCE-ID;TZID=America/Chicago:20261121T090000');
    expect(day).toContain('DTSTART;TZID=America/Chicago:20261121T093000');
    expect(day).toContain('SUMMARY:Soccer (away)');
    expect(day).toContain('ATTENDEE;CN="Lee: Sam"');
    expect(day).toContain('BEGIN:VALARM');
    expect(day).not.toContain('RRULE');
    expect(day).not.toContain('X-APPLE-STRUCTURED-LOCATION');

    const shown = read(text, '2026-11-14T00:00:00Z', '2026-11-29T00:00:00Z').map((e) => [e.title, e.start]);
    expect(shown).toEqual([
      ['Soccer', '2026-11-14T15:00:00.000Z'],
      ['Soccer (away)', '2026-11-21T15:30:00.000Z'],
      ['Soccer', '2026-11-28T15:00:00.000Z'],
    ]);
  });

  it('replaces a changed day that already exists rather than adding a second', () => {
    const text0 = appleSeries([], [changedDay('20261121T090000', '20261121T093000', '20261121T103000', 'Soccer (away)')]);
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:30:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Soccer (away)', date: '2026-11-21', allDay: false, startTime: '10:00', endTime: '11:00' }, opts);
    const text = changeICloudObject(text0, located, change('instance', event, '2026-11-21'));
    expect(veventBlocks(text)).toHaveLength(2);
    expect(read(text, '2026-11-21T00:00:00Z', '2026-11-22T00:00:00Z')).toMatchObject([{ start: '2026-11-21T16:00:00.000Z' }]);
  });

  it('writes the occurrence in the series own TZID, even one that is not an IANA name', () => {
    const windows = appleSeries().replace(/TZID=America\/Chicago/g, 'TZID=Central Standard Time');
    const located = locateOccurrence(windows, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const text = changeICloudObject(windows, located, change('instance', timed('2026-11-21', '11:00', '12:00'), '2026-11-21'));
    expect(text).toContain('RECURRENCE-ID;TZID=Central Standard Time:20261121T090000');
    expect(read(text, '2026-11-14T00:00:00Z', '2026-11-29T00:00:00Z').map((e) => e.start)).toEqual([
      '2026-11-14T15:00:00.000Z',
      '2026-11-21T17:00:00.000Z',
      '2026-11-28T15:00:00.000Z',
    ]);
  });

  it('can make one day of a timed series all day, and the wall shows it all day', () => {
    const text0 = appleSeries();
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Tournament', date: '2026-11-21', allDay: true }, opts);
    const text = changeICloudObject(text0, located, change('instance', event, '2026-11-21'));
    expect(text).toContain('DTSTART;VALUE=DATE:20261121');
    const day = read(text, '2026-11-21T00:00:00Z', '2026-11-22T00:00:00Z');
    expect(day).toMatchObject([{ title: 'Tournament', allDay: true, start: '2026-11-21', end: '2026-11-22' }]);
  });
});

describe('changeICloudObject: "Every time"', () => {
  it('keeps the first day, moved by the days this day moved, and takes the new times', () => {
    const text0 = appleSeries();
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    // Saturday 9:00 becomes Sunday 10:00.
    const text = changeICloudObject(text0, located, change('series', timed('2026-11-22', '10:00', '11:00'), '2026-11-21'));
    expect(text).toContain('DTSTART;TZID=America/Chicago:20260906T100000');
    expect(text).toContain('DTEND;TZID=America/Chicago:20260906T110000');
    expect(text).toContain('SEQUENCE:1');
    expect(text).toContain('BEGIN:VALARM');
    const starts = read(text, '2026-09-01T00:00:00Z', '2026-09-14T00:00:00Z').map((e) => e.start);
    // September is daylight time, so 10:00 is 15:00 UTC; the RRULE keeps it 10:00 into November.
    expect(starts).toEqual(['2026-09-06T15:00:00.000Z', '2026-09-13T15:00:00.000Z']);
    expect(read(text, '2026-11-22T00:00:00Z', '2026-11-23T00:00:00Z')[0].start).toBe('2026-11-22T16:00:00.000Z');
  });

  it('moves skipped and changed days with the series, and lets unchanged names and times follow', () => {
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261010T090000'], [
      // Renamed only: its times are the series' times, so it follows the new ones.
      changedDay('20261017T090000', '20261017T090000', '20261017T100000', 'Soccer (pictures)'),
      // Moved to the afternoon: keeps its own times, but stays this day of the series.
      changedDay('20261024T090000', '20261024T140000', '20261024T150000', 'Soccer'),
    ]);
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Football', location: 'Lakefront Park', date: '2026-11-22', allDay: false, startTime: '10:00', endTime: '11:00' }, opts);
    const text = changeICloudObject(text0, located, change('series', event, '2026-11-21'));
    expect(text).toContain('EXDATE;TZID=America/Chicago:20261011T100000');
    const [, renamed, movedDay] = veventBlocks(text);
    expect(renamed).toContain('RECURRENCE-ID;TZID=America/Chicago:20261018T100000');
    expect(renamed).toContain('DTSTART;TZID=America/Chicago:20261018T100000');
    expect(renamed).toContain('SUMMARY:Soccer (pictures)');
    expect(movedDay).toContain('RECURRENCE-ID;TZID=America/Chicago:20261025T100000');
    expect(movedDay).toContain('DTSTART;TZID=America/Chicago:20261024T140000');
    expect(movedDay).toContain('SUMMARY:Football');

    const october = read(text, '2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z').map((e) => [e.title, e.start]);
    expect(october).toEqual([
      ['Football', '2026-10-04T15:00:00.000Z'],
      // October 11 stays skipped.
      ['Soccer (pictures)', '2026-10-18T15:00:00.000Z'],
      ['Football', '2026-10-24T19:00:00.000Z'],
    ]);
  });

  it('leaves skipped days alone when only the name changes', () => {
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261010T090000']);
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Football', location: 'Lakefront Park', date: '2026-11-21', allDay: false, startTime: '09:00', endTime: '10:00' }, opts);
    const text = changeICloudObject(text0, located, change('series', event, '2026-11-21'));
    expect(text).toContain('EXDATE;TZID=America/Chicago:20261010T090000');
    expect(text).toContain('SUMMARY:Football');
    expect(text).toContain('DTSTART;TZID=America/Chicago:20260905T090000');
    expect(text).toContain('SEQUENCE:0');
  });

  it('writes a new rule only when the repeat changed, keeping skipped days', () => {
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261010T090000']);
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const biweekly = timed('2026-11-21', '09:00', '10:00', { repeat: { frequency: 'biweekly' } });
    const text = changeICloudObject(text0, located, change('series', biweekly, '2026-11-21', true));
    expect(text).toContain('RRULE:FREQ=WEEKLY;INTERVAL=2');
    expect(text).not.toContain('RRULE:FREQ=WEEKLY\r\n');
    expect(text).toContain('EXDATE;TZID=America/Chicago:20261010T090000');
    // Not told the repeat changed: the old rule stays, whatever the form carried.
    expect(changeICloudObject(text0, located, change('series', biweekly, '2026-11-21', false))).toContain('RRULE:FREQ=WEEKLY\r\n');
  });

  it('drops the rule, skipped days and changed days when it stops repeating', () => {
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261010T090000'], [changedDay('20261017T090000', '20261017T090000', '20261017T100000', 'Soccer (pictures)')]);
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const text = changeICloudObject(text0, located, change('series', timed('2026-11-21', '09:00', '10:00'), '2026-11-21', true));
    const events = veventBlocks(text);
    expect(events).toHaveLength(1);
    expect(events[0]).not.toContain('RRULE');
    expect(events[0]).not.toContain('EXDATE');
  });

  it('turns a timed series all day, rewriting its skipped days and its UNTIL as dates', () => {
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261010T090000']).replace('RRULE:FREQ=WEEKLY', 'RRULE:FREQ=WEEKLY;UNTIL=20261227T055959Z');
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const event = normalizeEventDraft({ title: 'Soccer', date: '2026-11-21', allDay: true, repeat: { frequency: 'weekly', until: '2026-12-26' } }, opts);
    const text = changeICloudObject(text0, located, change('series', event, '2026-11-21'));
    expect(text).toContain('DTSTART;VALUE=DATE:20260905');
    expect(text).toContain('RRULE:FREQ=WEEKLY;UNTIL=20261226');
    expect(text).toContain('EXDATE;VALUE=DATE:20261010');
    const days = read(text, '2026-10-01T00:00:00Z', '2026-10-20T00:00:00Z').map((e) => e.start);
    expect(days).toEqual(['2026-10-03', '2026-10-17']);
  });
});

describe('changeICloudObject: times are written only when they changed', () => {
  /** The draft the Change form gets for the day at `eventId`, built the way `getICloudEventForEdit` builds it. */
  function loadedDraft(text: string, eventId: string) {
    const located = locateOccurrence(text, eventId, TZ);
    const when = (value: string) => (located.shown.allDay ? { date: value } : { dateTime: value });
    const draft = draftFromGoogle({ summary: located.shown.title, start: when(located.shown.start), end: when(located.shown.end) }, TZ, { kind: 'none' });
    return { located, draft };
  }
  const renamed = (draft: import('../calendar-write').EventDraft, title: string) =>
    normalizeEventDraft({ ...draft, title }, { ...opts, timesChanged: false });
  const untouched = { timesChanged: false } as const;

  const longOneOff = (start: string, end: string) => ics([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//macOS 15.1//EN', ...CHICAGO_VTIMEZONE,
    'BEGIN:VEVENT', `UID:${UID}`, 'DTSTAMP:20261101T120000Z',
    `DTSTART;TZID=America/Chicago:${start}`, `DTEND;TZID=America/Chicago:${end}`,
    'SUMMARY:Cabin trp', 'SEQUENCE:2', 'END:VEVENT', 'END:VCALENDAR',
  ]);

  it('renames a Friday 6 PM to Sunday 4 PM event without touching its end', () => {
    const text0 = longOneOff('20261127T180000', '20261129T160000');
    const { located, draft } = loadedDraft(text0, `${UID}:2026-11-28T00:00:00.000Z`);
    expect(draft).toMatchObject({ date: '2026-11-27', startTime: '18:00', endTime: '16:00', endDate: '2026-11-29' });
    const text = changeICloudObject(text0, located, change('instance', renamed(draft, 'Cabin trip'), '2026-11-27', false, untouched));
    const lines = unfoldIcsLines(text);
    expect(lines).toEqual(expect.arrayContaining([
      'SUMMARY:Cabin trip',
      'DTSTART;TZID=America/Chicago:20261127T180000',
      'DTEND;TZID=America/Chicago:20261129T160000',
      // Nothing about when it happens moved, so its revision count stays.
      'SEQUENCE:2',
    ]));
    expect(read(text)).toMatchObject([{ title: 'Cabin trip', start: '2026-11-28T00:00:00.000Z', end: '2026-11-29T22:00:00.000Z' }]);
  });

  it('renames a 26 hour event and one of exactly 48 hours, both kept whole', () => {
    const day26 = longOneOff('20261127T100000', '20261128T120000');
    const a = loadedDraft(day26, `${UID}:2026-11-27T16:00:00.000Z`);
    expect(changeICloudObject(day26, a.located, change('instance', renamed(a.draft, 'Lake day'), '2026-11-27', false, untouched)))
      .toContain('DTEND;TZID=America/Chicago:20261128T120000');

    const day48 = longOneOff('20261127T180000', '20261129T180000');
    const b = loadedDraft(day48, `${UID}:2026-11-28T00:00:00.000Z`);
    // Starts and ends at the same clock time: the form could never have made it, and can still rename it.
    expect(b.draft).toMatchObject({ startTime: '18:00', endTime: '18:00', endDate: '2026-11-29' });
    const text = changeICloudObject(day48, b.located, change('instance', renamed(b.draft, 'Lake weekend'), '2026-11-27', false, untouched));
    expect(text).toContain('SUMMARY:Lake weekend');
    expect(text).toContain('DTEND;TZID=America/Chicago:20261129T180000');
  });

  it('keeps a DURATION as it was when only the place changes', () => {
    const text0 = ics(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', ...CHICAGO_VTIMEZONE, 'BEGIN:VEVENT', `UID:${UID}`, 'DTSTAMP:20261101T120000Z',
      'DTSTART;TZID=America/Chicago:20261127T180000', 'DURATION:P1DT22H', 'SUMMARY:Cabin trip', 'END:VEVENT', 'END:VCALENDAR']);
    const { located, draft } = loadedDraft(text0, `${UID}:2026-11-28T00:00:00.000Z`);
    const event = normalizeEventDraft({ ...draft, location: 'Up north' }, { ...opts, timesChanged: false });
    const lines = unfoldIcsLines(changeICloudObject(text0, located, change('instance', event, '2026-11-27', false, untouched)));
    expect(lines).toContain('DURATION:P1DT22H');
    expect(lines).toContain('LOCATION:Up north');
    expect(lines.some((l) => l.startsWith('DTEND'))).toBe(false);
  });

  const longSeries = (extraEvents: string[][] = []) => ics([
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Apple Inc.//iOS 18.1//EN', ...CHICAGO_VTIMEZONE,
    'BEGIN:VEVENT', `UID:${UID}`, 'DTSTAMP:20260901T150000Z',
    'DTSTART;TZID=America/Chicago:20261002T180000', 'DTEND;TZID=America/Chicago:20261004T160000',
    'RRULE:FREQ=WEEKLY', 'SUMMARY:Cabin weekend', 'END:VEVENT',
    ...extraEvents.flat(),
    'END:VCALENDAR',
  ]);

  it('"Every time" on a weekly Friday to Sunday series renames it and leaves every weekend whole', () => {
    const text0 = longSeries();
    const { located, draft } = loadedDraft(text0, `${UID}:2026-11-28T00:00:00.000Z`);
    const text = changeICloudObject(text0, located, change('series', renamed(draft, 'Cabin'), '2026-11-27', false, untouched));
    const lines = unfoldIcsLines(text);
    expect(lines).toEqual(expect.arrayContaining(['SUMMARY:Cabin', 'DTSTART;TZID=America/Chicago:20261002T180000', 'DTEND;TZID=America/Chicago:20261004T160000']));
    expect(read(text, '2026-11-27T00:00:00Z', '2026-11-28T12:00:00Z')).toMatchObject([{ title: 'Cabin', start: '2026-11-28T00:00:00.000Z', end: '2026-11-29T22:00:00.000Z' }]);
  });

  it('"Just this day" on that series writes the day with its true start and end', () => {
    const text0 = longSeries();
    const { located, draft } = loadedDraft(text0, `${UID}:2026-11-28T00:00:00.000Z`);
    const text = changeICloudObject(text0, located, change('instance', renamed(draft, 'Cabin with the Lees'), '2026-11-27', false, untouched));
    const [, day] = veventBlocks(text);
    expect(day).toContain('RECURRENCE-ID;TZID=America/Chicago:20261127T180000');
    expect(day).toContain('DTSTART;TZID=America/Chicago:20261127T180000');
    expect(day).toContain('DTEND;TZID=America/Chicago:20261129T160000');
    expect(day).toContain('SUMMARY:Cabin with the Lees');
    expect(read(text, '2026-11-27T00:00:00Z', '2026-11-28T12:00:00Z')).toMatchObject([{ title: 'Cabin with the Lees', end: '2026-11-29T22:00:00.000Z' }]);
  });

  it('"Just this day" keeps the times of a day that was already changed', () => {
    const text0 = appleSeries([], [changedDay('20261121T090000', '20261121T113000', '20261121T123000', 'Soccer (late)')]);
    const { located, draft } = loadedDraft(text0, `${UID}:2026-11-21T17:30:00.000Z`);
    const text = changeICloudObject(text0, located, change('instance', renamed(draft, 'Soccer (late, away)'), '2026-11-21', false, untouched));
    const [, day] = veventBlocks(text);
    expect(day).toContain('DTSTART;TZID=America/Chicago:20261121T113000');
    expect(day).toContain('DTEND;TZID=America/Chicago:20261121T123000');
    expect(day).toContain('SUMMARY:Soccer (late\\, away)');
  });

  it('"Just this day" on an all-day series writes that day as dates', () => {
    const allDaySeries = ics(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'BEGIN:VEVENT', `UID:${UID}`, 'DTSTAMP:20260901T150000Z',
      'DTSTART;VALUE=DATE:20261102', 'DTEND;VALUE=DATE:20261104', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Grandma here', 'END:VEVENT', 'END:VCALENDAR']);
    const { located, draft } = loadedDraft(allDaySeries, `${UID}:2026-11-23`);
    const text = changeICloudObject(allDaySeries, located, change('instance', renamed(draft, 'Grandma and Grandpa here'), '2026-11-23', false, untouched));
    const [, day] = veventBlocks(text);
    expect(day).toContain('RECURRENCE-ID;VALUE=DATE:20261123');
    expect(day).toContain('DTSTART;VALUE=DATE:20261123');
    expect(day).toContain('DTEND;VALUE=DATE:20261125');
  });

  it('"Every time" from a day that was moved to another time renames the series and moves nothing', () => {
    // Saturdays 9 to 10, one skipped day, and Nov 21 moved to 11:30 on its own.
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261107T090000'], [changedDay('20261121T090000', '20261121T113000', '20261121T123000', 'Soccer')]);
    const { located, draft } = loadedDraft(text0, `${UID}:2026-11-21T17:30:00.000Z`);
    const text = changeICloudObject(text0, located, change('series', renamed(draft, 'Soccer practice'), '2026-11-21', false, untouched));
    const lines = unfoldIcsLines(text);
    expect(lines).toEqual(expect.arrayContaining([
      'DTSTART;TZID=America/Chicago:20260905T090000',
      'DTEND;TZID=America/Chicago:20260905T100000',
      'EXDATE;TZID=America/Chicago:20261107T090000',
      'RECURRENCE-ID;TZID=America/Chicago:20261121T090000',
      'DTSTART;TZID=America/Chicago:20261121T113000',
    ]));
    expect(lines.filter((l) => l === 'SUMMARY:Soccer practice')).toHaveLength(2);
  });

  it('"Every time" from a day with a place of its own keeps that place off the series', () => {
    // Saturdays at Lakefront Park; Nov 21 is an away game somewhere else.
    const away = changedDay('20261121T090000', '20261121T090000', '20261121T100000', 'Soccer').map((l) => (l === 'LOCATION:Lakefront Park' ? 'LOCATION:Eastside fields' : l));
    const text0 = appleSeries([], [away]);
    const { located } = loadedDraft(text0, `${UID}:2026-11-21T15:00:00.000Z`);
    // Only the start moved, half an hour; the form sends that day's own place back as it was.
    const event = timed('2026-11-21', '09:30', '10:30', { title: 'Soccer', location: 'Eastside fields' });
    const text = changeICloudObject(text0, located, change('series', event, '2026-11-21', false, {
      titleChanged: false, placeChanged: false, timeWas: { allDay: false, startMinute: 9 * 60, minutes: 60 },
    }));
    const [master] = veventBlocks(text);
    expect(master).toContain('LOCATION:Lakefront Park');
    expect(master).not.toContain('Eastside');
    expect(master).toContain('DTSTART;TZID=America/Chicago:20260905T093000');
  });

  it('"Every time" from a moved day with a new time moves the series by as much as that day moved', () => {
    const text0 = appleSeries(['EXDATE;TZID=America/Chicago:20261107T090000'], [changedDay('20261121T090000', '20261121T113000', '20261121T123000', 'Soccer')]);
    const { located } = loadedDraft(text0, `${UID}:2026-11-21T17:30:00.000Z`);
    // The moved day ran 11:30 to 12:30; the family makes it 12:00 to 13:30: half an hour later, half an hour longer.
    const event = timed('2026-11-21', '12:00', '13:30');
    const timeWas = { allDay: false, startMinute: 11 * 60 + 30, minutes: 60 } as const;
    const text = changeICloudObject(text0, located, change('series', event, '2026-11-21', false, { timeWas }));
    const lines = unfoldIcsLines(text);
    expect(lines).toEqual(expect.arrayContaining([
      // Every other Saturday: 9:30 to 11:00, not noon.
      'DTSTART;TZID=America/Chicago:20260905T093000',
      'DTEND;TZID=America/Chicago:20260905T110000',
      'EXDATE;TZID=America/Chicago:20261107T093000',
      'RECURRENCE-ID;TZID=America/Chicago:20261121T093000',
      // The moved day stays where it was moved to.
      'DTSTART;TZID=America/Chicago:20261121T113000',
    ]));
  });
});

describe('removeICloudOccurrence', () => {
  it('skips that day with an EXDATE in the series own form', () => {
    const text0 = appleSeries();
    const located = locateOccurrence(text0, `${UID}:2026-11-21T15:00:00.000Z`, TZ);
    const text = removeICloudOccurrence(text0, located, { timezone: TZ, now: NOW });
    const lines = unfoldIcsLines(text);
    expect(lines[lines.indexOf('RRULE:FREQ=WEEKLY') + 1]).toBe('EXDATE;TZID=America/Chicago:20261121T090000');
    expect(lines).toContain('BEGIN:VALARM');
    expect(read(text, '2026-11-14T00:00:00Z', '2026-11-29T00:00:00Z').map((e) => e.start)).toEqual([
      '2026-11-14T15:00:00.000Z',
      '2026-11-28T15:00:00.000Z',
    ]);
  });

  it('drops the changed day for it too', () => {
    const text0 = appleSeries([], [changedDay('20261121T090000', '20261121T113000', '20261121T123000', 'Soccer (late)')]);
    const located = locateOccurrence(text0, `${UID}:2026-11-21T17:30:00.000Z`, TZ);
    const text = removeICloudOccurrence(text0, located, { timezone: TZ, now: NOW });
    expect(veventBlocks(text)).toHaveLength(1);
    expect(text).toContain('EXDATE;TZID=America/Chicago:20261121T090000');
    expect(read(text, '2026-11-21T00:00:00Z', '2026-11-22T00:00:00Z')).toEqual([]);
  });

  it('writes a date for an all-day series', () => {
    const allDay = ics(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//x//EN', 'BEGIN:VEVENT', `UID:${UID}`, 'DTSTAMP:20261101T120000Z',
      'DTSTART;VALUE=DATE:20261102', 'DTEND;VALUE=DATE:20261103', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Trash day', 'END:VEVENT', 'END:VCALENDAR']);
    const located = locateOccurrence(allDay, `${UID}:2026-11-23`, TZ);
    const text = removeICloudOccurrence(allDay, located, { timezone: TZ, now: NOW });
    expect(text).toContain('EXDATE;VALUE=DATE:20261123');
    expect(read(text, '2026-11-16T00:00:00Z', '2026-12-01T00:00:00Z').map((e) => e.start)).toEqual(['2026-11-16', '2026-11-30']);
  });
});
