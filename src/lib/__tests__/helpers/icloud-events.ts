import type { ICloudSource } from '@/types/config';
import type { ICloudAccount } from '@/lib/icloud-accounts';
import { normalizeEventDraft } from '@/lib/calendar-write';
import { parseICSEvents } from '@/lib/ical-calendar';

/** The household, the calendar and the stored events the iCloud calendar tests share. */

export const TZ = 'America/Chicago';
export const NOW = new Date('2026-11-21T16:00:00Z');
export const opts = { timezone: TZ, now: NOW };
export const SOURCE: ICloudSource = {
  id: 'src-home',
  accountId: 'acct-1',
  kind: 'calendar',
  url: 'https://p52-caldav.icloud.com/123456/calendars/home/',
  name: 'Home',
  color: '#ef4444',
  enabled: true,
};
export const ACCOUNT: ICloudAccount = { id: 'acct-1', appleId: 'family@icloud.com', appPassword: 'aaaa-bbbb-cccc-dddd' };
export const OBJECT_URL = `${SOURCE.url}7F3A1C2E-1111-4A5B-9C9D-ABCDEF012345.ics`;
export const UID = '7F3A1C2E-1111-4A5B-9C9D-ABCDEF012345';

export const ics = (lines: string[]) => `${lines.join('\r\n')}\r\n`;

/** Read a document the way the wall does, for one month around the change. */
export function read(text: string, from = '2026-09-01T00:00:00Z', to = '2027-01-01T00:00:00Z', tz = TZ) {
  return parseICSEvents(text, { id: SOURCE.id, name: SOURCE.name, color: SOURCE.color }, new Date(from), new Date(to), tz);
}

export const CHICAGO_VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:America/Chicago',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:-0600',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
  'DTSTART:20070311T020000',
  'TZNAME:CDT',
  'TZOFFSETTO:-0500',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:-0500',
  'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
  'DTSTART:20071104T020000',
  'TZNAME:CST',
  'TZOFFSETTO:-0600',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/** What Apple Calendar on an iPhone stores for "Soccer, every Saturday 9 to 10", with an invitee, a note and an alarm. */
export function appleSeries(extraMaster: string[] = [], extraEvents: string[][] = []): string {
  return ics([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Apple Inc.//iOS 18.1//EN',
    'CALSCALE:GREGORIAN',
    ...CHICAGO_VTIMEZONE,
    'BEGIN:VEVENT',
    'CREATED:20260901T150000Z',
    'DTEND;TZID=America/Chicago:20260905T100000',
    'DTSTAMP:20260901T150000Z',
    'DTSTART;TZID=America/Chicago:20260905T090000',
    'LAST-MODIFIED:20260901T150000Z',
    'LOCATION:Lakefront Park',
    'RRULE:FREQ=WEEKLY',
    ...extraMaster,
    'SEQUENCE:0',
    'SUMMARY:Soccer',
    'TRANSP:OPAQUE',
    `UID:${UID}`,
    'ATTENDEE;CN="Lee: Sam";CUTYPE=INDIVIDUAL;PARTSTAT=ACCEPTED:mailto:sam@example.com',
    'DESCRIPTION:Bring shin guards\\, water and snacks.\\nCoach: Pat',
    'X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Lakefront Park:geo:44.71,-93.42',
    'X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Reminder',
    'TRIGGER:-PT30M',
    'X-WR-ALARMUID:A1B2C3D4-0000-1111-2222-333344445555',
    'END:VALARM',
    'END:VEVENT',
    ...extraEvents.flat(),
    'END:VCALENDAR',
  ]);
}

export function changedDay(recurrenceId: string, start: string, end: string, summary: string): string[] {
  return [
    'BEGIN:VEVENT',
    `UID:${UID}`,
    `RECURRENCE-ID;TZID=America/Chicago:${recurrenceId}`,
    'DTSTAMP:20260901T150000Z',
    `DTSTART;TZID=America/Chicago:${start}`,
    `DTEND;TZID=America/Chicago:${end}`,
    `SUMMARY:${summary}`,
    'LOCATION:Lakefront Park',
    'END:VEVENT',
  ];
}

export const timed = (date: string, startTime: string, endTime: string, extra: Record<string, unknown> = {}) =>
  normalizeEventDraft({ title: 'Soccer', location: 'Lakefront Park', date, allDay: false, startTime, endTime, ...extra }, opts);

export function veventBlocks(text: string): string[] {
  return text.split('BEGIN:VEVENT').slice(1).map((b) => b.split('END:VEVENT')[0]);
}
