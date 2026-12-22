import type { WeatherCondition } from '../event-bus';
import type { WeatherProviderId } from '../weather-providers';

/**
 * The words for the sky ("Light rain showers") in the household's language.
 *
 * Every source used to send those words in English and the wall printed them
 * as they came. Two rules replace that:
 *
 *  - A source that reports a code (Open-Meteo, Yr, SMHI, the Met Office) has a
 *    closed list of English phrases, written in its own file. Each phrase is
 *    also a key under `conditionText` in the weather dictionary, sent beside
 *    the English as `conditionKey`, and the wall prints the translation.
 *  - A source that writes its own words (OpenWeatherMap, WeatherAPI, Pirate
 *    Weather) is asked for the household's language, so `description` arrives
 *    translated and carries no key.
 *
 * NOAA and Environment Canada write free English text and stay as they are.
 */

/** "Light rain showers" as its dictionary key, `lightRainShowers`. */
function conditionKey(english: string): string {
  return english
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
    .map((word, i) => (i === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()))
    .join('');
}

/**
 * A phrase from a source's own list as the fields an entry carries: the
 * English, and the key the wall translates. With no phrase (a code the list
 * does not know) the entry gets `fallback` and no key.
 */
export function worded(english: string | undefined, fallback = ''): { description: string; conditionKey?: string } {
  return english ? { description: english, conditionKey: conditionKey(english) } : { description: fallback };
}

/**
 * The language code each source takes for the languages Home Screens ships.
 * Norwegian is "no" at the two sources that have it, and WeatherAPI has none.
 * A household set to plain "no" or to Nynorsk reads Bokmål on the wall, so it
 * is asked for here the same way.
 */
const NORWEGIAN = { nb: 'no', no: 'no', nn: 'no' };
const SOURCE_LANGUAGES: Partial<Record<WeatherProviderId, Record<string, string>>> = {
  openweathermap: { da: 'da', de: 'de', es: 'es', fr: 'fr', it: 'it', nl: 'nl', pl: 'pl', pt: 'pt_br', sv: 'sv', ...NORWEGIAN },
  weatherapi: { da: 'da', de: 'de', es: 'es', fr: 'fr', it: 'it', nl: 'nl', pl: 'pl', pt: 'pt', sv: 'sv' },
  pirateweather: { da: 'da', de: 'de', es: 'es', fr: 'fr', it: 'it', nl: 'nl', pl: 'pl', pt: 'pt', sv: 'sv', ...NORWEGIAN },
};

/**
 * What to ask a source for so its words come in the household's language, or
 * undefined to leave the request as it is: an English household, a source
 * that takes no language, or a language it is not known to have.
 */
export function sourceLanguage(provider: string, locale: string | undefined): string | undefined {
  const language = locale?.split('-')[0]?.toLowerCase();
  if (!language || language === 'en') return undefined;
  return SOURCE_LANGUAGES[provider as WeatherProviderId]?.[language];
}

/**
 * The sky as one of the words rules are written against, read from the icon.
 * For a source whose words are not English, where reading the words would
 * call every sky clear.
 */
export function conditionFromIcon(icon: string): WeatherCondition {
  switch (icon) {
    case 'cloud-lightning': return 'thunderstorm';
    case 'cloud-drizzle': return 'drizzle';
    case 'cloud-rain': return 'rain';
    case 'snowflake':
    case 'cloud-hail': return 'snow';
    case 'cloud-fog': return 'fog';
    case 'cloud':
    case 'cloud-sun':
    case 'cloud-moon': return 'clouds';
    default: return 'clear';
  }
}
