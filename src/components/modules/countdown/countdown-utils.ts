import { parseDateInTZ } from '@/lib/timezone';
import { PRECISION_UNITS, type Unit, type UnitValue } from '@/lib/duration-format';
import type { CountdownEvent, CountdownPrecision } from '@/types/config';
import type { TimeRemaining, ProcessedEvent } from './types';

export function getTimeRemaining(targetDate: string, timezone?: string, now: Date = new Date()): TimeRemaining {
  const diff = parseDateInTZ(targetDate, timezone).getTime() - now.getTime();
  const absDiff = Math.abs(diff);
  const past = diff < 0;

  const days = Math.floor(absDiff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((absDiff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((absDiff % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((absDiff % (1000 * 60)) / 1000);

  return { days, hours, minutes, seconds, past, totalMs: diff };
}

export function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** How often the countdown must tick: every second only when its unit set shows seconds. */
export function countdownTickMs(precision: CountdownPrecision): number {
  const showsSeconds = precision === 'auto' || PRECISION_UNITS[precision].includes('seconds');
  return showsSeconds ? 1000 : 60_000;
}

/**
 * Pick which units a countdown shows, for the text-format views.
 *
 * `'auto'` is Countdown's own rule, not Elapsed's: days appear only when
 * there's at least a full day left, but hours/minutes/seconds are always
 * shown (a countdown keeps ticking seconds no matter how far off the event
 * is). The four fixed precisions map their unit set unconditionally, zero
 * values included.
 */
export function selectCountdownUnits(time: TimeRemaining, precision: CountdownPrecision): UnitValue[] {
  const values: Record<Unit, number> = {
    days: time.days,
    hours: time.hours,
    minutes: time.minutes,
    seconds: time.seconds,
  };

  if (precision !== 'auto') {
    return PRECISION_UNITS[precision].map((unit) => ({ unit, value: values[unit] }));
  }

  const included: UnitValue[] = [];
  if (time.days > 0) included.push({ unit: 'days', value: time.days });
  included.push({ unit: 'hours', value: time.hours });
  included.push({ unit: 'minutes', value: time.minutes });
  included.push({ unit: 'seconds', value: time.seconds });
  return included;
}

/**
 * For recurring yearly events, resolve the date to the next occurrence.
 * If the stored month/day has already passed this year, advance to next year.
 * Resolution is at render time: the stored date is never mutated.
 *
 * We parse month/day/time directly from the stored date string (not from a
 * Date object) to avoid timezone-dependent extraction. The string contains the
 * user's intended calendar values; timezone only matters for the "has it
 * passed" check, which getTimeRemaining handles via parseDateInTZ.
 *
 * When `stayUntilEndOfDay` is true and today's calendar date in the configured
 * timezone matches the recurring event's month/day, we keep this year's date
 * even after the moment has passed, so the event stays visible through the
 * rest of the day instead of jumping forward to next year.
 */
export function resolveEventDate(
  event: CountdownEvent,
  timezone?: string,
  stayUntilEndOfDay = false,
  now: Date = new Date(),
): string {
  if (event.recurring !== 'yearly') return event.date;

  // Extract month/day/time from the stored string (e.g. "2025-12-25T00:00")
  const match = event.date.match(/(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!match) return event.date;

  const month = parseInt(match[2], 10); // 1-12
  const day = parseInt(match[3], 10);
  const hours = parseInt(match[4] ?? '0', 10);
  const minutes = parseInt(match[5] ?? '0', 10);

  // Determine the current year in the configured timezone
  const currentYear = getDatePartsInTZ(now, timezone).year;

  // Build candidate date for this year and check if it's still upcoming
  const thisYearStr = formatDateStr(currentYear, month, day, hours, minutes);
  const thisYearMs = parseDateInTZ(thisYearStr, timezone).getTime();
  if (thisYearMs >= now.getTime()) {
    return thisYearStr;
  }

  // Already passed this year, but if it's still the same calendar day in the
  // configured timezone and the user opted into "stay until end of day", keep it.
  if (stayUntilEndOfDay) {
    const today = getDatePartsInTZ(now, timezone);
    if (today.month === month && today.day === day) {
      return thisYearStr;
    }
  }

  // Otherwise advance to next year
  return formatDateStr(currentYear + 1, month, day, hours, minutes);
}

/** Extract calendar year/month/day for a Date as observed in `timezone`. */
function getDatePartsInTZ(date: Date, timezone?: string): { year: number; month: number; day: number } {
  const options: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric' };
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone });
  } catch {
    // An unknown zone reads the machine's own day rather than failing the module.
    formatter = new Intl.DateTimeFormat('en-US', options);
  }
  const parts = formatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/** True if the YYYY-MM-DD prefix of `targetDate` matches today's date in `timezone`. */
function isSameLocalDay(targetDate: string, timezone: string | undefined, now: Date): boolean {
  const m = targetDate.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  const today = getDatePartsInTZ(now, timezone);
  return (
    today.year === parseInt(m[1], 10) &&
    today.month === parseInt(m[2], 10) &&
    today.day === parseInt(m[3], 10)
  );
}

function formatDateStr(year: number, month: number, day: number, hours: number, minutes: number): string {
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  const h = String(hours).padStart(2, '0');
  const min = String(minutes).padStart(2, '0');
  return `${year}-${m}-${d}T${h}:${min}`;
}

export function processEvents(
  events: CountdownEvent[],
  showPastEvents: boolean,
  timezone?: string,
  stayUntilEndOfDay = false,
  now: Date = new Date(),
): ProcessedEvent[] {
  return events
    .map((event) => {
      const resolved = resolveEventDate(event, timezone, stayUntilEndOfDay, now);
      const time = getTimeRemaining(resolved, timezone, now);
      const stayingForToday = stayUntilEndOfDay && time.past && isSameLocalDay(resolved, timezone, now);
      return { ...event, time, stayingForToday };
    })
    .filter((event) => showPastEvents || !event.time.past || event.stayingForToday)
    .sort((a, b) => {
      // Today-but-passed events sort first: they're the most relevant thing on screen the day-of.
      if (a.stayingForToday !== b.stayingForToday) return a.stayingForToday ? -1 : 1;
      if (a.time.past !== b.time.past) return a.time.past ? 1 : -1;
      return a.time.totalMs - b.time.totalMs;
    });
}

/**
 * How many events the All view keeps once even its smallest type cannot fit
 * the list: the ones that end within `room` (the list's height less a line
 * for "+N more"), given each event's bottom edge measured from the top of the
 * list. Always at least one, and always fewer than `shown` now, so a list
 * that still overflows keeps giving up events until it fits.
 */
export function countdownEventsThatFit(rowBottoms: readonly number[], room: number, shown: number): number {
  let fit = 0;
  while (fit < rowBottoms.length && rowBottoms[fit] <= room) fit += 1;
  return Math.max(1, Math.min(fit, shown - 1));
}

/**
 * Whether the All view, cut to its one remaining event, still runs that
 * event into the line for "+N more" (its bottom edge past `room`). The list
 * closes up then so the line stays readable: a picture behind the event
 * gives up the room it keeps around the timer, and the line its gap. Once
 * closed up for a list and box it stays closed up: opening it again would
 * push the line out again.
 */
export function countdownListCrowded(rowBottoms: readonly number[], room: number, count: number, wasCrowded: boolean): boolean {
  return wasCrowded || (count === 1 && rowBottoms.length > 0 && rowBottoms[0] > room);
}

export type CountdownPicturePlacement = 'none' | 'card' | 'screen';

/**
 * Where an event's picture goes now. Only the next event's is consulted.
 *
 * The window is measured with the Days card's own figure (`time.days`, from
 * the absolute distance), so the picture takes over the moment that card
 * first reads N, and an event that is today or has passed stays inside its
 * window for N days before going back behind the countdown.
 */
export function countdownPicturePlacement(event: ProcessedEvent | undefined): CountdownPicturePlacement {
  if (!event?.backgroundImage) return 'none';
  if (event.backgroundFullscreen === false) return 'card';
  const days = event.backgroundFullscreenFromDays;
  if (typeof days !== 'number' || !Number.isFinite(days) || days <= 0) return 'screen';
  return event.time.days <= days ? 'screen' : 'card';
}
