import type { ModuleSchedule, TimeFormat } from '@/types/config';
import { householdTimeFormat, parseLooseTimeToMinutes } from '@/lib/clock-time';
import { EVERY_DAY, resolveSpanDays } from '@/lib/schedule';
import { isSunTime } from '@/lib/sun-clock';
import type { TranslateFn } from '@/i18n/types';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { formatEventTime } from '@/lib/calendar-utils';

const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [0, 6];

function sameSet(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && b.every((d) => a.includes(d));
}

/**
 * "every day" / "Mon to Fri" / "Sat and Sun" / "Mon, Wed, Fri".
 *
 * The three named shapes read better than a list and are the ones people
 * actually pick; anything else falls back to the short day names joined in
 * week order, using the formatting locale's own abbreviations.
 */
export function formatScheduleDays(
  schedule: ModuleSchedule | undefined,
  t: TranslateFn,
  formattingLocale: string,
): string {
  const days = [...(schedule?.daysOfWeek ?? EVERY_DAY)].sort((a, b) => a - b);
  if (sameSet(days, EVERY_DAY)) return t('scheduleEditor.summary.everyDay');
  if (sameSet(days, WEEKDAYS)) return t('scheduleEditor.summary.weekdays');
  if (sameSet(days, WEEKEND)) return t('scheduleEditor.summary.weekends');
  const names = getLocalizedDayNames(formattingLocale, 'short');
  return days.map((d) => names[d]).join(', ');
}

/**
 * "all day" only when BOTH ends are unset, else "7:00 AM to 9:00 AM",
 * "from 6:00 PM" or "until 9:00 AM".
 *
 * One open end is a real gate, not all day: the matcher fills a missing start
 * with midnight and a missing end with the end of the day, so "From 6:00 PM,
 * Until empty" hides the module for eighteen hours. Saying "all day" there
 * described the opposite of what the display does.
 *
 * A window that closes on a later day says so: "4:00 PM until 8:00 AM the next
 * day", "8:00 AM until 8:00 PM 3 days later". The editor shows this only to
 * screen readers, since the week strip draws the same fact, but the canvas
 * status chips have no strip and rely on it entirely.
 */
export function formatScheduleTime(
  schedule: ModuleSchedule | undefined,
  t: TranslateFn,
  formattingLocale: string,
  timeFormat: TimeFormat | undefined,
): string {
  const start = schedule?.startTime;
  const end = schedule?.endTime;
  const span = resolveSpanDays(schedule);
  // No times is all day: for one day, or for a stretch across days that runs
  // from its first day's midnight to the midnight after its last.
  if (!start && !end) {
    return span === 0 ? t('scheduleEditor.summary.allDay') : t('scheduleEditor.summary.allDaysFor', { count: span + 1 });
  }

  // A one-sided window that stays inside its own day reads best open-ended:
  // "from 6:00 PM" already says it runs to midnight, and "until 9:00 AM" that
  // it starts there.
  // A sun end has sentences of its own: French, Spanish and Portuguese fold
  // the preposition into the sun word's article ("du coucher du soleil",
  // "al amanecer", "ao pôr do sol"), which a clock time never needs.
  if (span === 0 && !end) {
    return t(isSunTime(start) ? 'scheduleEditor.sun.summary.fromOnly' : 'scheduleEditor.summary.fromOnly', {
      start: formatClock(start as string, t, formattingLocale, timeFormat),
    });
  }
  if (span === 0 && !start) {
    return t(isSunTime(end) ? 'scheduleEditor.sun.summary.untilOnly' : 'scheduleEditor.summary.untilOnly', {
      end: formatClock(end as string, t, formattingLocale, timeFormat),
    });
  }

  // Once days are involved the open end has to be named, or the reader cannot
  // tell which midnight it closes on.
  // An end left open on a later day is said as the end of that day: "12:00 AM
  // 7 days later" for a span that closes on Saturday night made a reader count
  // one day too many.
  if (start && !end) {
    const group = isSunTime(start) ? 'scheduleEditor.sun.summary' : 'scheduleEditor.summary';
    const said = { start: formatClock(start, t, formattingLocale, timeFormat) };
    return span === 1 ? t(`${group}.windowToNextDayEnd`, said) : t(`${group}.windowToDayEnd`, { ...said, count: span });
  }

  const parts: Record<string, string | number> = {
    start: formatClock(start ?? '00:00', t, formattingLocale, timeFormat),
    end: formatClock(end ?? '00:00', t, formattingLocale, timeFormat),
  };
  const sun = isSunTime(start)
    ? (isSunTime(end) ? 'sunBoth' : 'sunStart')
    : (isSunTime(end) ? 'sunEnd' : null);
  // Beside a sun word, Spanish puts an article before the clock time that
  // agrees with its hour ("a la 1:00", "a las 16:00"): its sentences are
  // plural forms picked by `count`, the hour the clock end is read out at.
  const clockEnd = sun === 'sunStart' ? end ?? '00:00' : sun === 'sunEnd' ? start ?? '00:00' : null;
  const hour = clockEnd === null ? null : spokenHour(clockEnd, formattingLocale, timeFormat);
  if (hour !== null) parts.count = hour;
  const spanDays = span;
  if (spanDays === 0) {
    return t(sun ? `scheduleEditor.sun.summary.window.${sun}` : 'scheduleEditor.summary.window', parts);
  }
  return t(sun ? `scheduleEditor.sun.summary.windowSpanned.${sun}` : 'scheduleEditor.summary.windowSpanned', {
    ...parts,
    span:
      spanDays === 1
        ? t('scheduleEditor.endsNextDay')
        : t('scheduleEditor.endsDaysLater', { count: spanDays }),
  });
}


