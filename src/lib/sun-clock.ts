/**
 * Sunrise and sunset as times a schedule can name. A window's From or Until
 * is either a clock time (`17:30`) or one of the words here, and the word
 * stands for that moment today at the household's place, on the household's
 * clock.
 *
 * Schedules are judged in a dozen places (the wall's renderer and rotator,
 * the editor's canvas, chips and week strip, one route on the hub), all
 * through the same few functions in `schedule.ts`, none of which is handed
 * the settings. So the place is told here once by whoever holds the settings
 * (`rememberHouseholdPlace`), and `schedule.ts` asks `sunToday` and
 * `sunThroughTheYear`. Nobody having told it is the same as a household with
 * no location: the answer is null and the schedule reads that end as left
 * empty, so a window is wider than meant, never a module that vanished.
 *
 * Today's times stand for every day a window is drawn or judged on. Sunset
 * moves a minute or two a day, and a wall only ever asks about now. The year
 * at home is for the questions today cannot answer: whether a window runs
 * past midnight, which must not change with the season, and whether a window
 * empty today shows on any day at all.
 */

import { sunriseAndSunset } from '@/lib/weather/sun-times';
import { isoDateInTZ, parseDateInTZ, wallClockParts } from '@/lib/timezone';
import { DAY_MS } from '@/lib/iso-date';

export type SunTime = 'sunrise' | 'sunset';

export function isSunTime(value: unknown): value is SunTime {
  return value === 'sunrise' || value === 'sunset';
}

const MINUTES_PER_DAY = 24 * 60;

/**
 * One day's sunrise and sunset at home, in minutes from that day's midnight.
 * Far north in early summer the sun sets just after midnight; that is still
 * the evening's sunset running late, so it counts past the end of its day
 * (1440 and up), never at the start of it. Both null on a day the sun does
 * not rise or set.
 */
export interface SunDay {
  sunrise: number | null;
  sunset: number | null;
}

/** The earliest and the latest a sun time falls at home through a year, as in `SunDay`. */
export interface SunStretch {
  earliest: number;
  latest: number;
}

export interface SunYear {
  /** Every day of the household's calendar year, 1 January first. */
  days: SunDay[];
  /** Null only where the sun never rises in the year. */
  sunrise: SunStretch | null;
  sunset: SunStretch | null;
}

interface Place { latitude: number; longitude: number; timezone?: string }

let place: Place | null = null;
let cachedDay: { key: string; day: SunDay } | null = null;
let cachedYear: { key: string; year: SunYear } | null = null;

/**
 * Whether the household has said where it is. A new install sits at 0, 0
 * (`DEFAULT_CONFIG`), a spot in the ocean that no home is at.
 */
export function hasHouseholdPlace(settings: { latitude?: number; longitude?: number } | null | undefined): boolean {
  const { latitude, longitude } = settings ?? {};
  return typeof latitude === 'number' && typeof longitude === 'number'
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && !(latitude === 0 && longitude === 0);
}

/** Tell the schedules where home is. Safe to call on every render or request. */
export function rememberHouseholdPlace(settings: { latitude?: number; longitude?: number; timezone?: string } | null | undefined): void {
  const next = hasHouseholdPlace(settings)
    ? { latitude: settings!.latitude!, longitude: settings!.longitude!, timezone: settings!.timezone || undefined }
    : null;
  if (next?.latitude === place?.latitude && next?.longitude === place?.longitude && next?.timezone === place?.timezone) return;
  place = next;
  cachedDay = null;
  cachedYear = null;
}

function placeKey(at: Place): string {
  return `${at.latitude}|${at.longitude}|${at.timezone ?? ''}`;
}

/** `isoDate`'s sunrise and sunset at `at`, as `SunDay` counts them. */
function sunDayOn(isoDate: string, at: Place): SunDay {
  // Noon at home: the day SunCalc works out is then home's day in every zone.
  const noon = parseDateInTZ(`${isoDate}T12:00`, at.timezone);
  const sun = sunriseAndSunset(noon, at.latitude, at.longitude);
  const minutes = (event: Date | null): number | null => {
    if (!event) return null;
    const clock = wallClockParts(event, at.timezone);
    if (clock.isoDate > isoDate) return clock.minuteOfDay + MINUTES_PER_DAY;
    // A sunrise in the last minutes of the night before, the day before the
    // midnight sun begins, opens the day at its midnight.
    if (clock.isoDate < isoDate) return 0;
    return clock.minuteOfDay;
  };
  return { sunrise: minutes(sun.sunrise), sunset: minutes(sun.sunset) };
}

/** Today's sunrise and sunset at home (see `SunDay`); null with no place. */
export function sunToday(now: Date = new Date()): SunDay | null {
  if (!place) return null;
  const today = isoDateInTZ(now, place.timezone);
  const key = `${today}|${placeKey(place)}`;
  if (cachedDay?.key !== key) cachedDay = { key, day: sunDayOn(today, place) };
  return cachedDay.day;
}

/**
 * The clock time, minutes from midnight on the household's clock, of today's
 * sunrise or sunset. Null with no place, and on a day the sun does not rise
 * or set (far north in midsummer or midwinter).
 */
export function sunMinutesToday(which: SunTime, now: Date = new Date()): number | null {
  const minutes = sunToday(now)?.[which] ?? null;
  return minutes === null ? null : minutes % MINUTES_PER_DAY;
}

function stretchOf(days: SunDay[], which: SunTime): SunStretch | null {
  let stretch: SunStretch | null = null;
  for (const day of days) {
    const minutes = day[which];
    if (minutes === null) continue;
    if (!stretch) stretch = { earliest: minutes, latest: minutes };
    else {
      if (minutes < stretch.earliest) stretch.earliest = minutes;
      if (minutes > stretch.latest) stretch.latest = minutes;
    }
  }
  return stretch;
}

/**
 * Every day's sunrise and sunset at home through this year, and where each
 * falls at its earliest and latest. Null with no place. Worked out once per
 * place and year: a year is a few milliseconds of sums.
 */
export function sunThroughTheYear(now: Date = new Date()): SunYear | null {
  if (!place) return null;
  const year = isoDateInTZ(now, place.timezone).slice(0, 4);
  const key = `${year}|${placeKey(place)}`;
  if (cachedYear?.key !== key) {
    const days: SunDay[] = [];
    for (let noon = Date.UTC(Number(year), 0, 1, 12); ; noon += DAY_MS) {
      const isoDate = new Date(noon).toISOString().slice(0, 10);
      if (!isoDate.startsWith(year)) break;
      days.push(sunDayOn(isoDate, place));
    }
    cachedYear = { key, year: { days, sunrise: stretchOf(days, 'sunrise'), sunset: stretchOf(days, 'sunset') } };
  }
  return cachedYear.year;
}
