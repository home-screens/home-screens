import { describe, it, expect } from 'vitest';
import {
  freshnessOf,
  healthConcerns,
  healthMood,
  memoryBand,
  needsAttention,
  readingsFrom,
  resolveTemperatureUnit,
  sortForAttention,
  storageBand,
  temperatureBand,
  temperatureFraction,
  toUnit,
  trendHours,
  type HealthComputer,
  type HealthReadings,
} from '../system-health';

const GB = 1024 ** 3;

function readings(over: Partial<HealthReadings> = {}): HealthReadings {
  return {
    tempC: 55, busy: 7, memoryUsed: 1.3 * GB, memoryTotal: 4 * GB, storageFree: 41 * GB, storageTotal: 58 * GB,
    powerWeak: false, slowedForHeat: false, uptimeSeconds: 86_400, model: 'Raspberry Pi 5', ...over,
  };
}

function computer(over: Partial<HealthComputer> = {}, r: Partial<HealthReadings> = {}): HealthComputer {
  return { id: 'kitchen', name: 'Kitchen', isHub: false, freshness: 'live', reportedAt: '2026-12-13T12:00:00.000Z', readings: readings(r), ...over };
}

/** A Pi 4's report with nothing wrong, for tests that change one field. */
const REPORT = {
  piModel: 'Raspberry Pi 4 Model B Rev 1.4', cpuCores: 4, cpuTempC: 61.3, load1: 1, throttled: { raw: '0x0' } as never,
  memoryTotal: 4 * GB, memoryFree: 3 * GB, diskTotal: 32 * GB, diskFree: 20 * GB, uptimeSeconds: 3600,
};

/** What `vcgencmd get_throttled` says, as the two flags the readings carry (null for both when it cannot be read). */
function decodeThrottled(raw: string | null) {
  const r = readingsFrom({ ...REPORT, throttled: (raw == null ? null : { raw }) as never });
  return r.powerWeak == null && r.slowedForHeat == null ? null : { powerWeak: r.powerWeak, slowedForHeat: r.slowedForHeat };
}

/** The model as the readings name it. */
function shortModel(piModel: string | null) {
  return readingsFrom({ ...REPORT, piModel: piModel as never }).model;
}

describe('the throttled flags', () => {
  it('reads weak power from bit 0 and heat from the soft limit', () => {
    expect(decodeThrottled('0x0')).toEqual({ powerWeak: false, slowedForHeat: false });
    expect(decodeThrottled('0x1')).toEqual({ powerWeak: true, slowedForHeat: false });
    expect(decodeThrottled('0x8')).toEqual({ powerWeak: false, slowedForHeat: true });
  });

  it('counts a capped or throttled clock as heat only when the power is fine', () => {
    // Weak power caps the clock too: that is the power's doing, not heat.
    expect(decodeThrottled('0x5')).toEqual({ powerWeak: true, slowedForHeat: false });
    expect(decodeThrottled('0x4')).toEqual({ powerWeak: false, slowedForHeat: true });
    expect(decodeThrottled('0xd')).toEqual({ powerWeak: true, slowedForHeat: true });
  });

  it('ignores the "has happened since boot" bits', () => {
    expect(decodeThrottled('0x50000')).toEqual({ powerWeak: false, slowedForHeat: false });
  });

  it('says nothing for a value it cannot read', () => {
    expect(decodeThrottled(null)).toBeNull();
    expect(decodeThrottled('throttled=0x0')).toBeNull();
    expect(decodeThrottled('')).toBeNull();
  });
});

describe('the model name', () => {
  it('says the model the way a person does', () => {
    expect(shortModel('Raspberry Pi 5 Model B Rev 1.0')).toBe('Raspberry Pi 5');
    expect(shortModel('Raspberry Pi 4 Model B Rev 1.4')).toBe('Raspberry Pi 4');
    expect(shortModel('Raspberry Pi 3 Model B Plus Rev 1.3')).toBe('Raspberry Pi 3 B+');
    expect(shortModel('Raspberry Pi 3 Model A Plus Rev 1.0')).toBe('Raspberry Pi 3 A+');
    expect(shortModel('Raspberry Pi Zero 2 W Rev 1.0')).toBe('Raspberry Pi Zero 2 W');
  });

  it('drops the device tree\'s trailing NUL and says nothing for nothing', () => {
    expect(shortModel('Raspberry Pi 5 Model B Rev 1.0\0')).toBe('Raspberry Pi 5');
    expect(shortModel(null)).toBeNull();
    expect(shortModel('  ')).toBeNull();
  });
});

