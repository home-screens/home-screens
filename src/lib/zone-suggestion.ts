import { DAY_MS } from './iso-date';
import { isKnownTimezone, sameTimezone, wallClockMinutes } from './timezone';

/**
 * A zone to offer, or fill in, while the household has none saved, and where
 * it came from, so the Location page can say what it set and why: `place` is
 * the saved town's own zone, `browser` is this browser's clock, used only when
 * the town's zone is not known.
 */
export interface ZoneSuggestion {
  timezone: string;
  source: 'place' | 'browser';
}

/**
 * The saved place's zone first: a parent setting up from a laptop in another
 * zone (travelling, a work machine on UTC) must still get home's clock. This
 * browser's zone is the fallback for a place with no known zone, since whoever
 * sets up is usually at home. Null when neither is a zone this runtime knows.
 */
export function suggestHouseholdZone(
  placeZone: string | null | undefined,
  browserZone: string | null | undefined,
): ZoneSuggestion | null {
  if (placeZone && isKnownTimezone(placeZone)) return { timezone: placeZone, source: 'place' };
  if (browserZone && isKnownTimezone(browserZone)) return { timezone: browserZone, source: 'browser' };
  return null;
}

/**
 * How far `zone`'s wall clock runs ahead of `reference`'s at `at`, in minutes:
 * negative when it is behind, 0 when the two read the same. The Location page
 * uses it to say how wrong the hub's clock is for home ("5 hours ahead of
 * Prior Lake") while no zone is saved. Read from each zone's own wall clock,
 * so DST and 45-minute offsets come out as they are on that day.
 */
export function zoneGapMinutes(zone: string, reference: string, at: Date = new Date()): number {
  return wallClockMinutes(at, zone) - wallClockMinutes(at, reference);
}

/** How often `zonesKeepSameClock` compares the two clocks across the year. */
const SAME_CLOCK_STEP_DAYS = 14;

/**
 * Do two zones read the same wall clock all year from `from` on? Two names
 * for one clock agree (Paris and Berlin, an alias spelling); zones that match
 * only part of the year do not (Phoenix and Denver part ways every summer).
 * The clocks are compared every two weeks for a year, which no daylight-saving
 * season slips between. A zone this runtime does not know never agrees.
 */
export function zonesKeepSameClock(a: string, b: string, from: Date = new Date()): boolean {
  if (!isKnownTimezone(a) || !isKnownTimezone(b)) return false;
  if (sameTimezone(a, b)) return true;
  for (let day = 0; day <= 365; day += SAME_CLOCK_STEP_DAYS) {
    if (zoneGapMinutes(a, b, new Date(from.getTime() + day * DAY_MS)) !== 0) return false;
  }
  return true;
}

