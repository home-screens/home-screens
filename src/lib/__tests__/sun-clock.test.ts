import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasHouseholdPlace, isSunTime, rememberHouseholdPlace, sunMinutesToday, sunThroughTheYear, sunToday } from '@/lib/sun-clock';
import { isModuleVisible, resolveSpanDays, scheduleLeavesTime, scheduleTimeMinutes } from '@/lib/schedule';
import { computeWeekSegments, emptyScheduleReason } from '@/lib/schedule-timeline';
import { formatScheduleTime } from '@/lib/schedule-summary';
import { validateModuleSchedule } from '@/lib/display-filter';
import { parseDateInTZ, wallClockParts } from '@/lib/timezone';

// Prior Lake, Minnesota on 12 December 2026: sunrise 7:43 AM, sunset 4:34 PM.
const HOME = { latitude: 44.713, longitude: -93.423, timezone: 'America/Chicago' };
const OSLO = { latitude: 59.91, longitude: 10.75, timezone: 'Europe/Oslo' };
// Polar night in winter, midnight sun in summer, and a few days either side
// of the midnight sun when the sun sets just after midnight.
const TROMSO = { latitude: 69.65, longitude: 18.96, timezone: 'Europe/Oslo' };
// Far enough east in Norway's zone that near the polar night the sun sets
// before noon, and near the midnight sun it rises before 1:00 AM.
const KIRKENES = { latitude: 69.73, longitude: 30.05, timezone: 'Europe/Oslo' };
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

  it('keeps "sunset until 10:00 PM" an evening window on a summer day whose sunset is later', () => {
    // Oslo on 21 June: sunset 22:44.
    rememberHouseholdPlace(OSLO);
    vi.setSystemTime(new Date('2027-06-21T10:00:00Z'));
    const clock = (hhmm: string) => wallClockParts(parseDateInTZ(`2027-06-21T${hhmm}`, OSLO.timezone), OSLO.timezone);
    const evening = { startTime: 'sunset', endTime: '22:00' };
    expect(resolveSpanDays(evening)).toBe(0);
    for (const hhmm of ['00:30', '12:00', '21:59', '22:20', '23:00']) {
      expect(isModuleVisible(evening, clock(hhmm)), hhmm).toBe(false);
    }
    expect(computeWeekSegments(evening)).toEqual([]);
    // Empty today because of the sun, not a schedule that can never show.
    expect(emptyScheduleReason(evening)).toBe('today');
    expect(emptyScheduleReason({ startTime: 'sunrise', endTime: 'sunrise', invert: true })).toBe('never');
    vi.setSystemTime(new Date('2027-12-21T10:00:00Z'));
    expect(emptyScheduleReason(evening)).toBeNull();
  });

  it('draws the week strip where the sun falls today', () => {
    rememberHouseholdPlace(HOME);
    const sunset = sunMinutesToday('sunset')!;
    const monday = computeWeekSegments({ daysOfWeek: [1], startTime: 'sunset', endTime: '22:00' });
    expect(monday).toMatchObject([{ day: 1, startMin: sunset, endMin: 22 * 60 }]);
  });
});

