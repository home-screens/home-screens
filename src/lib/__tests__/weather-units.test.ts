import { describe, it, expect } from 'vitest';
import { unitsForCountry } from '../weather-units';

describe('unitsForCountry', () => {
  it('reads Fahrenheit in the United States, its territories, Liberia and Myanmar', () => {
    for (const code of ['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'UM', 'LR', 'MM']) {
      expect(unitsForCountry(code)).toBe('imperial');
    }
  });

  it('reads Celsius everywhere else', () => {
    for (const code of ['DK', 'DE', 'GB', 'CA', 'BR', 'NL', 'FR', 'ES', 'AU']) {
      expect(unitsForCountry(code)).toBe('metric');
    }
  });

  it('takes the code in any case', () => {
    expect(unitsForCountry('us')).toBe('imperial');
    expect(unitsForCountry(' dk ')).toBe('metric');
  });

  it('answers nothing when the lookup named no country', () => {
    expect(unitsForCountry(undefined)).toBeNull();
    expect(unitsForCountry(null)).toBeNull();
    expect(unitsForCountry('')).toBeNull();
    expect(unitsForCountry('USA')).toBeNull();
    expect(unitsForCountry(840)).toBeNull();
  });
});
