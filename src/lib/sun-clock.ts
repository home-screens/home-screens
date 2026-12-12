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
 * (`rememberHouseholdPlace`), and `schedule.ts` asks `sunMinutesToday`.
 * Nobody having told it is the same as a household with no location: the
 * answer is null and the schedule reads that end as left empty, so a window
 * is wider than meant, never a module that vanished.
 *
 * Today's times stand for every day a window is drawn or judged on. Sunset
 * moves a minute or two a day, and a wall only ever asks about now.
 */

import { sunTimesFor } from '@/lib/weather/sun-times';
import { isoDateInTZ, parseDateInTZ, wallClockParts } from '@/lib/timezone';

export type SunTime = 'sunrise' | 'sunset';

export function isSunTime(value: unknown): value is SunTime {
  return value === 'sunrise' || value === 'sunset';
}

interface Place { latitude: number; longitude: number; timezone?: string }

let place: Place | null = null;
let cached: { key: string; sunrise: number | null; sunset: number | null } | null = null;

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
  cached = null;
}

/**
 * Minutes from midnight, on the household's clock, of today's sunrise or
 * sunset. Null with no place, and on a day the sun does not rise or set
 * (far north in midsummer or midwinter).
 */
export function sunMinutesToday(which: SunTime, now: Date = new Date()): number | null {
  if (!place) return null;
  const today = isoDateInTZ(now, place.timezone);
  const key = `${today}|${place.latitude}|${place.longitude}|${place.timezone ?? ''}`;
  if (cached?.key !== key) {
    // Noon at home: the day SunCalc works out is then home's day in every zone.
    const noon = parseDateInTZ(`${today}T12:00`, place.timezone);
    const sun = sunTimesFor(noon, place.latitude, place.longitude, place.timezone);
    const minute = (at: Date | null) => (at ? wallClockParts(at, place!.timezone).minuteOfDay : null);
    cached = { key, sunrise: minute(sun.sunrise), sunset: minute(sun.sunset) };
  }
  return cached[which];
}