describe('a window with a sun end means the same thing all year', () => {
  const min = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const DAY = 24 * 60;

  /**
   * One home day's sun as the windows below read it: sunrise `rise` and
   * sunset `set` in minutes from midnight, null when the sun does not rise or
   * set. `late` is a sunset after midnight, the evening's sunset running into
   * the next day, at clock minute `lateAt`. Today's times stand for the day
   * before too, as on the wall.
   */
  interface Sun { rise: number | null; set: number | null; late: boolean; lateAt: number }

  /**
   * The year at a place, worked out here from each day's sun rather than
   * taken from the code under test: whether a sun time is on the same side
   * of a clock time on every day of the year.
   */
  interface Year { everyDay: (test: (sun: Sun) => boolean) => boolean }

  /**
   * What each window is meant to do on one home day, at minute `m`. `wraps`
   * is the rule under test, stated from its meaning: a window runs overnight
   * when it would on every day of the year at home, and a time in the small
   * hours after sunrise is that night. Where today's sun end is unknown it
   * counts as left empty, so the clock rule decides.
   */
  const WINDOWS: {
    name: string;
    schedule: { startTime: string; endTime: string };
    wraps: (year: Year) => boolean;
    spanUnknown: number;
    shown: (m: number, sun: Sun, wraps: boolean) => boolean;
  }[] = [
    {
      name: 'sunset until 10:00 PM',
      schedule: { startTime: 'sunset', endTime: '22:00' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { set, late }) => (set === null ? m < min('22:00') : !late && m >= set && m < min('22:00')),
    },
    {
      name: '6:00 AM until sunrise',
      schedule: { startTime: '06:00', endTime: 'sunrise' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { rise }) => m >= min('06:00') && (rise === null || m < rise),
    },
    {
      name: 'sunset until 6:00 AM',
      schedule: { startTime: 'sunset', endTime: '06:00' },
      wraps: () => true,
      spanUnknown: 0,
      shown: (m, { set, late, lateAt }) => {
        if (set === null) return m < min('06:00');
        return late ? m >= lateAt && m < min('06:00') : m < min('06:00') || m >= set;
      },
    },
    {
      name: '10:00 PM until sunrise',
      schedule: { startTime: '22:00', endTime: 'sunrise' },
      wraps: () => true,
      spanUnknown: 0,
      shown: (m, { rise }) => m >= min('22:00') || (rise !== null && m < rise),
    },
    {
      name: 'sunset until sunrise',
      schedule: { startTime: 'sunset', endTime: 'sunrise' },
      wraps: () => true,
      spanUnknown: 0,
      shown: (m, { rise, set, late, lateAt }) => {
        if (rise === null || set === null) return true;
        return late ? m >= lateAt && m < rise : m >= set || m < rise;
      },
    },
    {
      name: 'sunrise until sunset',
      schedule: { startTime: 'sunrise', endTime: 'sunset' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { rise, set, late, lateAt }) => {
        if (rise === null || set === null) return true;
        return late ? m >= rise || m < lateAt : m >= rise && m < set;
      },
    },
    {
      // Sunrise until midnight. An unknown sunrise is midnight, so a full day.
      name: 'sunrise until 12:00 AM',
      schedule: { startTime: 'sunrise', endTime: '00:00' },
      wraps: () => true,
      spanUnknown: 1,
      shown: (m, { rise }) => rise === null || m >= rise,
    },
    {
      // Sunrise until 1:00 AM that night: the small hours, even at Kirkenes
      // and Tromsø, where the sun rises before 1:00 AM a few days a year.
      name: 'sunrise until 1:00 AM',
      schedule: { startTime: 'sunrise', endTime: '01:00' },
      wraps: () => true,
      spanUnknown: 0,
      shown: (m, { rise }) => (rise === null ? m < min('01:00') : m >= rise || m < min('01:00')),
    },
    {
      name: 'sunrise until 9:00 AM',
      schedule: { startTime: 'sunrise', endTime: '09:00' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { rise }) => m < min('09:00') && (rise === null || m >= rise),
    },
    {
      // A sunset after midnight has passed midnight already: no time that day.
      name: 'sunset until 12:00 AM',
      schedule: { startTime: 'sunset', endTime: '00:00' },
      wraps: () => true,
      spanUnknown: 1,
      shown: (m, { set, late }) => set === null || (!late && m >= set),
    },
    {
      name: 'sunset until 1:00 AM',
      schedule: { startTime: 'sunset', endTime: '01:00' },
      wraps: () => true,
      spanUnknown: 0,
      shown: (m, { set, late, lateAt }) => {
        if (set === null) return m < min('01:00');
        return late ? m >= lateAt && m < min('01:00') : m >= set || m < min('01:00');
      },
    },
    {
      // Overnight until noon, except at Kirkenes, where the sun sets before
      // noon a week a year and so keeps the written order.
      name: 'sunset until 12:00 PM',
      schedule: { startTime: 'sunset', endTime: '12:00' },
      wraps: (year) => year.everyDay(({ set }) => set! >= min('12:00')),
      spanUnknown: 0,
      shown: (m, { set, late, lateAt }, wraps) => {
        if (set === null) return m < min('12:00');
        if (!wraps) return m >= set && m < min('12:00');
        return late ? m >= lateAt && m < min('12:00') : m >= set || m < min('12:00');
      },
    },
    {
      name: '12:00 AM until sunrise',
      schedule: { startTime: '00:00', endTime: 'sunrise' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { rise }) => rise === null || m < rise,
    },
    {
      name: '1:00 AM until sunrise',
      schedule: { startTime: '01:00', endTime: 'sunrise' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { rise }) => m >= min('01:00') && (rise === null || m < rise),
    },
    {
      name: '1:00 PM until sunrise',
      schedule: { startTime: '13:00', endTime: 'sunrise' },
      wraps: (year) => year.everyDay(({ rise }) => min('13:00') >= rise!),
      spanUnknown: 0,
      shown: (m, { rise }, wraps) => m >= min('13:00') || (wraps && rise !== null && m < rise),
    },
    {
      // Overnight until the next sunset where the sun never sets after
      // 11:00 PM (Oslo, Prior Lake); the written order where it does.
      name: '11:00 PM until sunset',
      schedule: { startTime: '23:00', endTime: 'sunset' },
      wraps: (year) => year.everyDay(({ set }) => min('23:00') >= set!),
      spanUnknown: 0,
      shown: (m, { set, late, lateAt }, wraps) => {
        if (set === null) return m >= min('23:00');
        if (wraps) return m >= min('23:00') || m < set;
        return late ? m >= min('23:00') || m < lateAt : m >= min('23:00') && m < set;
      },
    },
    {
      name: '12:00 PM until sunset',
      schedule: { startTime: '12:00', endTime: 'sunset' },
      wraps: () => false,
      spanUnknown: 0,
      shown: (m, { set, late, lateAt }) => {
        if (set === null) return m >= min('12:00');
        return late ? m >= min('12:00') || m < lateAt : m >= min('12:00') && m < set;
      },
    },
  ];

  const PROBES = ['00:00', '00:10', '00:30', '00:59', '01:00', '01:30', '03:00', '05:00', '05:59', '06:00', '07:00',
    '08:00', '09:00', '10:00', '11:30', '12:00', '12:30', '13:00', '15:00', '18:00', '20:00', '21:00', '21:59',
    '22:00', '22:30', '23:00', '23:59'].map(min);

  const homeDates = Array.from({ length: 365 }, (_, d) => new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10));

  for (const [placeName, place] of [['Oslo', OSLO], ['Prior Lake', HOME], ['Tromsø', TROMSO], ['Kirkenes', KIRKENES]] as const) {
    it(`at ${placeName}, every day of 2027`, () => {
      rememberHouseholdPlace(place);
      const suns = homeDates.map((date) => {
        vi.setSystemTime(parseDateInTZ(`${date}T12:00`, place.timezone));
        const today = sunToday()!;
        // The clock time the hint shows is the same moment.
        expect(sunMinutesToday('sunset'), date).toBe(today.sunset === null ? null : today.sunset % DAY);
        const late = today.sunset !== null && today.sunset >= DAY;
        return { rise: today.sunrise, set: today.sunset, late, lateAt: late ? today.sunset! - DAY : 0 };
      });
      const year: Year = { everyDay: (test) => suns.filter((s) => s.set !== null).every(test) };

      homeDates.forEach((date, d) => {
        vi.setSystemTime(parseDateInTZ(`${date}T12:00`, place.timezone));
        const sun = suns[d];
        const known = sun.set !== null;
        const minutes = [...PROBES, ...[sun.rise, sun.late ? sun.lateAt : sun.set].flatMap((s) => (s === null ? [] : [s - 1, s, s + 1]))]
          .filter((m) => m >= 0 && m < DAY);
        const dayOfWeek = new Date(`${date}T12:00:00Z`).getUTCDay();
        for (const w of WINDOWS) {
          const wraps = w.wraps(year);
          expect(resolveSpanDays(w.schedule), `${w.name} on ${date}`).toBe(known ? (wraps ? 1 : 0) : w.spanUnknown);
          for (const m of minutes) {
            const clock = { dayOfWeek, minuteOfDay: m, isoDate: date };
            expect(isModuleVisible(w.schedule, clock), `${w.name} on ${date} at minute ${m}`).toBe(w.shown(m, sun, wraps));
          }
        }
      });

      // The year really did cover the hard days.
      const without = suns.filter((s) => s.set === null).length;
      if (place === TROMSO) {
        expect(without).toBeGreaterThan(100);
        expect(suns.filter((s) => s.late).length).toBeGreaterThan(0);
      } else if (place === KIRKENES) {
        expect(suns.filter((s) => s.set !== null && s.set < min('12:00')).length).toBeGreaterThan(0);
        expect(suns.filter((s) => s.rise !== null && s.rise < min('01:00')).length).toBeGreaterThan(0);
      } else {
        expect(without).toBe(0);
      }
    }, 30_000);
  }

  it('never says "the next day" for an evening window, in June or in December', () => {
    const en = (key: string, vars?: Record<string, string | number>) =>
      `${key}${vars ? JSON.stringify(vars) : ''}`;
    rememberHouseholdPlace(OSLO);
    for (const when of ['2027-06-21T10:00:00Z', '2027-12-21T10:00:00Z']) {
      vi.setSystemTime(new Date(when));
      expect(formatScheduleTime({ startTime: 'sunset', endTime: '22:00' }, en, 'en-US', '12h')).not.toContain('endsNextDay');
      expect(formatScheduleTime({ startTime: '06:00', endTime: 'sunrise' }, en, 'en-US', '12h')).not.toContain('endsNextDay');
      expect(formatScheduleTime({ startTime: 'sunset', endTime: '06:00' }, en, 'en-US', '12h')).toContain('endsNextDay');
    }
  });

  it('lets an explicit end day win over the sun', () => {
    rememberHouseholdPlace(OSLO);
    vi.setSystemTime(new Date('2027-06-21T10:00:00Z'));
    expect(resolveSpanDays({ daysOfWeek: [5], startTime: 'sunset', endTime: '22:00', endDayOffset: 2 })).toBe(2);
    // Friday 22:44 to Sunday 22:00: on Saturday at noon it is still on.
    expect(isModuleVisible(
      { daysOfWeek: [5], startTime: 'sunset', endTime: '22:00', endDayOffset: 2 },
      { dayOfWeek: 6, minuteOfDay: 12 * 60, isoDate: '2027-06-26' },
    )).toBe(true);
  });
});