/**
 * "07:00" → "7:00 AM" (or "07:00" under a 24-hour household). Delegates to
 * `formatEventTime` (the calendar surfaces' own 12h/24h formatter) so the
 * two never drift and this gets its locale-empty-day-period `.trim()` fix
 * for free.
 */
function formatClock(hhmm: string, t: TranslateFn, formattingLocale: string, timeFormat: TimeFormat | undefined): string {
  // A sun time is said by name, with no article: the clock time it stands for
  // moves every day, and the sun sentences carry the article themselves.
  if (isSunTime(hhmm)) return t(`scheduleEditor.sun.words.${hhmm}`);
  // The same reading the wall gives the window, so the words match what runs.
  const minutes = parseLooseTimeToMinutes(hhmm);
  if (minutes === null) return hhmm;
  const anchor = new Date(2024, 0, 7, 0, minutes);
  return formatEventTime(anchor, householdTimeFormat(timeFormat, formattingLocale), formattingLocale);
}

/** The hour a clock time is read out at: 1 for 1:00 AM and for 13:00 under a 12-hour clock, 13 under a 24-hour one. */
function spokenHour(hhmm: string, formattingLocale: string, timeFormat: TimeFormat | undefined): number | null {
  const minutes = parseLooseTimeToMinutes(hhmm);
  if (minutes === null) return null;
  const hour = Math.floor(minutes / 60) % 24;
  return householdTimeFormat(timeFormat, formattingLocale) === '12h' ? hour % 12 || 12 : hour;
}

export interface ScheduleSummary {
  /** "Mon to Fri, 7:00 AM to 9:00 AM": the chip on the canvas and in the panel. */
  short: string;
  /** The same, as a sentence, honouring `invert`. */
  sentence: string;
}

/**
 * One description of a schedule, shared by the schedule editor's summary line
 * and the status chips on the canvas and in the property panel, so the two
 * can never disagree about what a schedule does.
 */
export function describeSchedule(
  schedule: ModuleSchedule | undefined,
  t: TranslateFn,
  formattingLocale: string,
  timeFormat: TimeFormat | undefined,
  /** `opened`: the schedule of a screen that shows only when opened, which gates opening it, not showing it. */
  wording: 'show' | 'opened' = 'show',
): ScheduleSummary {
  const short = t('scheduleEditor.summary.short', {
    days: formatScheduleDays(schedule, t, formattingLocale),
    time: formatScheduleTime(schedule, t, formattingLocale, timeFormat),
  });
  const key = wording === 'opened'
    ? (schedule?.invert ? 'scheduleEditor.opened.summaryHides' : 'scheduleEditor.opened.summaryShows')
    : (schedule?.invert ? 'scheduleEditor.summary.hides' : 'scheduleEditor.summary.shows');
  return { short, sentence: t(key, { when: short }) };
}
