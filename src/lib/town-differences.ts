import { isKnownTimezone } from './timezone';
import { unitsForCountry, type WeatherUnits } from './weather-units';
import { zonesKeepSameClock } from './zone-suggestion';

/** What a town lookup answered about the place, as it came back. */
export interface FoundTown {
  timezone: unknown;
  countryCode: unknown;
}

/** What the home has saved now. An empty zone means none is picked yet. */
export interface SavedTownSettings {
  timezone: string;
  units: string;
}

/**
 * Where a looked-up town disagrees with what the home has saved: the town's
 * own zone when it keeps a different clock, and its country's usual units
 * when they are not the saved ones. Each is null when there is nothing to
 * offer for it.
 */
export interface TownDifferences {
  timezone: string | null;
  units: WeatherUnits | null;
}

/**
 * A home's first town fills its zone and units (`suggestHouseholdZone`,
 * `unitsForCountry`). Every later town changes neither by itself, so a parent
 * who corrects a wrong first town ("London", then "London, Ontario") is told
 * what still belongs to the old one and offered the new town's values.
 *
 * Only a real difference counts. Two zone names for one clock (Paris and
 * Berlin) are not one, since the screens already show the right time. With no
 * zone saved there is nothing to compare: the page already asks for one. A
 * lookup that named no zone or no country leaves that half alone.
 */
export function townDifferences(
  town: FoundTown,
  saved: SavedTownSettings,
  at: Date = new Date(),
): TownDifferences {
  const townZone = typeof town.timezone === 'string' && isKnownTimezone(town.timezone) ? town.timezone : null;
  const savedZone = saved.timezone.trim();
  const timezone = townZone && savedZone !== '' && !zonesKeepSameClock(townZone, savedZone, at) ? townZone : null;
  const townUnits = unitsForCountry(town.countryCode);
  const units = townUnits && townUnits !== saved.units ? townUnits : null;
  return { timezone, units };
}