describe('the sun at home through the year', () => {
  it('places a sunset on the day it falls, before noon near the polar night or after midnight near the midnight sun', () => {
    // Kirkenes on 27 November 2027: up at 10:28, down at 11:09 the same morning.
    rememberHouseholdPlace(KIRKENES);
    vi.setSystemTime(new Date('2027-11-27T11:00:00Z'));
    expect(sunToday()).toEqual({ sunrise: 10 * 60 + 28, sunset: 11 * 60 + 9 });
    // Tromsø on 18 May 2027: the sun sets at 00:22 the next day.
    rememberHouseholdPlace(TROMSO);
    vi.setSystemTime(new Date('2027-05-18T10:00:00Z'));
    expect(sunToday()?.sunset).toBe(24 * 60 + 22);
    expect(sunMinutesToday('sunset')).toBe(22);
  });

  it('knows the earliest and latest sunrise and sunset of the year', () => {
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));
    rememberHouseholdPlace(OSLO);
    const oslo = sunThroughTheYear()!;
    expect(oslo.days).toHaveLength(365);
    expect(oslo.sunrise).toEqual({ earliest: 3 * 60 + 54, latest: 9 * 60 + 21 });
    expect(oslo.sunset).toEqual({ earliest: 15 * 60 + 12, latest: 22 * 60 + 45 });
    rememberHouseholdPlace(TROMSO);
    expect(sunThroughTheYear()!.sunset).toEqual({ earliest: 12 * 60 + 1, latest: 24 * 60 + 22 });
    rememberHouseholdPlace(null);
    expect(sunThroughTheYear()).toBeNull();
  });
});

