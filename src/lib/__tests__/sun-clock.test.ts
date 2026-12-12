import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasHouseholdPlace, isSunTime, rememberHouseholdPlace, sunMinutesToday } from '@/lib/sun-clock';
import { isModuleVisible, resolveSpanDays, scheduleTimeMinutes } from '@/lib/schedule';
import { computeWeekSegments } from '@/lib/schedule-timeline';
import { validateModuleSchedule } from '@/lib/display-filter';
import { wallClockParts } from '@/lib/timezone';

// Prior Lake, Minnesota on 12 December 2026: sunrise 7:43 AM, sunset 4:34 PM.
const HOME = { latitude: 44.713, longitude: -93.423, timezone: 'America/Chicago' };
const NOON = new Date('2026-12-12T18:00:00Z');
const at = (hhmm: string) => wallClockParts(new Date(`2026-12-12T${hhmm}:00-06:00`), HOME.timezone);

// The schedule asks about today, so today is pinned to that December day.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOON);
});
afterEach(() => {
  vi.useRealTimers();
  rememberHouseholdPlace(null);
});

describe('sunMinutesToday', () => {
  it("gives today's sunrise and sunset on the household's clock", () => {
    rememberHouseholdPlace(HOME);
    expect(sunMinutesToday('sunrise', NOON)).toBe(7 * 60 + 43);
    expect(sunMinutesToday('sunset', NOON)).toBe(16 * 60 + 34);
  });

  it('reads the same day at home whatever hour it is asked', () => {
    rememberHouseholdPlace(HOME);
    // 11:30 PM and 12:30 AM in Chicago straddle a UTC day as well as a home day.
    expect(sunMinutesToday('sunset', new Date('2026-12-13T05:30:00Z'))).toBe(16 * 60 + 34);
    expect(sunMinutesToday('sunset', new Date('2026-06-21T05:30:00Z'))).toBe(sunMinutesToday('sunset', new Date('2026-06-21T17:00:00Z')));
  });

  it('has no answer with no location, or where the sun does not set', () => {
    expect(sunMinutesToday('sunset', NOON)).toBeNull();
    rememberHouseholdPlace({ latitude: 0, longitude: 0 });
    expect(sunMinutesToday('sunset', NOON)).toBeNull();
    // Tromsø at midsummer: the sun stays up.
    rememberHouseholdPlace({ latitude: 69.65, longitude: 18.96, timezone: 'Europe/Oslo' });
    expect(sunMinutesToday('sunset', new Date('2026-06-21T10:00:00Z'))).toBeNull();
  });

  it('knows a set location from the ocean spot a new install starts at', () => {
    expect(hasHouseholdPlace(HOME)).toBe(true);
    expect(hasHouseholdPlace({ latitude: 0, longitude: 0 })).toBe(false);
    expect(hasHouseholdPlace({ latitude: 0, longitude: 32.6 })).toBe(true);
    expect(hasHouseholdPlace(undefined)).toBe(false);
  });
});

describe('a schedule that names the sun', () => {
  it('reads sunrise and sunset as times, and only those two words', () => {
    expect(isSunTime('sunset')).toBe(true);
    expect(isSunTime('noon')).toBe(false);
    expect(validateModuleSchedule({ startTime: 'sunset', endTime: '22:00' }, 'm')).toBeNull();
    expect(validateModuleSchedule({ startTime: 'sunrise', endTime: 'sunset' }, 'm')).toBeNull();
    expect(validateModuleSchedule({ startTime: 'dusk' }, 'm')).toMatch(/sunrise/);
  });

  it('opens at sunset and closes at the set time', () => {
    rememberHouseholdPlace(HOME);
    const schedule = { startTime: 'sunset', endTime: '22:00' };
    expect(scheduleTimeMinutes('sunset')).toBe(sunMinutesToday('sunset'));
    expect(isModuleVisible(schedule, at('16:00'))).toBe(false);
    expect(isModuleVisible(schedule, at('16:40'))).toBe(true);
    expect(isModuleVisible(schedule, at('21:59'))).toBe(true);
    expect(isModuleVisible(schedule, at('22:00'))).toBe(false);
  });

  it('runs overnight from sunset to sunrise', () => {
    rememberHouseholdPlace(HOME);
    const dark = { startTime: 'sunset', endTime: 'sunrise' };
    expect(resolveSpanDays(dark)).toBe(1);
    expect(isModuleVisible(dark, at('03:00'))).toBe(true);
    expect(isModuleVisible(dark, at('12:00'))).toBe(false);
    expect(isModuleVisible(dark, at('20:00'))).toBe(true);
    expect(isModuleVisible({ startTime: 'sunrise', endTime: 'sunset' }, at('12:00'))).toBe(true);
  });

  it('counts a sun time as left empty when it cannot be worked out, so nothing vanishes', () => {
    const schedule = { startTime: 'sunset', endTime: '22:00' };
    expect(isModuleVisible(schedule, at('09:00'))).toBe(true);
    expect(isModuleVisible(schedule, at('23:00'))).toBe(false);
    expect(isModuleVisible({ startTime: 'sunset', endTime: 'sunrise' }, at('12:00'))).toBe(true);
  });

  it('draws the week strip where the sun falls today', () => {
    rememberHouseholdPlace(HOME);
    const sunset = sunMinutesToday('sunset')!;
    const monday = computeWeekSegments({ daysOfWeek: [1], startTime: 'sunset', endTime: '22:00' });
    expect(monday).toMatchObject([{ day: 1, startMin: sunset, endMin: 22 * 60 }]);
  });
});
