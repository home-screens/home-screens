import { describe, expect, it, vi } from 'vitest';
import { normalizeEventDraft } from '../calendar-write';
import { buildICloudEvent } from '../icloud-event-edit';
import { serializeIcsDocument, unfoldIcsLines } from '../ics-document';
import { vtimezoneFor } from '../ics-vtimezone';
import { NOW, read } from './helpers/icloud-events';

vi.mock('tsdav', () => ({ createDAVClient: vi.fn() }));
vi.mock('@/lib/google-auth', () => ({ getAuthenticatedClient: vi.fn() }));

/** The zone's offset at an instant, in minutes east of UTC, from Intl: the reference the generated rules are held to. */
function intlOffset(zone: string, ms: number): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
}

function offsetText(text: string): number {
  const m = /([+-])(\d{2})(\d{2})/.exec(text)!;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3]));
}

/** Where a yearly `BYMONTH=..;BYDAY=nXX` rule lands in `year`, evaluated independently of the builder. */
function ruleDay(year: number, month: number, byDay: string): number {
  const m = /^(-?\d)(SU|MO|TU|WE|TH|FR|SA)$/.exec(byDay)!;
  const n = Number(m[1]);
  const weekday = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'].indexOf(m[2]);
  if (n > 0) {
    const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lastWeekday = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
  return lastDay - ((lastWeekday - weekday + 7) % 7);
}

/** Every observance's rule, checked against Intl for ten years: the clocks change exactly at the onset it names. */
function expectRulesMatchIntl(zone: string) {
  const vtz = vtimezoneFor(zone, 2026);
  for (const part of vtz.children) {
    const get = (name: string) => part.props.find((p) => p.startsWith(`${name}:`))!.slice(name.length + 1);
    const from = offsetText(get('TZOFFSETFROM'));
    const to = offsetText(get('TZOFFSETTO'));
    const rule = /BYMONTH=(\d+);BYDAY=([-\d]+[A-Z]{2})/.exec(get('RRULE'))!;
    const start = get('DTSTART');
    for (let year = 2026; year <= 2036; year++) {
      const day = ruleDay(year, Number(rule[1]), rule[2]);
      const localAsUtc = Date.UTC(year, Number(rule[1]) - 1, day, Number(start.slice(9, 11)), Number(start.slice(11, 13)));
      const at = localAsUtc - from * 60_000;
      expect(intlOffset(zone, at - 60_000)).toBe(from);
      expect(intlOffset(zone, at)).toBe(to);
    }
  }
}

describe('vtimezoneFor', () => {
  it('writes Chicago as the second Sunday of March and the first of November', () => {
    expect(unfoldIcsLines(serializeIcsDocument(vtimezoneFor('America/Chicago', 2026)))).toEqual([
      'BEGIN:VTIMEZONE',
      'TZID:America/Chicago',
      'BEGIN:DAYLIGHT',
      'DTSTART:20250309T020000',
      'TZOFFSETFROM:-0600',
      'TZOFFSETTO:-0500',
      'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU',
      'END:DAYLIGHT',
      'BEGIN:STANDARD',
      'DTSTART:20251102T020000',
      'TZOFFSETFROM:-0500',
      'TZOFFSETTO:-0600',
      'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
      'END:STANDARD',
      'END:VTIMEZONE',
    ]);
    expectRulesMatchIntl('America/Chicago');
  });

  it('writes Berlin as the last Sundays of March and October', () => {
    const lines = unfoldIcsLines(serializeIcsDocument(vtimezoneFor('Europe/Berlin', 2026)));
    expect(lines).toEqual(expect.arrayContaining([
      'DTSTART:20250330T020000',
      'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
      'DTSTART:20251026T030000',
      'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
      'TZOFFSETTO:+0200',
      'TZOFFSETTO:+0100',
    ]));
    expectRulesMatchIntl('Europe/Berlin');
  });

  it('writes Sydney with daylight saving starting in October and ending in April', () => {
    const vtz = vtimezoneFor('Australia/Sydney', 2026);
    const daylight = vtz.children.find((c) => c.name === 'DAYLIGHT')!;
    const standard = vtz.children.find((c) => c.name === 'STANDARD')!;
    expect(daylight.props).toEqual(['DTSTART:20251005T020000', 'TZOFFSETFROM:+1000', 'TZOFFSETTO:+1100', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=1SU']);
    expect(standard.props).toEqual(['DTSTART:20250406T030000', 'TZOFFSETFROM:+1100', 'TZOFFSETTO:+1000', 'RRULE:FREQ=YEARLY;BYMONTH=4;BYDAY=1SU']);
    expectRulesMatchIntl('Australia/Sydney');
  });

  it('writes Tokyo, which has no daylight saving, as one STANDARD', () => {
    const vtz = vtimezoneFor('Asia/Tokyo', 2026);
    expect(vtz.children).toEqual([{ name: 'STANDARD', props: ['DTSTART:19700101T000000', 'TZOFFSETFROM:+0900', 'TZOFFSETTO:+0900'], children: [] }]);
  });

  it('lists the changes one by one for a zone whose rule is not a plain nth or last weekday', () => {
    // Israel moves on the Friday before the last Sunday of March: the 4th Friday most years, the 5th in 2030.
    const vtz = vtimezoneFor('Asia/Jerusalem', 2026);
    expect(vtz.children.some((c) => c.props.some((p) => p.startsWith('RRULE')))).toBe(false);
    expect(vtz.children.find((c) => c.props.includes('DTSTART:20300329T020000'))?.name).toBe('DAYLIGHT');
  });

  it.each([
    // [zone, the Monday a week before the change, its 9:00 in UTC, the Monday after, its 9:00 in UTC]
    ['America/Chicago', '2026-10-26', '2026-10-26T14:00:00.000Z', '2026-11-02T15:00:00.000Z'],
    ['Europe/Berlin', '2026-10-19', '2026-10-19T07:00:00.000Z', '2026-10-26T08:00:00.000Z'],
    ['Australia/Sydney', '2026-09-28', '2026-09-27T23:00:00.000Z', '2026-10-04T22:00:00.000Z'],
    ['Asia/Tokyo', '2026-10-26', '2026-10-26T00:00:00.000Z', '2026-11-02T00:00:00.000Z'],
  ])('a weekly 9:00 in %s stays at 9:00 across the change', (zone, date, before, after) => {
    const event = normalizeEventDraft(
      { title: 'Swim', date, allDay: false, startTime: '09:00', endTime: '10:00', repeat: { frequency: 'weekly' } },
      { timezone: zone, now: NOW },
    );
    const text = buildICloudEvent(event, { uid: 'swim@homescreens.dev', now: NOW });
    expect(text).toContain(`TZID:${zone}`);
    const starts = read(text, `${date}T00:00:00Z`, '2026-11-08T00:00:00Z', zone).map((e) => e.start);
    expect(starts[0]).toBe(before);
    expect(starts[1]).toBe(after);
  });
});
