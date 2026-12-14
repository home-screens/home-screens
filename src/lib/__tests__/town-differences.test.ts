import { describe, it, expect } from 'vitest';
import { townDifferences } from '../town-differences';

// A winter day, when Phoenix and Denver read the same clock.
const at = new Date('2026-12-13T18:00:00Z');

describe('townDifferences', () => {
  it("offers the right town's zone after a wrong London", () => {
    // "London" saved London time; London, Ontario is on Toronto time. Both use °C.
    expect(townDifferences(
      { timezone: 'America/Toronto', countryCode: 'CA' },
      { timezone: 'Europe/London', units: 'metric' },
      at,
    )).toEqual({ timezone: 'America/Toronto', units: null });
  });

  it('offers both the zone and the units after a wrong Richmond', () => {
    // "Richmond" found Virginia (New York time, °F); "Richmond, London" is in England.
    expect(townDifferences(
      { timezone: 'Europe/London', countryCode: 'GB' },
      { timezone: 'America/New_York', units: 'imperial' },
      at,
    )).toEqual({ timezone: 'Europe/London', units: 'metric' });
  });

  it('offers both after a move from Boulder to München', () => {
    expect(townDifferences(
      { timezone: 'Europe/Berlin', countryCode: 'DE' },
      { timezone: 'America/Denver', units: 'imperial' },
      at,
    )).toEqual({ timezone: 'Europe/Berlin', units: 'metric' });
  });

  it('says nothing when the town matches what is saved', () => {
    expect(townDifferences(
      { timezone: 'America/Chicago', countryCode: 'US' },
      { timezone: 'America/Chicago', units: 'imperial' },
      at,
    )).toEqual({ timezone: null, units: null });
  });

  it('counts a zone that keeps the same clock all year as the same', () => {
    // Paris on Berlin time shows the right time every day.
    expect(townDifferences(
      { timezone: 'Europe/Paris', countryCode: 'FR' },
      { timezone: 'Europe/Berlin', units: 'metric' },
      at,
    ).timezone).toBeNull();
    // An alias spelling of the saved zone.
    expect(townDifferences(
      { timezone: 'Asia/Kolkata', countryCode: 'IN' },
      { timezone: 'Asia/Calcutta', units: 'metric' },
      at,
    ).timezone).toBeNull();
  });

  it('counts a zone that matches only part of the year as different', () => {
    // The same clock in December, an hour apart from March to November.
    expect(townDifferences(
      { timezone: 'America/Phoenix', countryCode: 'US' },
      { timezone: 'America/Denver', units: 'imperial' },
      at,
    ).timezone).toBe('America/Phoenix');
  });

  it('leaves the zone to the unset notice while none is saved', () => {
    expect(townDifferences(
      { timezone: 'Europe/London', countryCode: 'GB' },
      { timezone: '  ', units: 'metric' },
      at,
    ).timezone).toBeNull();
  });

  it('offers the town zone over a saved zone this runtime does not know', () => {
    expect(townDifferences(
      { timezone: 'Europe/London', countryCode: 'GB' },
      { timezone: 'Not/AZone', units: 'metric' },
      at,
    ).timezone).toBe('Europe/London');
  });

  it('leaves alone what the lookup could not name', () => {
    expect(townDifferences(
      { timezone: undefined, countryCode: undefined },
      { timezone: 'America/New_York', units: 'imperial' },
      at,
    )).toEqual({ timezone: null, units: null });
    expect(townDifferences(
      { timezone: 'Not/AZone', countryCode: 'USA' },
      { timezone: 'America/New_York', units: 'metric' },
      at,
    )).toEqual({ timezone: null, units: null });
  });
});
