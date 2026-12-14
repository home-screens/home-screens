import { describe, expect, it } from 'vitest';
import { suggestHouseholdZone, zoneGapMinutes, zonesKeepSameClock } from '../zone-suggestion';

describe('suggestHouseholdZone', () => {
  it("offers the place's own zone over this browser's", () => {
    // A Chicago laptop setting up a Boulder household.
    expect(suggestHouseholdZone('America/Denver', 'America/Chicago')).toEqual({ timezone: 'America/Denver', source: 'place' });
  });

  it("falls back to this browser's zone when the place's is not known", () => {
    expect(suggestHouseholdZone(null, 'America/Chicago')).toEqual({ timezone: 'America/Chicago', source: 'browser' });
    expect(suggestHouseholdZone('Not/AZone', 'America/Chicago')).toEqual({ timezone: 'America/Chicago', source: 'browser' });
  });

  it('offers nothing when neither is a real zone', () => {
    expect(suggestHouseholdZone(undefined, '')).toBeNull();
    expect(suggestHouseholdZone(null, '+05:30')).toBeNull();
  });
});

describe('zoneGapMinutes', () => {
  // 17:46 UTC on 2026-09-24: 12:46 in Chicago (CDT), 23:31 in Kathmandu.
  const at = new Date('2026-09-24T17:46:00Z');

  it("says how far one zone's clock runs ahead of another's", () => {
    expect(zoneGapMinutes('UTC', 'America/Chicago', at)).toBe(5 * 60);
    expect(zoneGapMinutes('America/Chicago', 'UTC', at)).toBe(-5 * 60);
    expect(zoneGapMinutes('America/Chicago', 'America/Chicago', at)).toBe(0);
  });

  it('keeps odd offsets and counts across the date line', () => {
    expect(zoneGapMinutes('Asia/Kathmandu', 'UTC', at)).toBe(5 * 60 + 45);
    // Kiritimati is already on Friday: +14 against Honolulu's -10.
    expect(zoneGapMinutes('Pacific/Kiritimati', 'Pacific/Honolulu', at)).toBe(24 * 60);
  });

  it('follows DST on the day asked about', () => {
    expect(zoneGapMinutes('UTC', 'America/Chicago', new Date('2026-12-24T17:46:00Z'))).toBe(6 * 60);
  });
});

describe('zonesKeepSameClock', () => {
  const winter = new Date('2026-12-13T18:00:00Z');

  it('agrees for one zone, its alias and zones that share a clock all year', () => {
    expect(zonesKeepSameClock('America/Chicago', 'America/Chicago', winter)).toBe(true);
    expect(zonesKeepSameClock('Asia/Kolkata', 'Asia/Calcutta', winter)).toBe(true);
    expect(zonesKeepSameClock('Europe/Paris', 'Europe/Berlin', winter)).toBe(true);
    expect(zonesKeepSameClock('America/Indiana/Indianapolis', 'America/New_York', winter)).toBe(true);
  });

  it('disagrees for zones hours apart', () => {
    expect(zonesKeepSameClock('Europe/London', 'America/Toronto', winter)).toBe(false);
  });

  it('disagrees for zones that match only outside daylight saving', () => {
    // Same clock on the day asked about, apart in summer.
    expect(zoneGapMinutes('America/Phoenix', 'America/Denver', winter)).toBe(0);
    expect(zonesKeepSameClock('America/Phoenix', 'America/Denver', winter)).toBe(false);
    // Southern summer: Brisbane and Sydney part ways from October to April.
    const southernWinter = new Date('2026-06-15T00:00:00Z');
    expect(zonesKeepSameClock('Australia/Brisbane', 'Australia/Sydney', southernWinter)).toBe(false);
  });

  it('never agrees with a zone this runtime does not know', () => {
    expect(zonesKeepSameClock('Not/AZone', 'Not/AZone', winter)).toBe(false);
    expect(zonesKeepSameClock('Europe/London', '', winter)).toBe(false);
  });
});