describe('readingsFrom', () => {
  const report = {
    piModel: 'Raspberry Pi 4 Model B Rev 1.4', cpuCores: 4, cpuTempC: 61.3, load1: 1, throttled: { raw: '0x0' } as never,
    memoryTotal: 4 * GB, memoryFree: 3 * GB, diskTotal: 32 * GB, diskFree: 20 * GB, uptimeSeconds: 3600,
  };

  it('turns the one-minute load into how busy, over every core', () => {
    expect(readingsFrom(report).busy).toBe(25);
    expect(readingsFrom({ ...report, load1: 9 }).busy).toBe(100);
    expect(readingsFrom({ ...report, cpuCores: 0, load1: 0.5 }).busy).toBe(50);
  });

  it('keeps what the computer cannot tell as unknown', () => {
    const r = readingsFrom({ ...report, cpuTempC: null, throttled: null, uptimeSeconds: null, piModel: null });
    expect(r).toMatchObject({ tempC: null, powerWeak: null, slowedForHeat: null, uptimeSeconds: null, model: null });
  });

  it('reads memory used from total less free', () => {
    expect(readingsFrom(report)).toMatchObject({ memoryUsed: GB, memoryTotal: 4 * GB, storageFree: 20 * GB, model: 'Raspberry Pi 4' });
  });
});

describe('freshnessOf', () => {
  const now = Date.parse('2026-12-13T12:00:00.000Z');
  it('is live for two minutes after a report, then stale', () => {
    expect(freshnessOf('2026-12-13T11:58:30.000Z', now)).toBe('live');
    expect(freshnessOf('2026-12-13T11:57:59.000Z', now)).toBe('stale');
    expect(freshnessOf(null, now)).toBe('stale');
  });
});

describe('bands', () => {
  it('follows what a Pi can take: cool under 50, warm from 70, too hot from 80', () => {
    expect(temperatureBand(49.9)).toBe('cool');
    expect(temperatureBand(50)).toBe('normal');
    expect(temperatureBand(69.9)).toBe('normal');
    expect(temperatureBand(70)).toBe('warm');
    expect(temperatureBand(80)).toBe('hot');
  });

  it('calls storage almost full under 5% free or under 1 GB, whichever comes first', () => {
    expect(storageBand({ storageFree: 20 * GB, storageTotal: 100 * GB })).toBe('plenty');
    expect(storageBand({ storageFree: 10 * GB, storageTotal: 100 * GB })).toBe('gettingFull');
    expect(storageBand({ storageFree: 4 * GB, storageTotal: 100 * GB })).toBe('almostFull');
    // A 16 GB card with 0.9 GB left is 5.6% free, and still about to stop saving.
    expect(storageBand({ storageFree: 0.9 * GB, storageTotal: 16 * GB })).toBe('almostFull');
    expect(storageBand({ storageFree: 0, storageTotal: 0 })).toBe('plenty');
  });

  it('calls memory getting full from 85% and almost full from 95%', () => {
    expect(memoryBand({ memoryUsed: 84, memoryTotal: 100 })).toBe('plenty');
    expect(memoryBand({ memoryUsed: 85, memoryTotal: 100 })).toBe('gettingFull');
    expect(memoryBand({ memoryUsed: 95, memoryTotal: 100 })).toBe('almostFull');
  });

  it('places a temperature on the 30 to 90 degree gauge', () => {
    expect(temperatureFraction(30)).toBe(0);
    expect(temperatureFraction(60)).toBe(0.5);
    expect(temperatureFraction(120)).toBe(1);
  });
});

