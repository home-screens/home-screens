/**
 * A family member's birthday: what a valid one is, when it falls in a given
 * year, how old it makes somebody, and the calendar rows it becomes. Pure, and
 * shared by the hub, the wall, the editor and the phone, so none of them
 * works an age out its own way.
 *
 * A birthday is a month and a day, with the year only when the family gave
 * it: without one it still shows on the calendar, and every age is "not
 * known". Days are the household's days, written `YYYY-MM-DD`; nothing here
 * reads a clock or a time zone except `familyBirthdayEvents`, which is told
 * the household's zone.
 */
import type { CalendarEvent } from '@/types/config';
import type { Birthday, FamilyMember } from '@/types/family';
import { isoDateInTZ, parseDateInTZ } from './timezone';
import { addIsoDays } from './iso-date';

/** The calendar source every family birthday comes from. Fixed, like the public holidays' `holidays`. */
export const FAMILY_BIRTHDAYS_SOURCE_ID = 'family-birthdays';

/** The source's own colour, for the colour key. Each row is drawn in its person's colour. */
export const FAMILY_BIRTHDAYS_COLOR = '#f472b6';

/** The earliest birth year the forms take. */
const BIRTHDAY_MIN_YEAR = 1900;

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const pad = (value: number) => String(value).padStart(2, '0');

/** How many days `month` (1 to 12) can have; February counts its 29th. */
export function daysInBirthdayMonth(month: number): number {
  return DAYS_IN_MONTH[month - 1] ?? 31;
}

/**
 * Whether `value` is a birthday the hub will keep: a real month and day, and
 * a year, when there is one, from 1900 to `thisYear`. February 29 needs a leap
 * year only when a year is given.
 */
export function validBirthday(value: unknown, thisYear: number): value is Birthday {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { month, day, year } = value as Record<string, unknown>;
  if (typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) return false;
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 1 || day > daysInBirthdayMonth(month)) return false;
  if (year === undefined) return true;
  if (typeof year !== 'number' || !Number.isInteger(year) || year < BIRTHDAY_MIN_YEAR || year > thisYear) return false;
  return !(month === 2 && day === 29 && !isLeapYear(year));
}

/** Only the fields a birthday has, so nothing else a caller sent is saved with it. */
export function cleanBirthday(birthday: Birthday): Birthday {
  return { month: birthday.month, day: birthday.day, ...(birthday.year !== undefined ? { year: birthday.year } : {}) };
}

export function sameBirthday(a: Birthday | undefined, b: Birthday | undefined): boolean {
  return a?.month === b?.month && a?.day === b?.day && a?.year === b?.year;
}

/** Whether anybody on the list has a birthday, which is what makes the family a calendar source. */
export function anyFamilyBirthday(members: readonly Pick<FamilyMember, 'birthday'>[] | null | undefined): boolean {
  return !!members?.some((member) => member.birthday);
}

/**
 * The day the birthday falls on in `year`. Somebody born on February 29 has
 * their day on February 28 in a year without one, so it stays in their month.
 */
function birthdayInYear(birthday: Pick<Birthday, 'month' | 'day'>, year: number): string {
  const day = birthday.month === 2 && birthday.day === 29 && !isLeapYear(year) ? 28 : birthday.day;
  return `${year}-${pad(birthday.month)}-${pad(day)}`;
}

export function isBirthdayOn(birthday: Pick<Birthday, 'month' | 'day'>, isoDay: string): boolean {
  return birthdayInYear(birthday, Number(isoDay.slice(0, 4))) === isoDay;
}

/** How old the person is on `isoDay`, or null with no year, or before they were born. */
export function ageOn(birthday: Birthday, isoDay: string): number | null {
  if (birthday.year === undefined) return null;
  const year = Number(isoDay.slice(0, 4));
  const age = year - birthday.year - (birthdayInYear(birthday, year) > isoDay ? 1 : 0);
  return age >= 0 ? age : null;
}

const dayNumber = (isoDay: string) => Date.UTC(Number(isoDay.slice(0, 4)), Number(isoDay.slice(5, 7)) - 1, Number(isoDay.slice(8, 10))) / 86_400_000;

