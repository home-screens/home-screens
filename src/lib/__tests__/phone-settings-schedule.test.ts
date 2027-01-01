/** What a phone may ask for about its daily summary and its event reminders. */
import { describe, expect, it } from 'vitest';
import type { PhoneEntry } from '../phone-keys-file';
import { phoneChangeFrom, refuseBeyondKidView } from '../phone-settings';

const before = { choices: { rewards: false, allDone: false, notes: false, timers: false } } as PhoneEntry;
const calendars = new Set(['school', 'team']);
const change = (body: unknown) => phoneChangeFrom(body, before, new Set(), calendars);
const refused = (body: unknown) => {
  try { change(body); } catch (error) { return (error as { code?: string }).code; }
  return null;
};

describe('the daily summary', () => {
  it('takes a time and a day, and null for off', () => {
    expect(change({ summary: { at: '07:00', about: 'today' } })).toEqual({ summary: { at: '07:00', about: 'today' } });
    expect(change({ summary: { at: '19:30', about: 'tomorrow', more: 1 } })).toEqual({ summary: { at: '19:30', about: 'tomorrow' } });
    expect(change({ summary: null })).toEqual({ summary: null });
  });

  it.each([{ at: '7:00', about: 'today' }, { at: '24:00', about: 'today' }, { at: '07:00', about: 'both' }, { at: '07:00' }, 'on', true])('refuses %j', (summary) => {
    expect(refused({ summary })).toBe('phone.badRequest');
  });

  it('stays as it is when it is not named', () => {
    expect(change({ name: 'Dana' })).toEqual({ name: 'Dana' });
  });
});

describe('event reminders', () => {
  it('take how long before and the calendars, and null for off', () => {
    expect(change({ reminders: { minutes: 45, calendarIds: ['school', 'team'] } })).toEqual({ reminders: { minutes: 45, calendarIds: ['school', 'team'] } });
    expect(change({ reminders: null })).toEqual({ reminders: null });
  });

  it('leave out a calendar that is gone, and one named twice', () => {
    expect(change({ reminders: { minutes: 10, calendarIds: ['school', 'gone', 'school'] } })).toEqual({ reminders: { minutes: 10, calendarIds: ['school'] } });
  });

  it.each([{ minutes: 20, calendarIds: [] }, { minutes: '45', calendarIds: [] }, { minutes: 45 }, { minutes: 45, calendarIds: [1] }, { minutes: 45, calendarIds: Array(101).fill('school') }, 'on'])('refuses %j', (reminders) => {
    expect(refused({ reminders })).toBe('phone.badRequest');
  });
});

describe('a phone in kid view', () => {
  it('may not ask for either', () => {
    expect(() => refuseBeyondKidView({ summary: { at: '07:00', about: 'today' } })).toThrow();
    expect(() => refuseBeyondKidView({ reminders: { minutes: 45, calendarIds: [] } })).toThrow();
    expect(() => refuseBeyondKidView({ summary: null })).toThrow();
    expect(() => refuseBeyondKidView({ quiet: null, choices: { timers: true } })).not.toThrow();
  });
});
