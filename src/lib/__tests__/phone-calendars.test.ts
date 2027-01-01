/** The calendars a phone may pick from for its reminders. */
import { describe, expect, it } from 'vitest';
import { phoneCalendars } from '../phone-calendars';

const settings = {
  googleCalendarIds: ['dana@example.com', 'c_abc@group.calendar.google.com'],
  icalSources: [
    { id: 'school', type: 'ical' as const, name: 'Lincoln Elementary', url: 'https://example.com/secret-token.ics', color: '#60a5fa', enabled: true },
    { id: 'old', type: 'ical' as const, name: 'Last year', url: 'https://example.com/old.ics', color: '#000000', enabled: false },
  ],
  icloudSources: [
    { id: 'alex', accountId: 'a', kind: 'calendar' as const, url: 'https://caldav.example/alex', name: 'Alex', color: '#fb923c', enabled: true },
    { id: 'bdays', accountId: 'a', kind: 'birthdays' as const, url: '', name: 'Birthdays', color: '#fb923c', enabled: true },
  ],
  calendarOverrides: { 'c_abc@group.calendar.google.com': { name: 'Family' } },
};

describe('the calendars a phone may be reminded about', () => {
  it('are the ones the household shows, a linked one ticked and the others not', () => {
    expect(phoneCalendars(settings, null)).toEqual([
      { id: 'school', name: 'Lincoln Elementary', color: '#60a5fa', suggested: true },
      { id: 'dana@example.com', name: 'dana', color: expect.stringMatching(/^#/), suggested: false },
      { id: 'c_abc@group.calendar.google.com', name: 'Family', color: expect.stringMatching(/^#/), suggested: false },
      { id: 'alex', name: 'Alex', color: '#fb923c', suggested: false },
    ]);
  });

  it('never carry an address', () => {
    expect(JSON.stringify(phoneCalendars(settings, null))).not.toMatch(/https?:|secret-token|caldav/);
  });

  it('take Google\'s own name and colour from what was last read', () => {
    const read = {
      events: [{ id: 'e', title: 'Work', start: '2026-12-31T10:00:00Z', end: '2026-12-31T11:00:00Z', allDay: false, sourceId: 'dana@example.com', sourceName: 'Dana work', calendarColor: '#a78bfa' }],
      sourceStatus: [],
    };
    expect(phoneCalendars(settings, read)[1]).toEqual({ id: 'dana@example.com', name: 'Dana work', color: '#a78bfa', suggested: false });
  });

  it('are none for a household with no calendars', () => {
    expect(phoneCalendars(undefined, null)).toEqual([]);
    expect(phoneCalendars({}, null)).toEqual([]);
  });
});
