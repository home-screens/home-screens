import { describe, expect, it } from 'vitest';
import {
  FAMILY_BIRTHDAYS_SOURCE_ID, ageOn, anyFamilyBirthday, birthdayFromForm, birthdayWithMonth,
  familyBirthdayEvents, isBirthdayOn, nextBirthday, validBirthday,
} from '../family-birthdays';

describe('validBirthday', () => {
  it('takes a month and a day, with or without a year', () => {
    expect(validBirthday({ month: 3, day: 14 }, 2026)).toBe(true);
    expect(validBirthday({ month: 3, day: 14, year: 2017 }, 2026)).toBe(true);
  });
  it('refuses a day the month does not have, and a year that cannot be a birth year', () => {
    expect(validBirthday({ month: 4, day: 31 }, 2026)).toBe(false);
    expect(validBirthday({ month: 13, day: 1 }, 2026)).toBe(false);
    expect(validBirthday({ month: 3, day: 1.5 }, 2026)).toBe(false);
    expect(validBirthday({ month: 3, day: 14, year: 2027 }, 2026)).toBe(false);
    expect(validBirthday({ month: 3, day: 14, year: 1899 }, 2026)).toBe(false);
    expect(validBirthday('03-14', 2026)).toBe(false);
    expect(validBirthday(null, 2026)).toBe(false);
  });
  it('takes February 29 with no year or a leap year, and not with any other year', () => {
    expect(validBirthday({ month: 2, day: 29 }, 2026)).toBe(true);
    expect(validBirthday({ month: 2, day: 29, year: 2016 }, 2026)).toBe(true);
    expect(validBirthday({ month: 2, day: 29, year: 2017 }, 2026)).toBe(false);
  });
});

describe('the day and the age', () => {
  it('keeps a February 29 birthday in February in a year without one', () => {
    expect(isBirthdayOn({ month: 2, day: 29 }, '2028-02-29')).toBe(true);
    expect(nextBirthday({ month: 2, day: 29 }, '2027-01-01').date).toBe('2027-02-28');
    expect(isBirthdayOn({ month: 2, day: 29 }, '2027-02-28')).toBe(true);
    expect(isBirthdayOn({ month: 2, day: 29 }, '2028-02-28')).toBe(false);
  });
  it('turns the age over on the day, not before', () => {
    const mia = { month: 6, day: 10, year: 2017 };
    expect(ageOn(mia, '2026-06-09')).toBe(8);
    expect(ageOn(mia, '2026-06-10')).toBe(9);
    expect(ageOn(mia, '2026-12-31')).toBe(9);
  });
  it('knows no age without a year, or before the person was born', () => {
    expect(ageOn({ month: 6, day: 10 }, '2026-06-10')).toBeNull();
    expect(ageOn({ month: 6, day: 10, year: 2026 }, '2026-01-01')).toBeNull();
  });
  it('finds the next birthday, today included, across the new year', () => {
    expect(nextBirthday({ month: 6, day: 10, year: 2017 }, '2026-06-10')).toEqual({ date: '2026-06-10', inDays: 0, turning: 9 });
    expect(nextBirthday({ month: 6, day: 10, year: 2017 }, '2026-06-11')).toEqual({ date: '2027-06-10', inDays: 364, turning: 10 });
    expect(nextBirthday({ month: 1, day: 2 }, '2026-12-25')).toEqual({ date: '2027-01-02', inDays: 8, turning: null });
  });
});

