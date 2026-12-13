import { beforeEach, describe, expect, it } from 'vitest';
import { __resetHealthHistoryForTests, readHealthHistory, recordHealthSample } from '../system-health-history';
import type { HealthReadings } from '../system-health';

const MIN = 60_000;
const T0 = Date.parse('2026-12-13T00:00:00.000Z');

function r(tempC: number | null, busy: number, memoryUsed = 25): HealthReadings {
  return {
    tempC, busy, memoryUsed, memoryTotal: 100, storageFree: 50, storageTotal: 100,
    powerWeak: false, slowedForHeat: false, uptimeSeconds: 1, model: null,
  };
}

beforeEach(() => __resetHealthHistoryForTests());

describe('health history', () => {
  it('keeps one point per five minutes: the warmest and busiest moment, the last memory', () => {
    recordHealthSample('hub', r(50, 10, 20), T0 + 30_000);
    recordHealthSample('hub', r(58, 4, 30), T0 + 2 * MIN);
    recordHealthSample('hub', r(52, 40, 35), T0 + 4 * MIN);
    recordHealthSample('hub', r(51, 5, 40), T0 + 5 * MIN);
    expect(readHealthHistory('hub', 6, T0 + 6 * MIN)).toEqual([
      { t: T0, tempC: 58, busy: 40, memory: 35 },
      { t: T0 + 5 * MIN, tempC: 51, busy: 5, memory: 40 },
    ]);
  });

  it('never moves a line backwards for a late report', () => {
    recordHealthSample('kitchen', r(50, 5), T0 + 10 * MIN);
    recordHealthSample('kitchen', r(90, 99), T0 + 2 * MIN);
    expect(readHealthHistory('kitchen', 6, T0 + 11 * MIN)).toEqual([{ t: T0 + 10 * MIN, tempC: 50, busy: 5, memory: 25 }]);
  });

  it('forgets what is more than a day old and answers only the hours asked for', () => {
    for (let i = 0; i <= 26 * 12; i++) recordHealthSample('hub', r(50, i % 100), T0 + i * 5 * MIN);
    const now = T0 + 26 * 60 * MIN;
    const day = readHealthHistory('hub', 24, now);
    expect(day).toHaveLength(288);
    expect(day[0].t).toBeGreaterThan(now - 24 * 60 * MIN - 5 * MIN);
    expect(readHealthHistory('hub', 6, now)).toHaveLength(72);
  });

  it('keeps a computer without a sensor as a line with no temperature', () => {
    recordHealthSample('hub', r(null, 3), T0);
    expect(readHealthHistory('hub', 6, T0 + MIN)[0].tempC).toBeNull();
  });

  it('hands out copies, so a reader cannot change what is kept', () => {
    recordHealthSample('hub', r(50, 5), T0);
    readHealthHistory('hub', 6, T0 + MIN)[0].tempC = 99;
    expect(readHealthHistory('hub', 6, T0 + MIN)[0].tempC).toBe(50);
  });

  it('answers nothing for a computer it has not heard from', () => {
    expect(readHealthHistory('attic', 24, T0)).toEqual([]);
  });
});
