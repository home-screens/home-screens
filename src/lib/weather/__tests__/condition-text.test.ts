import { describe, it, expect } from 'vitest';
import { conditionFromIcon, sourceLanguage, worded } from '../condition-text';
import { conditionOf } from '../derive';
import { WMO_DESCRIPTIONS } from '../open-meteo';
import { WSYMB2_DESCRIPTIONS } from '../smhi';
import { WEATHER_CODE_DESCRIPTIONS } from '../metoffice';
import { SYMBOL_TO_ICON, symbolDescription } from '../yr';
import enUS from '@/translations/en-US/weather.json';

describe('worded', () => {
  it('sends the English and the key the wall translates it by', () => {
    expect(worded('Light rain showers')).toEqual({ description: 'Light rain showers', conditionKey: 'lightRainShowers' });
    expect(worded('Thunderstorm with slight hail').conditionKey).toBe('thunderstormWithSlightHail');
    expect(worded('Cloudy').conditionKey).toBe('cloudy');
  });

  it('sends the fallback and no key for a code the source list does not know', () => {
    expect(worded(undefined, 'Unknown')).toEqual({ description: 'Unknown' });
    expect(worded('')).toEqual({ description: '' });
  });
});

describe('the weather dictionary and the sources\' own phrases', () => {
  // Every phrase a coded source can send. A phrase added to a source without
  // its dictionary entry would show English on every other household's wall.
  const phrases = [
    ...Object.values(WMO_DESCRIPTIONS),
    ...Object.keys(SYMBOL_TO_ICON).map((symbol) => symbolDescription(symbol)),
    ...Object.values(WSYMB2_DESCRIPTIONS),
    ...Object.values(WEATHER_CODE_DESCRIPTIONS),
  ].filter(Boolean);
  const dictionary: Record<string, string> = enUS.conditionText;

  it('has every phrase, worded in English exactly as the source sends it', () => {
    const wrong = phrases.filter((phrase) => dictionary[worded(phrase).conditionKey!] !== phrase);
    expect(wrong).toEqual([]);
  });

  it('has no entry that no source sends', () => {
    const sent = new Set(phrases.map((phrase) => worded(phrase).conditionKey));
    expect(Object.keys(dictionary).filter((key) => !sent.has(key))).toEqual([]);
  });
});

describe('sourceLanguage', () => {
  it('asks the three sources that take a language, in their own spelling', () => {
    expect(sourceLanguage('openweathermap', 'da-DK')).toBe('da');
    expect(sourceLanguage('openweathermap', 'pt-BR')).toBe('pt_br');
    expect(sourceLanguage('weatherapi', 'pt-BR')).toBe('pt');
    expect(sourceLanguage('pirateweather', 'de-DE')).toBe('de');
  });

  it.each([
    ['it-IT', 'it', 'it', 'it'],
    ['sv-SE', 'sv', 'sv', 'sv'],
    ['pl-PL', 'pl', 'pl', 'pl'],
    // Norwegian is "no" where a source has it, and WeatherAPI does not.
    ['nb-NO', 'no', undefined, 'no'],
    ['no', 'no', undefined, 'no'],
    ['nn-NO', 'no', undefined, 'no'],
  ])('asks for %s as each source spells it', (locale, openWeatherMap, weatherApi, pirateWeather) => {
    expect(sourceLanguage('openweathermap', locale)).toBe(openWeatherMap);
    expect(sourceLanguage('weatherapi', locale)).toBe(weatherApi);
    expect(sourceLanguage('pirateweather', locale)).toBe(pirateWeather);
  });

  it('leaves the request alone for English, an unknown language and a source that takes none', () => {
    expect(sourceLanguage('openweathermap', 'en-US')).toBeUndefined();
    expect(sourceLanguage('openweathermap', undefined)).toBeUndefined();
    expect(sourceLanguage('openweathermap', 'xx-XX')).toBeUndefined();
    expect(sourceLanguage('open-meteo', 'da-DK')).toBeUndefined();
    expect(sourceLanguage('noaa', 'fr-FR')).toBeUndefined();
  });
});

describe('the rule word when the words are not English', () => {
  it('reads the icon', () => {
    expect(conditionFromIcon('cloud-lightning')).toBe('thunderstorm');
    expect(conditionFromIcon('cloud-rain')).toBe('rain');
    expect(conditionFromIcon('cloud-drizzle')).toBe('drizzle');
    expect(conditionFromIcon('snowflake')).toBe('snow');
    expect(conditionFromIcon('cloud-fog')).toBe('fog');
    expect(conditionFromIcon('cloud-moon')).toBe('clouds');
    expect(conditionFromIcon('sun')).toBe('clear');
  });

  it('prefers the word a source sent over reading its translated words', () => {
    // "Skyet" has no English word in it, so reading it would say "clear".
    expect(conditionOf({ description: 'Skyet', condition: 'clouds' })).toBe('clouds');
    expect(conditionOf({ description: 'Light rain' })).toBe('rain');
  });
});