describe('pairing a sun time with a clock time', () => {
  const span = (place: typeof OSLO, startTime: string, endTime: string) => {
    rememberHouseholdPlace(place);
    return resolveSpanDays({ startTime, endTime });
  };

  it('runs overnight only where the clock time is on the far side of the sun all year', () => {
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));
    // Oslo's winter sun sets before 4:00 PM, Prior Lake's never does.
    expect(span(OSLO, 'sunset', '16:00')).toBe(0);
    expect(span(HOME, 'sunset', '16:00')).toBe(1);
    // Oslo's sun never sets after 11:00 PM, Tromsø's does.
    expect(span(OSLO, '23:00', 'sunset')).toBe(1);
    expect(span(TROMSO, '23:00', 'sunset')).toBe(0);
    // Oslo's sun is always up by 10:00 AM, Tromsø's is not in midwinter.
    expect(span(OSLO, '10:00', 'sunrise')).toBe(1);
    expect(span(TROMSO, '10:00', 'sunrise')).toBe(0);
    // Oslo's summer sun is up before 4:30 AM, Prior Lake's never is.
    expect(span(OSLO, 'sunrise', '04:30')).toBe(0);
    expect(span(HOME, 'sunrise', '04:30')).toBe(1);
  });

  it('reads the small hours after sunrise as that night, even where the sun rises earlier', () => {
    vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));
    for (const place of [OSLO, HOME, TROMSO, KIRKENES]) {
      for (const end of ['00:00', '01:00', '03:59']) expect(span(place, 'sunrise', end)).toBe(1);
      for (const start of ['00:00', '01:00', '03:59']) expect(span(place, start, 'sunrise')).toBe(0);
    }
  });

  it('shows "sunrise until 12:00 AM" from sunrise to midnight, and says so', () => {
    rememberHouseholdPlace(OSLO);
    vi.setSystemTime(new Date('2027-12-24T10:00:00Z'));
    const day = { startTime: 'sunrise', endTime: '00:00' };
    const sunrise = sunMinutesToday('sunrise')!;
    const clock = (hhmm: string) => wallClockParts(parseDateInTZ(`2027-12-24T${hhmm}`, OSLO.timezone), OSLO.timezone);
    expect(isModuleVisible(day, clock('09:00'))).toBe(false);
    expect(isModuleVisible(day, clock('09:30'))).toBe(true);
    expect(isModuleVisible(day, clock('23:59'))).toBe(true);
    expect(computeWeekSegments({ ...day, daysOfWeek: [5] })).toMatchObject([{ day: 5, startMin: sunrise, endMin: 24 * 60 }]);
    expect(emptyScheduleReason(day)).toBeNull();
    const en = (key: string) => key;
    expect(formatScheduleTime(day, en, 'en-US', '12h')).toBe('scheduleEditor.sun.summary.windowSpanned.sunStart');
  });
});

