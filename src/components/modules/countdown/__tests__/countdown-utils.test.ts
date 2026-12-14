import { describe, it, expect, vi, afterEach } from 'vitest';
import { countdownEventsThatFit, countdownListCrowded, countdownPicturePlacement, getTimeRemaining, pad, resolveEventDate, processEvents, selectCountdownUnits } from '../countdown-utils';
import type { TimeRemaining } from '../types';
import type { CountdownEvent } from '@/types/config';

function makeTime(partial: Partial<TimeRemaining>): TimeRemaining {
  return { days: 0, hours: 0, minutes: 0, seconds: 0, past: false, totalMs: 0, ...partial };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('pad', () => {
  it('pads single digits with leading zero', () => {
    expect(pad(0)).toBe('00');
    expect(pad(5)).toBe('05');
    expect(pad(9)).toBe('09');
  });

  it('does not pad double digits', () => {
    expect(pad(10)).toBe('10');
    expect(pad(59)).toBe('59');
  });

  it('does not pad triple digits', () => {
    expect(pad(100)).toBe('100');
  });
});

describe('getTimeRemaining', () => {
  it('returns positive values for a future date', () => {
    // Set a fixed "now" and target 1 day, 2 hours, 3 minutes, 4 seconds ahead
    const now = new Date('2026-03-15T12:00:00');
    vi.setSystemTime(now);

    const result = getTimeRemaining('2026-03-16T14:03:04');
    expect(result.past).toBe(false);
    expect(result.days).toBe(1);
    expect(result.hours).toBe(2);
    expect(result.minutes).toBe(3);
    expect(result.seconds).toBe(4);
    expect(result.totalMs).toBeGreaterThan(0);
  });

  it('returns past=true for a date in the past', () => {
    vi.setSystemTime(new Date('2026-03-15T12:00:00'));
    const result = getTimeRemaining('2026-03-14T12:00:00');
    expect(result.past).toBe(true);
    expect(result.days).toBe(1);
    expect(result.totalMs).toBeLessThan(0);
  });

  it('returns zeroes when target is exactly now', () => {
    vi.setSystemTime(new Date('2026-03-15T12:00:00'));
    const result = getTimeRemaining('2026-03-15T12:00:00');
    expect(result.days).toBe(0);
    expect(result.hours).toBe(0);
    expect(result.minutes).toBe(0);
    expect(result.seconds).toBe(0);
    expect(result.past).toBe(false);
  });
});

describe('resolveEventDate', () => {
  it('returns the original date for non-recurring events', () => {
    const event: CountdownEvent = {
      id: '1',
      name: 'Birthday',
      date: '2026-12-25T00:00',
    };
    expect(resolveEventDate(event)).toBe('2026-12-25T00:00');
  });

  it('returns this year if the recurring date has not passed yet', () => {
    vi.setSystemTime(new Date('2026-06-01T12:00:00'));
    const event: CountdownEvent = {
      id: '1',
      name: 'Christmas',
      date: '2025-12-25T00:00',
      recurring: 'yearly',
    };
    const result = resolveEventDate(event);
    expect(result).toBe('2026-12-25T00:00');
  });

  it('returns next year if the recurring date has already passed', () => {
    vi.setSystemTime(new Date('2026-12-26T12:00:00'));
    const event: CountdownEvent = {
      id: '1',
      name: 'Christmas',
      date: '2025-12-25T00:00',
      recurring: 'yearly',
    };
    const result = resolveEventDate(event);
    expect(result).toBe('2027-12-25T00:00');
  });

  it('preserves time component from the original date', () => {
    vi.setSystemTime(new Date('2026-01-01T12:00:00'));
    const event: CountdownEvent = {
      id: '1',
      name: 'New Year Countdown',
      date: '2025-12-31T23:59',
      recurring: 'yearly',
    };
    const result = resolveEventDate(event);
    expect(result).toBe('2026-12-31T23:59');
  });

  it('returns original date when date string is unparseable', () => {
    const event: CountdownEvent = {
      id: '1',
      name: 'Bad Date',
      date: 'not-a-date',
      recurring: 'yearly',
    };
    expect(resolveEventDate(event)).toBe('not-a-date');
  });

  it('keeps the current year for a recurring event still on its day when stayUntilEndOfDay is true', () => {
    // Christmas at 00:00, "now" is Christmas afternoon: without the flag this jumps to 2027.
    vi.setSystemTime(new Date('2026-12-25T15:00:00'));
    const event: CountdownEvent = {
      id: '1',
      name: 'Christmas',
      date: '2025-12-25T00:00',
      recurring: 'yearly',
    };
    expect(resolveEventDate(event, undefined, true)).toBe('2026-12-25T00:00');
  });

  it('still rolls a recurring event forward the day after, even with stayUntilEndOfDay', () => {
    vi.setSystemTime(new Date('2026-12-26T00:00:01'));
    const event: CountdownEvent = {
      id: '1',
      name: 'Christmas',
      date: '2025-12-25T00:00',
      recurring: 'yearly',
    };
    expect(resolveEventDate(event, undefined, true)).toBe('2027-12-25T00:00');
  });
});

describe('processEvents', () => {
  it('filters out past events when showPastEvents is false', () => {
    vi.setSystemTime(new Date('2026-03-15T12:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Past', date: '2026-03-10T00:00' },
      { id: '2', name: 'Future', date: '2026-03-20T00:00' },
    ];

    const result = processEvents(events, false);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Future');
  });

  it('includes past events when showPastEvents is true', () => {
    vi.setSystemTime(new Date('2026-03-15T12:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Past', date: '2026-03-10T00:00' },
      { id: '2', name: 'Future', date: '2026-03-20T00:00' },
    ];

    const result = processEvents(events, true);
    expect(result).toHaveLength(2);
  });

  it('sorts future events before past, then by totalMs ascending', () => {
    vi.setSystemTime(new Date('2026-03-15T12:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Far Future', date: '2026-06-01T00:00' },
      { id: '2', name: 'Past', date: '2026-03-01T00:00' },
      { id: '3', name: 'Near Future', date: '2026-03-20T00:00' },
    ];

    const result = processEvents(events, true);
    expect(result[0].name).toBe('Near Future');
    expect(result[1].name).toBe('Far Future');
    expect(result[2].name).toBe('Past');
  });

  it('handles empty events array', () => {
    const result = processEvents([], false);
    expect(result).toEqual([]);
  });

  it('resolves recurring event dates before processing', () => {
    vi.setSystemTime(new Date('2026-12-26T12:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Christmas', date: '2025-12-25T00:00', recurring: 'yearly' },
    ];

    const result = processEvents(events, false);
    // Christmas 2026 already passed (it's Dec 26), so it resolves to 2027
    expect(result).toHaveLength(1);
    expect(result[0].time.past).toBe(false);
  });

  it('keeps a passed event visible the rest of the day when stayUntilEndOfDay is true', () => {
    vi.setSystemTime(new Date('2026-03-15T18:30:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Party', date: '2026-03-15T12:00' }, // earlier today
      { id: '2', name: 'Future', date: '2026-03-20T00:00' },
    ];

    const result = processEvents(events, false, undefined, true);
    expect(result).toHaveLength(2);
    // Today-but-passed sorts first
    expect(result[0].name).toBe('Party');
    expect(result[0].stayingForToday).toBe(true);
    expect(result[0].time.past).toBe(true);
    expect(result[1].name).toBe('Future');
    expect(result[1].stayingForToday).toBe(false);
  });

  it('does not keep yesterday\'s event when stayUntilEndOfDay is true', () => {
    vi.setSystemTime(new Date('2026-03-15T01:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Yesterday', date: '2026-03-14T20:00' },
      { id: '2', name: 'Future', date: '2026-03-20T00:00' },
    ];

    const result = processEvents(events, false, undefined, true);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Future');
  });

  it('keeps a recurring event on its day with stayUntilEndOfDay even after midnight of the event time', () => {
    vi.setSystemTime(new Date('2026-12-25T15:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Christmas', date: '2025-12-25T00:00', recurring: 'yearly' },
    ];

    const result = processEvents(events, false, undefined, true);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Christmas');
    expect(result[0].stayingForToday).toBe(true);
  });

  it('marks future events with stayingForToday=false', () => {
    vi.setSystemTime(new Date('2026-03-15T12:00:00'));

    const events: CountdownEvent[] = [
      { id: '1', name: 'Future', date: '2026-03-20T00:00' },
    ];

    const result = processEvents(events, false, undefined, true);
    expect(result[0].stayingForToday).toBe(false);
  });
});

describe('selectCountdownUnits', () => {
  describe('auto', () => {
    it('includes all four units, days first, when days > 0', () => {
      const time = makeTime({ days: 2, hours: 5, minutes: 30, seconds: 15 });
      expect(selectCountdownUnits(time, 'auto')).toEqual([
        { unit: 'days', value: 2 },
        { unit: 'hours', value: 5 },
        { unit: 'minutes', value: 30 },
        { unit: 'seconds', value: 15 },
      ]);
    });

    it('omits days when days = 0 but keeps hours/minutes/seconds even when hours is 0', () => {
      const time = makeTime({ days: 0, hours: 0, minutes: 45, seconds: 10 });
      expect(selectCountdownUnits(time, 'auto')).toEqual([
        { unit: 'hours', value: 0 },
        { unit: 'minutes', value: 45 },
        { unit: 'seconds', value: 10 },
      ]);
    });

    it('keeps hours (value 0) and seconds for a duration under an hour, unlike Elapsed auto', () => {
      const time = makeTime({ days: 0, hours: 0, minutes: 12, seconds: 34 });
      expect(selectCountdownUnits(time, 'auto')).toEqual([
        { unit: 'hours', value: 0 },
        { unit: 'minutes', value: 12 },
        { unit: 'seconds', value: 34 },
      ]);
    });

    it('includes all four units at the exact-1-day boundary with zero hours/minutes/seconds', () => {
      const time = makeTime({ days: 1, hours: 0, minutes: 0, seconds: 0 });
      expect(selectCountdownUnits(time, 'auto')).toEqual([
        { unit: 'days', value: 1 },
        { unit: 'hours', value: 0 },
        { unit: 'minutes', value: 0 },
        { unit: 'seconds', value: 0 },
      ]);
    });
  });

  describe('fixed precisions', () => {
    const time = makeTime({ days: 3, hours: 0, minutes: 7, seconds: 0 });

    it('days shows only days', () => {
      expect(selectCountdownUnits(time, 'days')).toEqual([{ unit: 'days', value: 3 }]);
    });

    it('daysHours shows days and hours, zero included', () => {
      expect(selectCountdownUnits(time, 'daysHours')).toEqual([
        { unit: 'days', value: 3 },
        { unit: 'hours', value: 0 },
      ]);
    });

    it('daysHoursMinutes shows days, hours, minutes, zero included', () => {
      expect(selectCountdownUnits(time, 'daysHoursMinutes')).toEqual([
        { unit: 'days', value: 3 },
        { unit: 'hours', value: 0 },
        { unit: 'minutes', value: 7 },
      ]);
    });

    it('daysHoursMinutesSeconds shows all four units, zeros included', () => {
      expect(selectCountdownUnits(time, 'daysHoursMinutesSeconds')).toEqual([
        { unit: 'days', value: 3 },
        { unit: 'hours', value: 0 },
        { unit: 'minutes', value: 7 },
        { unit: 'seconds', value: 0 },
      ]);
    });
  });
});

describe('countdownEventsThatFit', () => {
  // Four events, each 100px tall with 20px between them.
  const bottoms = [100, 220, 340, 460];

  it('keeps the events that end above the line saved for "+N more"', () => {
    expect(countdownEventsThatFit(bottoms, 360, 4)).toBe(3);
    expect(countdownEventsThatFit(bottoms, 339, 4)).toBe(2);
  });

  it('always gives up at least one event while the list still overflows, so it settles', () => {
    // Every event "fits" the room it was measured against, yet the list is too tall.
    expect(countdownEventsThatFit(bottoms, 1000, 4)).toBe(3);
  });

  it('never hides the last event', () => {
    expect(countdownEventsThatFit(bottoms, 50, 4)).toBe(1);
    expect(countdownEventsThatFit([100], 50, 1)).toBe(1);
  });
});

describe('countdownListCrowded', () => {
  // The first event is 112px tall with a picture's room around its timer.
  const bottoms = [112, 232, 352];

  it('closes the list up when the one event left still runs into the "+N more" line', () => {
    expect(countdownListCrowded(bottoms, 100, 1, false)).toBe(true);
  });

  it('leaves it open while the one event left fits above the line, or more than one is kept', () => {
    expect(countdownListCrowded(bottoms, 112, 1, false)).toBe(false);
    expect(countdownListCrowded(bottoms, 240, 2, false)).toBe(false);
    expect(countdownListCrowded([], 100, 1, false)).toBe(false);
  });

  it('stays closed up once it has been, so the line is never pushed out again', () => {
    // Closed up, the event fits above the line; opening it would undo that.
    expect(countdownListCrowded([100], 100, 1, true)).toBe(true);
  });
});

describe('countdownPicturePlacement', () => {
  const NOW = new Date('2026-06-10T12:00:00Z');
  const at = (days: number, hours = 0) => new Date(NOW.getTime() + (days * 24 + hours) * 3_600_000).toISOString();
  const next = (event: Partial<CountdownEvent>, showPast = false) =>
    processEvents([{ id: 'e1', name: 'Trip', date: at(30), ...event }], showPast, 'UTC', false, NOW)[0];
  const ART = '/starter-day-art/birthday.svg';

  it('returns none without a picture, and for no event at all', () => {
    expect(countdownPicturePlacement(next({}))).toBe('none');
    expect(countdownPicturePlacement(next({ backgroundImage: '' }))).toBe('none');
    expect(countdownPicturePlacement(undefined)).toBe('none');
  });

  it("keeps today's behaviour for an event with no new fields: the picture fills the screen", () => {
    expect(countdownPicturePlacement(next({ backgroundImage: ART }))).toBe('screen');
  });

  it('stays behind the countdown when the switch is off, even inside the window', () => {
    expect(countdownPicturePlacement(next({ backgroundImage: ART, backgroundFullscreen: false }))).toBe('card');
    expect(countdownPicturePlacement(next({ backgroundImage: ART, backgroundFullscreen: false, backgroundFullscreenFromDays: 14, date: at(3) }))).toBe('card');
  });

  it('takes over the moment the Days card first reads the window', () => {
    const far = next({ backgroundImage: ART, backgroundFullscreenFromDays: 14, date: at(15) });
    const reading14 = next({ backgroundImage: ART, backgroundFullscreenFromDays: 14, date: at(14, 23) });
    expect(far.time.days).toBe(15);
    expect(reading14.time.days).toBe(14);
    expect(countdownPicturePlacement(far)).toBe('card');
    expect(countdownPicturePlacement(reading14)).toBe('screen');
  });

  it('keeps a passed event inside its window, then hands over', () => {
    const ago = (days: number) => next({ backgroundImage: ART, backgroundFullscreenFromDays: 14, date: at(-days) }, true);
    expect(countdownPicturePlacement(ago(3))).toBe('screen');
    expect(countdownPicturePlacement(ago(20))).toBe('card');
  });

  it('ignores a window that is not a positive number', () => {
    for (const bad of [0, -3, Number.NaN]) {
      expect(countdownPicturePlacement(next({ backgroundImage: ART, backgroundFullscreenFromDays: bad, date: at(60) }))).toBe('screen');
    }
  });
});
