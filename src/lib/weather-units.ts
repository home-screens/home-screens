export type WeatherUnits = 'metric' | 'imperial';

/**
 * Countries where the forecast is read in Fahrenheit: the United States and
 * its territories, Liberia and Myanmar. Everywhere else reads Celsius.
 */
const FAHRENHEIT_COUNTRIES = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'UM', 'LR', 'MM']);

/**
 * The units a home in this country expects, from the two-letter code a town
 * lookup answers with. Null when the lookup named no country, so the caller
 * leaves the saved units alone.
 */
export function unitsForCountry(countryCode: unknown): WeatherUnits | null {
  if (typeof countryCode !== 'string') return null;
  const code = countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return null;
  return FAHRENHEIT_COUNTRIES.has(code) ? 'imperial' : 'metric';
}
