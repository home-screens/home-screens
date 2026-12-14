import { describe, it, expect } from 'vitest';
import { timezoneLabel } from '@/lib/timezone';

/**
 * A zone in the household's language. Intl (CLDR) gives a city's own name in
 * a language only where the city's country has several zones; a country with
 * one zone is named after the country, which cannot stand where a sentence
 * puts a city, so those keep the picker's English label.
 */
describe('timezoneLabel', () => {
  it('keeps the picker words in English, or with no language given', () => {
    expect(timezoneLabel('Australia/Sydney')).toBe('Sydney');
    expect(timezoneLabel('Australia/Sydney', 'en-US')).toBe('Sydney');
    expect(timezoneLabel('Asia/Kolkata', 'en-GB')).toBe('Mumbai');
    expect(timezoneLabel('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
  });

  it('names a city the way the language does where the platform does', () => {
    expect(timezoneLabel('Australia/Sydney', 'es-ES')).toBe('Sídney');
    expect(timezoneLabel('America/New_York', 'es-ES')).toBe('Nueva York');
    expect(timezoneLabel('Europe/Moscow', 'fr-FR')).toBe('Moscou');
    expect(timezoneLabel('America/Mexico_City', 'de-DE')).toBe('Mexiko-Stadt');
  });

  it('keeps a city the language writes the same way', () => {
    expect(timezoneLabel('America/Chicago', 'fr-FR')).toBe('Chicago');
    expect(timezoneLabel('Australia/Melbourne', 'nl-NL')).toBe('Melbourne');
  });

  it('keeps the label where the platform names the country instead of the city', () => {
    // "heure : Royaume-Uni" and "hora de Reino Unido" name the country.
    expect(timezoneLabel('Europe/London', 'fr-FR')).toBe('London');
    expect(timezoneLabel('Europe/Paris', 'es-ES')).toBe('Paris');
    expect(timezoneLabel('Asia/Kolkata', 'de-DE')).toBe('Mumbai');
  });

  it('keeps zones that are not places, and ids the platform does not know', () => {
    expect(timezoneLabel('UTC', 'de-DE')).toBe('UTC');
    expect(timezoneLabel('Etc/GMT+5', 'fr-FR')).toBe('GMT+5');
    expect(timezoneLabel('Nowhere/Made_Up', 'es-ES')).toBe('Made Up');
  });
});