describe('familyBirthdayEvents', () => {
  const mia = { id: 'm', name: 'Mia', color: '#f472b6', birthday: { month: 6, day: 10, year: 2017 } };
  const dad = { id: 'd', name: 'Dad', color: '#60a5fa', birthday: { month: 6, day: 20 } };
  const sam: { id: string; name: string; color: string; birthday?: { month: number; day: number } } = { id: 's', name: 'Sam', color: '#4ade80' };

  it('makes one all-day row per birthday in the window, named for the person, with the year when known', () => {
    const events = familyBirthdayEvents([mia, dad, sam], '2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z', 'UTC');
    expect(events).toEqual([
      expect.objectContaining({ id: `${FAMILY_BIRTHDAYS_SOURCE_ID}:m:2026`, title: 'Mia', start: '2026-06-10', end: '2026-06-11', allDay: true, kind: 'birthday', birthYear: 2017, calendarColor: '#f472b6', sourceId: FAMILY_BIRTHDAYS_SOURCE_ID }),
      expect.objectContaining({ id: `${FAMILY_BIRTHDAYS_SOURCE_ID}:d:2026`, title: 'Dad', start: '2026-06-20', kind: 'birthday' }),
    ]);
    expect(events[1]).not.toHaveProperty('birthYear');
  });
  it('covers every year a long window touches, and no year before the person was born', () => {
    const events = familyBirthdayEvents([mia], '2016-01-01T00:00:00Z', '2019-01-01T00:00:00Z', 'UTC');
    expect(events.map((event) => event.start)).toEqual(['2017-06-10', '2018-06-10']);
    // The day they were born has no age to say.
    expect(events[0]).not.toHaveProperty('birthYear');
    expect(events[1].birthYear).toBe(2017);
  });
  it('reads the window as the household\'s days, wherever the hub\'s clock is', () => {
    // 7 pm on June 10 in Chicago is already June 11 in UTC: the birthday is still today.
    const evening = '2026-06-11T00:00:00Z';
    expect(familyBirthdayEvents([mia], evening, '2026-06-12T05:00:00Z', 'America/Chicago').map((event) => event.start)).toEqual(['2026-06-10']);
    // And on Kiritimati, June 10 began while UTC was still on June 9.
    expect(familyBirthdayEvents([mia], '2026-06-09T10:00:00Z', '2026-06-09T12:00:00Z', 'Pacific/Kiritimati').map((event) => event.start)).toEqual(['2026-06-10']);
  });
  it('names its calendar as it is told to, for the household\'s language', () => {
    const window = ['2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z', 'UTC'] as const;
    expect(familyBirthdayEvents([mia], ...window)[0].sourceName).toBe('Family birthdays');
    expect(familyBirthdayEvents([mia], ...window, 'Geburtstage der Familie')[0].sourceName).toBe('Geburtstage der Familie');
  });
  it('has nothing for a family with no birthdays', () => {
    expect(familyBirthdayEvents([sam], '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z', 'UTC')).toEqual([]);
    expect(anyFamilyBirthday([sam])).toBe(false);
    expect(anyFamilyBirthday([sam, dad])).toBe(true);
    expect(anyFamilyBirthday(null)).toBe(false);
  });
});

describe('the person form', () => {
  it('is no birthday with no month picked, whatever is typed for the year', () => {
    expect(birthdayFromForm(undefined, '2017', 2026)).toBeUndefined();
  });
  it('leaves the year off when none is typed, and takes a real one', () => {
    expect(birthdayFromForm({ month: 6, day: 10 }, ' ', 2026)).toEqual({ month: 6, day: 10 });
    expect(birthdayFromForm({ month: 6, day: 10 }, '2017', 2026)).toEqual({ month: 6, day: 10, year: 2017 });
  });
  it('is not ready while the year is half typed or cannot be right', () => {
    expect(birthdayFromForm({ month: 6, day: 10 }, '20', 2026)).toBeNull();
    expect(birthdayFromForm({ month: 6, day: 10 }, 'abcd', 2026)).toBeNull();
    expect(birthdayFromForm({ month: 6, day: 10 }, '2030', 2026)).toBeNull();
    expect(birthdayFromForm({ month: 2, day: 29 }, '2017', 2026)).toBeNull();
  });
  it('keeps the day when the month changes, pulled back into a shorter month', () => {
    expect(birthdayWithMonth({ month: 1, day: 31 }, 4)).toEqual({ month: 4, day: 30 });
    expect(birthdayWithMonth(undefined, 4)).toEqual({ month: 4, day: 1 });
    expect(birthdayWithMonth({ month: 1, day: 31 }, 0)).toBeUndefined();
  });
});