describe('what needs a look', () => {
  it('lists every concern, the most serious first', () => {
    const c = computer({ freshness: 'stale' }, { tempC: 82, slowedForHeat: true, powerWeak: true, busy: 90 });
    expect(healthConcerns(c)).toEqual(['notAnswering', 'hot', 'slowedForHeat', 'powerWeak', 'veryBusy']);
  });

  it('counts warm and very busy as worth knowing, not as needing a look', () => {
    expect(needsAttention(computer({}, { tempC: 74, busy: 95 }))).toBe(false);
    expect(needsAttention(computer({}, { powerWeak: true }))).toBe(true);
    expect(needsAttention(computer({}, { storageFree: 0.5 * GB }))).toBe(true);
  });

  it('says nothing about a computer that never shares readings', () => {
    const tv = computer({ freshness: 'none', readings: null, reportedAt: null });
    expect(healthConcerns(tv)).toEqual([]);
    expect(needsAttention(tv)).toBe(false);
    expect(healthMood(tv)).toBe('quiet');
  });

  it('gives the face the most serious mood', () => {
    expect(healthMood(computer({}, { tempC: 45 }))).toBe('cool');
    expect(healthMood(computer())).toBe('ok');
    expect(healthMood(computer({}, { tempC: 74 }))).toBe('warm');
    expect(healthMood(computer({}, { tempC: 62, slowedForHeat: true }))).toBe('hot');
    expect(healthMood(computer({}, { powerWeak: true, tempC: 74 }))).toBe('power');
    expect(healthMood(computer({}, { memoryUsed: 3.9 * GB }))).toBe('full');
    expect(healthMood(computer({ freshness: 'stale' }, { tempC: 85 }))).toBe('sleep');
  });

  it('lists the displays that need a look first, then by name, then the ones that never share', () => {
    const sorted = sortForAttention([
      computer({ id: 'tv', name: 'Bedroom', freshness: 'none', readings: null }),
      computer({ id: 'office', name: 'Office' }),
      computer({ id: 'hall', name: 'Hallway' }, { powerWeak: true }),
      computer({ id: 'attic', name: 'Attic' }, { tempC: 84 }),
      computer({ id: 'den', name: 'Den' }),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(['attic', 'hall', 'den', 'office', 'tv']);
  });

  it('lists a display with a problem now before one that has gone quiet, and a quiet one before a disk slowly filling', () => {
    const sorted = sortForAttention([
      computer({ id: 'basement', name: 'Basement', freshness: 'stale' }),
      computer({ id: 'old', name: 'Attic', freshness: 'stale' }, { tempC: 84 }),
      computer({ id: 'filling', name: 'Den' }, { storageFree: 0.1 * 58 * GB }),
      computer({ id: 'full', name: 'Loft' }, { storageFree: 0.5 * GB }),
      computer({ id: 'hall', name: 'Hallway' }, { powerWeak: true }),
      computer({ id: 'garage', name: 'Garage' }, { tempC: 82.6, slowedForHeat: true }),
    ]);
    // A quiet display ranks by its silence, never by the heat its last report spoke of.
    expect(sorted.map((c) => c.id)).toEqual(['garage', 'hall', 'full', 'old', 'basement', 'filling']);
  });
});

describe('units', () => {
  it('follows the weather unless the card picks its own', () => {
    expect(resolveTemperatureUnit(undefined, 'metric')).toBe('celsius');
    expect(resolveTemperatureUnit(undefined, 'imperial')).toBe('fahrenheit');
    expect(resolveTemperatureUnit('celsius', 'imperial')).toBe('celsius');
    expect(resolveTemperatureUnit(undefined, undefined)).toBe('fahrenheit');
  });

  it('converts and reads the trend setting', () => {
    expect(toUnit(80, 'fahrenheit')).toBe(176);
    expect(toUnit(80, 'celsius')).toBe(80);
    expect(trendHours('off')).toBe(0);
    expect(trendHours('24h')).toBe(24);
    expect(trendHours(undefined)).toBe(6);
  });
});