describe('telling "not today" from "never"', () => {
  it('says not today for a sun window that shows on other days of the year', () => {
    rememberHouseholdPlace(OSLO);
    vi.setSystemTime(new Date('2027-12-21T10:00:00Z'));
    // Oslo's sun is up before 4:30 AM only in early summer.
    expect(emptyScheduleReason({ startTime: 'sunrise', endTime: '04:30' })).toBe('today');
    // Kirkenes on 17 May 2027: up at 00:32, so hiding from sunrise until
    // 1:00 AM hides the whole day. On other days it leaves the night.
    rememberHouseholdPlace(KIRKENES);
    vi.setSystemTime(new Date('2027-05-17T10:00:00Z'));
    const hideDay = { startTime: 'sunrise', endTime: '01:00', invert: true };
    expect(computeWeekSegments(hideDay)).toEqual([]);
    expect(emptyScheduleReason(hideDay)).toBe('today');
    vi.setSystemTime(new Date('2027-05-20T10:00:00Z'));
    expect(emptyScheduleReason(hideDay)).toBeNull();
  });

  it('says never when no day of the year has any time', () => {
    rememberHouseholdPlace(OSLO);
    vi.setSystemTime(new Date('2027-06-21T10:00:00Z'));
    expect(emptyScheduleReason({ startTime: 'sunrise', endTime: 'sunrise', invert: true })).toBe('never');
    expect(emptyScheduleReason({ startTime: 'sunset', endTime: 'sunset', invert: true })).toBe('never');
    // No location: the sun time counts as left empty, every day.
    rememberHouseholdPlace(null);
    expect(emptyScheduleReason({ startTime: 'sunset', invert: true })).toBe('never');
  });

  it('agrees with the week strip about today', () => {
    const SCHEDULES = [
      { startTime: 'sunset', endTime: '22:00' },
      { startTime: 'sunrise', endTime: '00:00' },
      { startTime: 'sunrise', endTime: '01:00', invert: true },
      { startTime: 'sunset', endTime: 'sunrise', invert: true },
      { startTime: 'sunrise', endTime: 'sunrise', invert: true },
      { startTime: '23:00', endTime: 'sunset', daysOfWeek: [1, 3], invert: true },
      { startTime: 'sunset', endTime: '06:00', daysOfWeek: [5], endDayOffset: 2, invert: true },
      { startTime: 'sunset', endTime: '00:00', daysOfWeek: [6] },
      { startTime: '06:00', endTime: 'sunrise' },
      { startTime: 'sunset', daysOfWeek: [0, 6], invert: true },
    ];
    const DAYS = ['2027-01-16', '2027-03-28', '2027-05-17', '2027-05-18', '2027-06-21', '2027-07-27', '2027-11-27', '2027-12-24'];
    for (const place of [OSLO, TROMSO, KIRKENES, HOME]) {
      rememberHouseholdPlace(place);
      for (const date of DAYS) {
        vi.setSystemTime(parseDateInTZ(`${date}T12:00`, place.timezone));
        for (const schedule of SCHEDULES) {
          expect(scheduleLeavesTime(schedule, sunToday()), `${JSON.stringify(schedule)} on ${date}`)
            .toBe(computeWeekSegments(schedule).length > 0);
        }
      }
    }
  });
});