export interface NextBirthday {
  /** The day it falls on, today included. */
  date: string;
  /** Whole days from today; 0 on the day itself. */
  inDays: number;
  /** The age reached that day, or null with no year. */
  turning: number | null;
}

/** The person's next birthday counted from `todayIso`, today's own included. */
export function nextBirthday(birthday: Birthday, todayIso: string): NextBirthday {
  const thisYear = Number(todayIso.slice(0, 4));
  const here = birthdayInYear(birthday, thisYear);
  const date = here >= todayIso ? here : birthdayInYear(birthday, thisYear + 1);
  return {
    date,
    inDays: dayNumber(date) - dayNumber(todayIso),
    turning: birthday.year === undefined ? null : Number(date.slice(0, 4)) - birthday.year,
  };
}

/**
 * The family's birthdays as calendar rows for every day of theirs that
 * touches the window: all-day, named for the person alone (each view adds its
 * own "Birthday" and "turns 8"), in the person's colour. The window's ends
 * are read as the household's days, as the public holidays read them. A year
 * before the person was born has no row, and the day they were born has no
 * age to say.
 */
export function familyBirthdayEvents(
  members: readonly Pick<FamilyMember, 'id' | 'name' | 'color' | 'birthday'>[],
  timeMin: string,
  timeMax: string,
  timezone: string | undefined,
  /** What the calendar is called in the household's language; the phone shows it as it arrives. */
  sourceName = 'Family birthdays',
): CalendarEvent[] {
  const from = parseDateInTZ(timeMin, timezone);
  const to = parseDateInTZ(timeMax, timezone);
  const firstYear = Number(isoDateInTZ(from, timezone).slice(0, 4));
  const lastYear = Number(isoDateInTZ(to, timezone).slice(0, 4));
  const events: CalendarEvent[] = [];
  for (const member of members) {
    const birthday = member.birthday;
    if (!birthday) continue;
    for (let year = firstYear; year <= lastYear; year++) {
      if (birthday.year !== undefined && year < birthday.year) continue;
      const start = birthdayInYear(birthday, year);
      const end = addIsoDays(start, 1);
      // Half-open, so a day is in when any part of it falls inside the window.
      if (!(parseDateInTZ(end, timezone) > from && parseDateInTZ(start, timezone) < to)) continue;
      events.push({
        id: `${FAMILY_BIRTHDAYS_SOURCE_ID}:${member.id}:${year}`,
        title: member.name,
        start,
        end,
        allDay: true,
        calendarColor: member.color,
        sourceColor: FAMILY_BIRTHDAYS_COLOR,
        sourceId: FAMILY_BIRTHDAYS_SOURCE_ID,
        sourceName,
        kind: 'birthday',
        ...(birthday.year !== undefined && year > birthday.year ? { birthYear: birthday.year } : {}),
      });
    }
  }
  return events;
}

/**
 * The birthday a person form holds: the month and day picked, and the year as
 * typed. An empty year is no year; anything else has to be a real birth year
 * for that day, or the form is not ready to save (`null`).
 */
export function birthdayFromForm(
  picked: Pick<Birthday, 'month' | 'day'> | undefined,
  yearText: string,
  thisYear: number,
): Birthday | undefined | null {
  if (!picked) return undefined;
  const text = yearText.trim();
  const birthday: Birthday = { month: picked.month, day: picked.day, ...(text ? { year: /^\d{4}$/.test(text) ? Number(text) : NaN } : {}) };
  return validBirthday(birthday, thisYear) ? birthday : null;
}

/** The form's month and day after `month` is picked (0 for none): the day stays, pulled back into a shorter month. */
export function birthdayWithMonth(before: Pick<Birthday, 'month' | 'day'> | undefined, month: number): Pick<Birthday, 'month' | 'day'> | undefined {
  if (!month) return undefined;
  return { month, day: Math.min(before?.day ?? 1, daysInBirthdayMonth(month)) };
}

/** The twelve months as the language names them, for the form's month list. */
export function birthdayMonthNames(locale: string | undefined): string[] {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' });
  } catch {
    format = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
  }
  return Array.from({ length: 12 }, (_, index) => format.format(new Date(Date.UTC(2024, index, 1))));
}
