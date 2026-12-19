import { describe, it, expect } from 'vitest';
import { parseICSEvents } from '@/lib/ical-calendar';

// Recurrence and parsing cases that node-ical 0.27.1 with rrule-temporal 2.2.5
// gets wrong. Each expectation follows RFC 5545; the zone is always passed, so
// the hub's own zone does not matter.

const source = { id: 'src', name: 'Probe', color: '#000' };

function doc(...lines: string[]): string {
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//EN', ...lines, 'END:VCALENDAR'].join('\r\n');
}

function vevent(...lines: string[]): string[] {
  return ['BEGIN:VEVENT', 'DTSTAMP:20260101T000000Z', ...lines, 'END:VEVENT'];
}

const day = (iso: string, zone: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: zone });

describe('parseICSEvents: dates a month or year does not have', () => {
  it('skips the months with no 31st for a monthly event on the 31st', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:rent', 'SUMMARY:Pay rent', 'DTSTART;TZID=America/Chicago:20260131T090000', 'DTEND;TZID=America/Chicago:20260131T093000', 'RRULE:FREQ=MONTHLY')),
      source, new Date('2026-01-01T06:00:00Z'), new Date('2026-08-15T05:00:00Z'), 'America/Chicago',
    );
    expect(events.map((e) => day(e.start, 'America/Chicago'))).toEqual(['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31']);
  });

  it('shows a February 29 birthday only in leap years', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:leap', 'SUMMARY:Leap birthday', 'DTSTART;VALUE=DATE:20240229', 'DTEND;VALUE=DATE:20240301', 'RRULE:FREQ=YEARLY')),
      source, new Date('2025-01-01T06:00:00Z'), new Date('2029-01-01T06:00:00Z'), 'America/Chicago',
    );
    expect(events.map((e) => e.start)).toEqual(['2028-02-29']);
  });
});

describe('parseICSEvents: rules as other calendar apps write them', () => {
  it('reads a rule whose parts come before FREQ', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:count', 'SUMMARY:Camp', 'DTSTART:20261210T100000Z', 'DTEND:20261210T110000Z', 'RRULE:COUNT=3;FREQ=DAILY')),
      source, new Date('2026-12-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'), 'UTC',
    );
    expect(events.map((e) => e.start)).toEqual(['2026-12-10T10:00:00.000Z', '2026-12-11T10:00:00.000Z', '2026-12-12T10:00:00.000Z']);
  });

  it('keeps the last day of an Outlook all-day series that ends with a UTC time', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:anniv', 'SUMMARY:Anniversary', 'DTSTART;VALUE=DATE:20261020', 'DTEND;VALUE=DATE:20261021', 'RRULE:FREQ=YEARLY;UNTIL=20261019T230000Z;INTERVAL=1;BYMONTHDAY=20;BYMONTH=10')),
      source, new Date('2026-01-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'), 'Europe/London',
    );
    expect(events.map((e) => e.start)).toEqual(['2026-10-20']);
  });

  it('drops a day deleted from an Outlook series in a "Customized Time Zone"', () => {
    const events = parseICSEvents(
      doc(
        'BEGIN:VTIMEZONE', 'TZID:Customized Time Zone',
        'BEGIN:STANDARD', 'DTSTART:16010101T020000', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0800', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11', 'END:STANDARD',
        'BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0700', 'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3', 'END:DAYLIGHT',
        'END:VTIMEZONE',
        ...vevent('UID:standup', 'SUMMARY:Standup', 'DTSTART;TZID=Customized Time Zone:20261007T080000', 'DTEND;TZID=Customized Time Zone:20261007T083000', 'RRULE:FREQ=WEEKLY;COUNT=5', 'EXDATE;TZID=Customized Time Zone:20261021T080000'),
      ),
      source, new Date('2026-10-01T00:00:00Z'), new Date('2026-11-15T00:00:00Z'), 'America/Los_Angeles',
    );
    expect(events.map((e) => day(e.start, 'America/Los_Angeles'))).toEqual(['2026-10-07', '2026-10-14', '2026-10-28', '2026-11-04']);
  });

  it('keeps a title that starts and ends with a quote', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:game', 'SUMMARY:"Lions" vs "Tigers"', 'DTSTART:20261210T180000Z', 'DTEND:20261210T200000Z')),
      source, new Date('2026-12-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'), 'UTC',
    );
    expect(events.map((e) => e.title)).toEqual(['"Lions" vs "Tigers"']);
  });

  it('keeps the rest of the feed when one event has a rule it cannot read', () => {
    const text = doc(
      ...vevent('UID:good', 'SUMMARY:Bake sale', 'DTSTART:20261210T100000Z', 'DTEND:20261210T110000Z'),
      ...vevent('UID:bad', 'SUMMARY:Broken', 'DTSTART:20261201T100000Z', 'DTEND:20261201T110000Z', 'RRULE:FREQ=WEEKLY;BYDAY=XX'),
    );
    const events = parseICSEvents(text, source, new Date('2026-12-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'), 'UTC');
    expect(events.map((e) => e.title)).toContain('Bake sale');
  });
});

describe('parseICSEvents: clock changes', () => {
  it('drops a deleted day that falls in the hour repeated when clocks go back', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:feed', 'SUMMARY:Night feed', 'DTSTART;TZID=America/Chicago:20261030T013000', 'DTEND;TZID=America/Chicago:20261030T020000', 'RRULE:FREQ=DAILY;COUNT=4', 'EXDATE;TZID=America/Chicago:20261101T013000')),
      source, new Date('2026-10-29T05:00:00Z'), new Date('2026-11-05T06:00:00Z'), 'America/Chicago',
    );
    expect(events.map((e) => day(e.start, 'America/Chicago'))).toEqual(['2026-10-30', '2026-10-31', '2026-11-02']);
  });

  // RFC 5545: a generated time the day does not have is left out and does not
  // use up one of the COUNT. 02:30 does not exist in Chicago on 2027-03-14.
  it('leaves out the day whose clock skips the time of a daily event', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:night', 'SUMMARY:Night feed', 'DTSTART;TZID=America/Chicago:20270313T023000', 'DTEND;TZID=America/Chicago:20270313T030000', 'RRULE:FREQ=DAILY;COUNT=3')),
      source, new Date('2027-03-01T06:00:00Z'), new Date('2027-04-01T05:00:00Z'), 'America/Chicago',
    );
    expect(events.map((e) => e.start)).toEqual(['2027-03-13T08:30:00.000Z', '2027-03-15T07:30:00.000Z', '2027-03-16T07:30:00.000Z']);
  });

  it('counts a one-day DURATION as a calendar day across a clock change', () => {
    const events = parseICSEvents(
      doc(...vevent('UID:away', 'SUMMARY:Away', 'DTSTART;TZID=Europe/Berlin:20261024T100000', 'DURATION:P1D')),
      source, new Date('2026-10-20T00:00:00Z'), new Date('2026-11-01T00:00:00Z'), 'Europe/Berlin',
    );
    expect(events.map((e) => [e.start, e.end])).toEqual([['2026-10-24T08:00:00.000Z', '2026-10-25T09:00:00.000Z']]);
  });
});
