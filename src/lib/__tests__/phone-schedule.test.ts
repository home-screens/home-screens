/** When a summary and a reminder are due, on the household's clock. */
import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '@/types/config';
import { REMINDER_LATE_MS, SUMMARY_LATE_MS, remindersDue, summaryDue, summaryEarlyMinutes } from '../phone-schedule';
import { parseDateInTZ } from '../timezone';

const ZONE = 'America/Chicago';
const MINUTE = 60_000;
/** The instant the household's clock shows this. */
const wall = (text: string) => parseDateInTZ(text, ZONE).getTime();
const event = (start: string, more: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: `e-${start}`, title: 'Soccer practice', start: new Date(wall(start)).toISOString(), end: new Date(wall(start) + 60 * MINUTE).toISOString(), allDay: false, sourceId: 'school', ...more,
});

describe('a daily summary', () => {
  const morning = { at: '07:00', about: 'today' } as const;

  it('is due from its time, for two hours, and never before', () => {
    expect(summaryDue(morning, wall('2026-12-31T06:59:00'), ZONE, 0)).toBeNull();
    expect(summaryDue(morning, wall('2026-12-31T07:00:00'), ZONE, 0)).toEqual({ date: '2026-12-31', about: '2026-12-31' });
    expect(summaryDue(morning, wall('2026-12-31T07:00:00') + SUMMARY_LATE_MS - 1, ZONE, 0)).not.toBeNull();
    expect(summaryDue(morning, wall('2026-12-31T07:00:00') + SUMMARY_LATE_MS, ZONE, 0)).toBeNull();
    expect(summaryDue(null, wall('2026-12-31T07:00:00'), ZONE, 0)).toBeNull();
  });

  it('comes a few minutes early on a hub that sends early', () => {
    expect(summaryDue(morning, wall('2026-12-31T06:56:00'), ZONE, 4)).not.toBeNull();
    expect(summaryDue(morning, wall('2026-12-31T06:55:00'), ZONE, 4)).toBeNull();
  });

  it('in the evening is about the day after', () => {
    expect(summaryDue({ at: '19:30', about: 'tomorrow' }, wall('2026-12-31T19:30:00'), ZONE, 0)).toEqual({ date: '2026-12-31', about: '2027-01-01' });
  });

  it('asked for late at night is still owed after midnight, for the day it was asked on', () => {
    expect(summaryDue({ at: '23:30', about: 'today' }, wall('2027-01-01T00:20:00'), ZONE, 0)).toEqual({ date: '2026-12-31', about: '2026-12-31' });
  });

  it('comes at seven on both days the clocks change', () => {
    // Clocks go forward on 2026-03-08 and back on 2026-11-01 in Chicago.
    for (const date of ['2026-03-08', '2026-11-01']) {
      expect(summaryDue(morning, wall(`${date}T06:59:00`), ZONE, 0), date).toBeNull();
      expect(summaryDue(morning, wall(`${date}T07:00:00`), ZONE, 0), date).toEqual({ date, about: date });
    }
    // 07:00 is 12:00 UTC in summer time and 13:00 in winter time.
    expect(new Date(wall('2026-03-08T07:00:00')).toISOString()).toBe('2026-03-08T12:00:00.000Z');
    expect(new Date(wall('2026-11-01T07:00:00')).toISOString()).toBe('2026-11-01T13:00:00.000Z');
  });

  it('is sent the same few minutes early by a hub every day, and never more than four', () => {
    const early = summaryEarlyMinutes('0b0b0b0b-0000-4000-8000-000000000001');
    expect(summaryEarlyMinutes('0b0b0b0b-0000-4000-8000-000000000001')).toBe(early);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', null]) {
      expect(summaryEarlyMinutes(id)).toBeGreaterThanOrEqual(0);
      expect(summaryEarlyMinutes(id)).toBeLessThanOrEqual(4);
    }
  });
});

