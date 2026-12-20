import { describe, it, expect } from 'vitest';
import { conditionText } from '../condition-label';
import { lookupKey, type TranslateFn } from '@/i18n';
import daDK from '@/translations/da-DK/weather.json';
import enUS from '@/translations/en-US/weather.json';

const translate = (dictionary: object): TranslateFn =>
  ((key: string) => lookupKey(dictionary as never, key) ?? key) as TranslateFn;

describe('conditionText', () => {
  it('prints a coded source\'s phrase in the household\'s language', () => {
    const cloudy = { description: 'Cloudy', conditionKey: 'cloudy' };
    expect(conditionText(cloudy, translate(daDK))).toBe('Skyet');
    expect(conditionText(cloudy, translate(enUS))).toBe('Cloudy');
  });

  it('prints the words as sent when the source wrote them itself', () => {
    // OpenWeatherMap asked for Danish: already translated, and no key.
    expect(conditionText({ description: 'Overskyet' }, translate(daDK))).toBe('Overskyet');
  });

  it('falls back to the English for a key the dictionary does not have', () => {
    expect(conditionText({ description: 'Raining frogs', conditionKey: 'rainingFrogs' }, translate(daDK))).toBe('Raining frogs');
  });

  it('prints nothing for no entry', () => {
    expect(conditionText(undefined, translate(daDK))).toBe('');
    expect(conditionText({}, translate(daDK))).toBe('');
  });
});