describe('when a reminder is sent', () => {
  const night = { from: '21:00', to: '07:00' };
  /** The first minute a reminder for something at `start` is owed, looking every minute over the two days before. */
  const sentAt = (start: string, minutes: number, quiet: { from: string; to: string } | null) => {
    const phone = { reminders: { minutes, calendarIds: ['school'] }, quiet };
    const from = wall(start) - 48 * 60 * MINUTE;
    for (let now = from; now < wall(start); now += MINUTE) {
      const [due] = remindersDue([event(start)], phone, now, ZONE);
      if (due) return { at: now, shifted: due.shifted };
    }
    return null;
  };

  it('is the minutes before, outside quiet time', () => {
    expect(sentAt('2026-12-31T16:15:00', 45, night)).toEqual({ at: wall('2026-12-31T15:30:00'), shifted: false });
    expect(sentAt('2026-12-31T16:15:00', 45, null)).toEqual({ at: wall('2026-12-31T15:30:00'), shifted: false });
  });

  it('comes five minutes before a quiet time that runs over midnight', () => {
    expect(sentAt('2027-01-01T06:30:00', 45, night)).toEqual({ at: wall('2026-12-31T20:55:00'), shifted: true });
    // Late in the evening, on the same day as the quiet began.
    expect(sentAt('2026-12-31T23:00:00', 30, night)).toEqual({ at: wall('2026-12-31T20:55:00'), shifted: true });
  });

  it('comes before a quiet time in the middle of the day', () => {
    expect(sentAt('2026-12-31T15:00:00', 60, { from: '09:00', to: '17:00' })).toEqual({ at: wall('2026-12-31T08:55:00'), shifted: true });
  });

  it('is at 20:55 on the nights the clocks change too', () => {
    expect(sentAt('2026-03-08T06:30:00', 45, night)?.at).toBe(wall('2026-03-07T20:55:00'));
    expect(sentAt('2026-11-01T06:30:00', 45, night)?.at).toBe(wall('2026-10-31T20:55:00'));
  });
});

describe('the reminders a phone is owed', () => {
  const phone = { reminders: { minutes: 45, calendarIds: ['school'] }, quiet: null };
  const now = wall('2026-12-31T15:30:00');
  const practice = event('2026-12-31T16:15:00', { location: ' Field 3 ' });

  it('is one for an event on a ticked calendar, at its minute and for five minutes after', () => {
    expect(remindersDue([practice], phone, now, ZONE)).toEqual([{ title: 'Soccer practice', place: 'Field 3', start: wall('2026-12-31T16:15:00'), shifted: false }]);
    expect(remindersDue([practice], phone, now - MINUTE, ZONE)).toEqual([]);
    expect(remindersDue([practice], phone, now + REMINDER_LATE_MS - 1, ZONE)).toHaveLength(1);
    expect(remindersDue([practice], phone, now + REMINDER_LATE_MS, ZONE)).toEqual([]);
  });

  it('is none for a calendar that is not ticked, or with reminders off', () => {
    expect(remindersDue([event('2026-12-31T16:15:00', { sourceId: 'work' })], phone, now, ZONE)).toEqual([]);
    expect(remindersDue([practice], { reminders: null, quiet: null }, now, ZONE)).toEqual([]);
    expect(remindersDue([practice], { reminders: { minutes: 45, calendarIds: [] }, quiet: null }, now, ZONE)).toEqual([]);
  });

  it('is none for a day-long event, a birthday or a holiday', () => {
    const allDay = { ...practice, start: '2026-12-31', end: '2027-01-01', allDay: true };
    expect(remindersDue([allDay, { ...practice, kind: 'birthday' as const }, { ...practice, kind: 'holiday' as const }], phone, now, ZONE)).toEqual([]);
  });

  it('is one when the same event is on two ticked calendars', () => {
    const both = { reminders: { minutes: 45, calendarIds: ['school', 'team'] }, quiet: null };
    expect(remindersDue([practice, { ...practice, id: 'other', sourceId: 'team' }], both, now, ZONE)).toHaveLength(1);
  });

  it('is two for two things that start together', () => {
    const fair = event('2026-12-31T16:15:00', { title: 'Science fair setup' });
    expect(remindersDue([practice, fair], phone, now, ZONE).map((due) => due.title)).toEqual(['Soccer practice', 'Science fair setup']);
  });

  it('follows an event that was moved: the old time is not told, the new one is', () => {
    const moved = event('2026-12-31T17:00:00');
    expect(remindersDue([moved], phone, now, ZONE)).toEqual([]);
    expect(remindersDue([moved], phone, wall('2026-12-31T16:15:00'), ZONE)).toHaveLength(1);
  });

  it('is none for an event that is called off, since it is not in the calendars any more', () => {
    expect(remindersDue([], phone, now, ZONE)).toEqual([]);
  });

  it('is none for something that starts in five minutes when the phone asked for 45', () => {
    expect(remindersDue([practice], phone, wall('2026-12-31T16:10:00'), ZONE)).toEqual([]);
  });

  it('is none once it has started', () => {
    expect(remindersDue([practice], { ...phone, reminders: { minutes: 10, calendarIds: ['school'] } }, wall('2026-12-31T16:15:00'), ZONE)).toEqual([]);
  });

  it('comes the evening before for an early start in quiet time', () => {
    const quiet = { ...phone, quiet: { from: '21:00', to: '07:00' } };
    const meet = event('2027-01-01T06:30:00', { title: 'Swim meet' });
    expect(remindersDue([meet], quiet, wall('2026-12-31T20:55:00'), ZONE)).toEqual([{ title: 'Swim meet', place: null, start: wall('2027-01-01T06:30:00'), shifted: true }]);
    expect(remindersDue([meet], quiet, wall('2027-01-01T05:45:00'), ZONE)).toEqual([]);
  });
});
