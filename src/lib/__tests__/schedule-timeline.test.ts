import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import {
  computeWeekSegments,
  dragScheduleEdge,
  emptyScheduleReason,
  fittingHourTicks,
  subtractRanges,
  MINUTES_PER_DAY,
  type EdgeDrag,
} from '../schedule-timeline';
import { rememberHouseholdPlace, sunThroughTheYear, sunToday } from '@/lib/sun-clock';
import { describeSchedule } from '@/lib/schedule-summary';
import type { TranslateFn } from '@/i18n/types';
import en from '@/translations/en-US/editor.json';
import type { ModuleSchedule } from '@/types/config';

const SUN = 0, MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6;

/** The English dictionary with plural forms picked by `count`, as the summary tests read it. */
const t: TranslateFn = (key: string, vars?: Record<string, string | number>): string => {
  const value = key.split('.').reduce<unknown>((acc, part) => (acc as Record<string, unknown>)?.[part], en);
  const forms = value as { one?: string; other?: string } | undefined;
  const template = typeof value === 'string' ? value : (vars?.count === 1 ? forms?.one : forms?.other) ?? key;
  return template.replace(/\{(\w+)\}/g, (_, name) => String(vars?.[name] ?? `{${name}}`));
};

/** Compact shape for assertions: [day, startMin, endMin, fromPrev, toNext]. */
const shape = (schedule: ModuleSchedule) =>
  computeWeekSegments(schedule).map((s) => [
    s.day, s.startMin, s.endMin, s.continuesFromPrev, s.continuesToNext,
  ]);

describe('computeWeekSegments', () => {
  it('draws a same-day window once per selected day, with no continuations', () => {
    expect(shape({ daysOfWeek: [MON, TUE], startTime: '07:00', endTime: '09:00' })).toEqual([
      [MON, 420, 540, false, false],
      [TUE, 420, 540, false, false],
    ]);
  });

  it('draws the reported single-day overnight schedule as two joined pieces', () => {
    // Tuesday 4:00 PM until Wednesday 8:00 AM - what the reporter wanted.
    expect(shape({ daysOfWeek: [TUE], startTime: '16:00', endTime: '08:00' })).toEqual([
      [TUE, 960, MINUTES_PER_DAY, false, true],
      [WED, 0, 480, true, false],
    ]);
  });

  it('draws the reported misconfiguration as two separate stretches', () => {
    // Tuesday AND Wednesday ticked - what the reporter actually built.
    const segs = shape({ daysOfWeek: [TUE, WED], startTime: '16:00', endTime: '08:00' });
    expect(segs).toEqual([
      [TUE, 960, MINUTES_PER_DAY, false, true],
      [WED, 0, 480, true, false],
      [WED, 960, MINUTES_PER_DAY, false, true],
      [THU, 0, 480, true, false],
    ]);
    // The gap across the middle of Wednesday is the thing the panel never showed.
    const wed = segs.filter((s) => s[0] === WED);
    expect(wed).toHaveLength(2);
    expect(wed[0][2]).toBe(480);
    expect(wed[1][1]).toBe(960);
  });

  it('wraps Saturday into Sunday', () => {
    // Emitted in day order, so Sunday's spillover leads even though it is the
    // tail of Saturday's stretch. The strip renders rows in day order too.
    expect(shape({ daysOfWeek: [SAT], startTime: '22:00', endTime: '06:00' })).toEqual([
      [SUN, 0, 360, true, false],
      [SAT, 1320, MINUTES_PER_DAY, false, true],
    ]);
  });

  it('lights every day fully when no window or days are set', () => {
    const segs = computeWeekSegments({});
    expect(segs).toHaveLength(7);
    for (const s of segs) {
      expect([s.startMin, s.endMin]).toEqual([0, MINUTES_PER_DAY]);
      expect(s.continuesFromPrev && s.continuesToNext).toBe(true);
    }
  });

  it('inverts a window into the rest of the week', () => {
    // Hidden Mon 07:00-09:00; lit everywhere else, including all of Sunday.
    const segs = shape({ daysOfWeek: [MON], startTime: '07:00', endTime: '09:00', invert: true });
    expect(segs.filter((s) => s[0] === MON)).toEqual([
      [MON, 0, 420, true, false],
      [MON, 540, MINUTES_PER_DAY, false, true],
    ]);
    expect(segs.filter((s) => s[0] === SUN)).toEqual([[SUN, 0, MINUTES_PER_DAY, true, true]]);
  });

  it('draws equal times as a full day, joined onto the next row', () => {
    // What the strip's end drag stores at its 24-hour cap.
    expect(shape({ daysOfWeek: [MON], startTime: '08:00', endTime: '08:00' })).toEqual([
      [MON, 480, MINUTES_PER_DAY, false, true],
      [TUE, 0, 480, true, false],
    ]);
  });

  it('treats a start-only window as running to midnight', () => {
    expect(shape({ daysOfWeek: [FRI], startTime: '18:00' })).toEqual([
      [FRI, 1080, MINUTES_PER_DAY, false, false],
    ]);
  });

  it('repeating a daily window is not the same as one long span', () => {
    // Fri 18:00 -> Mon 08:00 written as three nightly windows leaves daylight
    // gaps on Sat and Sun. This is the mistake endDayOffset exists to avoid.
    const segs = computeWeekSegments({ daysOfWeek: [FRI, SAT, SUN], startTime: '18:00', endTime: '08:00' });
    const litOnSaturdayNoon = segs.some(
      (s) => s.day === SAT && s.startMin <= 720 && s.endMin > 720,
    );
    expect(litOnSaturdayNoon).toBe(false);
  });

  it('draws a Monday 08:00 to Thursday 20:00 span as one unbroken run', () => {
    const segs = shape({ daysOfWeek: [MON], startTime: '08:00', endTime: '20:00', endDayOffset: 3 });
    expect(segs).toEqual([
      [MON, 480, MINUTES_PER_DAY, false, true],
      [TUE, 0, MINUTES_PER_DAY, true, true],
      [WED, 0, MINUTES_PER_DAY, true, true],
      [THU, 0, 1200, true, false],
    ]);
    // Exactly one lit run per day, so it reads as a single stretch rather than
    // four nightly ones.
    for (const day of [MON, TUE, WED, THU]) {
      expect(segs.filter((s) => s[0] === day)).toHaveLength(1);
    }
  });

  /**
   * Reported from the editor: Sun, Mon and Tue ticked with a four-day span
   * merges into one run covering the week. Dragging the Saturday end used to
   * report Sunday as its anchor, because the anchor was found by chaining back
   * through merged segments, so a nudge rewrote the span from 4 to 6 and lit
   * everything. The anchor is derived from the span now, not walked.
   */
  it('anchors a merged run to the window that actually closes it', () => {
    const s = { daysOfWeek: [0, 1, 2], startTime: '08:00', endTime: '19:00', endDayOffset: 4 };
    const segs = computeWeekSegments(s);
    const closing = segs.find((x) => !x.continuesToNext)!;
    // Saturday's end belongs to Tuesday's window: Tue + 4 = Sat.
    expect(closing.day).toBe(SAT);
    expect(closing.closingAnchorDay).toBe(TUE);
    // Dragging it without leaving its row leaves the span alone.
    expect((closing.day - closing.closingAnchorDay! + 7) % 7).toBe(4);
  });

  it('names the closing anchor only on the piece that actually ends a stretch', () => {
    // Mon 08:00 to Thu 20:00: only the Thursday piece has an end to drag, and
    // it belongs to Monday's window. The three pass-through pieces have none.
    const mth = computeWeekSegments({ daysOfWeek: [MON], startTime: '08:00', endTime: '20:00', endDayOffset: 3 });
    expect(mth.map((s) => [s.day, s.closingAnchorDay])).toEqual([
      [MON, undefined], [TUE, undefined], [WED, undefined], [THU, MON],
    ]);

    // Overnight spillover closes on Wednesday but belongs to Tuesday.
    const overnight = computeWeekSegments({ daysOfWeek: [TUE], startTime: '16:00', endTime: '08:00' });
    expect(overnight.map((s) => [s.day, s.closingAnchorDay])).toEqual([
      [TUE, undefined], [WED, TUE],
    ]);

    // Same-day windows each close on the day they opened.
    const plain = computeWeekSegments({ daysOfWeek: [MON, TUE], startTime: '07:00', endTime: '09:00' });
    expect(plain.map((s) => s.closingAnchorDay)).toEqual([MON, TUE]);
  });

  it('anchors an end at midnight to the day it closes on, not the day before', () => {
    // Monday 18:00 until 12:00 AM closes at the end of Monday's row. Reading
    // the anchor as "the row minus the span" said Sunday, so nudging the end
    // left a little made the window 24 hours long.
    const segs = computeWeekSegments({ daysOfWeek: [MON], startTime: '18:00', endTime: '00:00' });
    expect(segs.map((s) => [s.day, s.endMin, s.closingAnchorDay])).toEqual([[MON, MINUTES_PER_DAY, MON]]);
    expect(dragScheduleEdge(
      { daysOfWeek: [MON], startTime: '18:00', endTime: '00:00' },
      { edge: 'end', anchorDay: segs[0].closingAnchorDay!, shape: 'repeat' },
      { day: MON, minute: 23 * 60 },
    )).toEqual({ patch: { endTime: '23:00', endDayOffset: undefined }, heldBack: false });
  });

  it('wraps a multi-day span past Saturday into Sunday', () => {
    // Friday 18:00 until Monday 08:00, as one stretch this time.
    const segs = shape({ daysOfWeek: [FRI], startTime: '18:00', endTime: '08:00', endDayOffset: 3 });
    expect(segs).toEqual([
      [SUN, 0, MINUTES_PER_DAY, true, true],
      [MON, 0, 480, true, false],
      [FRI, 1080, MINUTES_PER_DAY, false, true],
      [SAT, 0, MINUTES_PER_DAY, true, true],
    ]);
  });
});

describe('subtractRanges', () => {
  const r = (startMin: number, endMin: number) => ({ startMin, endMin });

  it('returns the base untouched when nothing overlaps', () => {
    expect(subtractRanges(r(100, 200), [r(0, 50), r(300, 400)])).toEqual([r(100, 200)]);
  });

  it('punches a hole in the middle', () => {
    expect(subtractRanges(r(0, 300), [r(100, 200)])).toEqual([r(0, 100), r(200, 300)]);
  });

  it('trims from either end', () => {
    expect(subtractRanges(r(100, 300), [r(0, 150)])).toEqual([r(150, 300)]);
    expect(subtractRanges(r(100, 300), [r(250, 400)])).toEqual([r(100, 250)]);
  });

  it('removes the range entirely when fully covered', () => {
    expect(subtractRanges(r(100, 200), [r(50, 250)])).toEqual([]);
  });
});

describe('emptyScheduleReason', () => {
  it('is null for a window that gives some time', () => {
    expect(emptyScheduleReason({ startTime: '09:00', endTime: '17:00' })).toBeNull();
    expect(emptyScheduleReason(undefined)).toBeNull();
  });

  it('says never for a clock window that can never show', () => {
    expect(emptyScheduleReason({ daysOfWeek: [0, 1, 2, 3, 4, 5, 6], invert: true })).toBe('never');
  });
});

describe('dragScheduleEdge', () => {
  const OSLO = { latitude: 59.91, longitude: 10.75, timezone: 'Europe/Oslo' };
  const TROMSO = { latitude: 69.65, longitude: 18.96, timezone: 'Europe/Oslo' };
  const endOf = (anchorDay: number, shape: EdgeDrag['shape'] = 'repeat'): EdgeDrag => ({ edge: 'end', anchorDay, shape });
  const startOf = (anchorDay: number): EdgeDrag => ({ edge: 'start', anchorDay, shape: 'repeat' });
  const clock = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  /** The window after a patch, and the lit minutes on a row. */
  const lit = (schedule: ModuleSchedule, day: number) =>
    computeWeekSegments(schedule).filter((s) => s.day === day).map((s) => [s.startMin, s.endMin]);

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    rememberHouseholdPlace(null);
  });

  describe('plain clock windows land where they are dropped, as before', () => {
    it('drags an end onto the next morning, and back onto its own day', () => {
      const schedule = { daysOfWeek: [MON], startTime: '09:00', endTime: '17:00' };
      expect(dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute: 360 }))
        .toEqual({ patch: { endTime: '06:00', endDayOffset: undefined }, heldBack: false });
      expect(dragScheduleEdge(schedule, endOf(MON), { day: MON, minute: 1200 }))
        .toEqual({ patch: { endTime: '20:00', endDayOffset: undefined }, heldBack: false });
      // Behind its own start: the shortest window, never a wrap to a full day.
      expect(dragScheduleEdge(schedule, endOf(MON), { day: MON, minute: 480 }).patch?.endTime).toBe('09:15');
      // Days on: capped at 24 hours, stored as equal times.
      expect(dragScheduleEdge(schedule, endOf(MON), { day: THU, minute: 600 }).patch?.endTime).toBe('09:00');
    });

    it('moves a start along its row', () => {
      expect(dragScheduleEdge({ startTime: '09:00', endTime: '17:00' }, startOf(MON), { day: TUE, minute: 18 * 60 }))
        .toEqual({ patch: { startTime: '18:00' }, heldBack: false });
    });

    it('drags a span to the day it should end on', () => {
      const span = { daysOfWeek: [MON], startTime: '08:00', endTime: '20:00', endDayOffset: 1 };
      expect(dragScheduleEdge(span, endOf(MON, 'span'), { day: THU, minute: 1200 }))
        .toEqual({ patch: { endTime: '20:00', endDayOffset: 3 }, heldBack: false });
    });

    it('stops a span at the end of its last day rather than wrapping to its own start day', () => {
      // Sunday 08:00, dragged to the far end of Saturday. "00:00" on day 7 has
      // no offset to be stored under; it used to save as a 16-hour window,
      // and then as 11:59 PM. An empty end is the end of its day: midnight.
      const span = { daysOfWeek: [SUN], startTime: '08:00', endTime: '20:00', endDayOffset: 2 };
      const { patch, heldBack } = dragScheduleEdge(span, endOf(SUN, 'span'), { day: SAT, minute: MINUTES_PER_DAY });
      expect(patch).toEqual({ endTime: undefined, endDayOffset: 6 });
      expect(heldBack).toBe(false);
      const after = { ...span, ...patch };
      expect(lit(after, SUN)).toEqual([[480, MINUTES_PER_DAY]]);
      expect(lit(after, SAT)).toEqual([[0, MINUTES_PER_DAY]]);
      // The grip on Saturday's end still knows which window it closes.
      expect(computeWeekSegments(after).find((s) => s.day === SAT)?.closingAnchorDay).toBe(SUN);
      expect(describeSchedule(after, t, 'en-US', '12h').short).toBe('Sun, 8:00 AM until the end of the day 6 days later');
    });

    it('takes a span from that midnight back to a set time', () => {
      const span = { daysOfWeek: [SUN], startTime: '08:00', endDayOffset: 6 };
      expect(dragScheduleEdge(span, endOf(SUN, 'span'), { day: SAT, minute: 22 * 60 }))
        .toEqual({ patch: { endTime: '22:00', endDayOffset: 6 }, heldBack: false });
    });

    it('stops a span from midnight a quarter hour short of the whole week', () => {
      // A whole week is "always on", which is what no schedule already means.
      const span = { daysOfWeek: [SUN], startTime: '00:00', endTime: '20:00', endDayOffset: 2 };
      expect(dragScheduleEdge(span, endOf(SUN, 'span'), { day: SAT, minute: MINUTES_PER_DAY }).patch)
        .toEqual({ endTime: '23:45', endDayOffset: 6 });
    });

    it('runs a span that starts midweek to the end of the sixth day after it', () => {
      const span = { daysOfWeek: [WED], startTime: '18:00', endTime: '20:00', endDayOffset: 1 };
      // Tuesday is the sixth day after Wednesday; the pointer at its end.
      const { patch } = dragScheduleEdge(span, endOf(WED, 'span'), { day: TUE, minute: MINUTES_PER_DAY });
      expect(patch).toEqual({ endTime: undefined, endDayOffset: 6 });
      expect(lit({ ...span, ...patch }, TUE)).toEqual([[0, MINUTES_PER_DAY]]);
      expect(lit({ ...span, ...patch }, WED)).toEqual([[1080, MINUTES_PER_DAY]]);
    });
  });

  describe('a sunrise start in Oslo in December', () => {
    // Monday 20 December 2027: sunrise about 9:18 AM. The year's earliest
    // sunrise is 3:54 AM, so a next-morning end reads as "that night" only
    // before 4:00 AM; from 4:00 AM it is the same morning, before sunrise.
    beforeEach(() => {
      rememberHouseholdPlace(OSLO);
      vi.setSystemTime(new Date('2027-12-20T11:00:00Z'));
    });
    const schedule: ModuleSchedule = { daysOfWeek: [MON], startTime: 'sunrise', endTime: '22:00' };

    it('lets the end onto the small hours of the next morning', () => {
      for (const [minute, endTime] of [[MINUTES_PER_DAY, '00:00'], [60, '01:00'], [225, '03:45']] as const) {
        const row = minute === MINUTES_PER_DAY ? MON : TUE;
        const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day: row, minute });
        expect(patch).toEqual({ endTime, endDayOffset: undefined });
        expect(heldBack).toBe(false);
      }
    });

    it('stops at 3:45 AM rather than storing a 6:00 AM that would vanish', () => {
      // The reported drag: onto Tuesday 6:00 AM. "Sunrise until 6:00 AM" is
      // the same morning in Oslo, empty all winter.
      const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute: 360 });
      expect(patch).toEqual({ endTime: '03:45', endDayOffset: undefined });
      expect(heldBack).toBe(true);
      const after = { ...schedule, ...patch };
      expect(lit(after, MON)).toEqual([[sunToday()!.sunrise!, MINUTES_PER_DAY]]);
      expect(lit(after, TUE)).toEqual([[0, 225]]);
      expect(emptyScheduleReason(after)).toBeNull();
    });

    it('stops short of 24 hours too, which would be stored as the same clock time as sunrise', () => {
      const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day: WED, minute: 600 });
      expect(patch?.endTime).toBe('03:45');
      expect(heldBack).toBe(true);
    });

    it('keeps the shortest window on the quarter hours too', () => {
      // Dragged back behind a 9:18 AM sunrise: the first quarter hour at least
      // fifteen minutes on, not 9:33 AM.
      expect(dragScheduleEdge(schedule, endOf(MON), { day: MON, minute: 480 }))
        .toEqual({ patch: { endTime: '09:45', endDayOffset: undefined }, heldBack: false });
    });

    it('leaves the same day alone', () => {
      expect(dragScheduleEdge(schedule, endOf(MON), { day: MON, minute: 900 }))
        .toEqual({ patch: { endTime: '15:00', endDayOffset: undefined }, heldBack: false });
    });

    it('never stores a window that does not run where it was dropped', () => {
      // Every slot of the week, from the grip of Monday's window: whatever it
      // stores runs from today's sunrise for exactly the length it was given.
      const sunrise = sunToday()!.sunrise!;
      for (let day = 0; day < 7; day++) {
        for (let minute = 0; minute <= MINUTES_PER_DAY; minute += 15) {
          const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day, minute });
          expect(patch, `${day} ${minute}`).toBeDefined();
          const after = { ...schedule, ...patch };
          const end = clock(patch!.endTime!);
          const closesOnTuesday = end < sunrise;
          const expected = closesOnTuesday
            ? { mon: [[sunrise, MINUTES_PER_DAY]], tue: end === 0 ? [] : [[0, end]] }
            : { mon: [[sunrise, end]], tue: [] };
          // "00:00" closes at the end of Monday's row.
          if (end === 0) expected.mon = [[sunrise, MINUTES_PER_DAY]];
          expect(lit(after, MON), `${day} ${minute}`).toEqual(expected.mon);
          expect(lit(after, TUE), `${day} ${minute}`).toEqual(expected.tue);
          if (!heldBack) {
            const dropped = (((day - MON + 7) % 7) * MINUTES_PER_DAY + minute) % (7 * MINUTES_PER_DAY);
            const reached = closesOnTuesday ? MINUTES_PER_DAY + end : end;
            // Not held back: it is where the pointer is, or at one of the
            // caps (a quarter hour after the start, 24 hours).
            if (dropped >= sunrise + 15 && dropped < sunrise + MINUTES_PER_DAY) expect(reached).toBe(dropped);
          } else {
            // Held back: at the latest the strip can store, 3:45 AM.
            expect(patch!.endTime).toBe('03:45');
          }
        }
      }
    });
  });

  describe('a sunrise start in Oslo in June', () => {
    // Monday 21 June 2027: sunrise at 3:54 AM, the earliest of the year, so a
    // 24-hour window from it would end at 3:54 AM, which as a clock time
    // reads as "that night" (before 4:00 AM) and fits today.
    beforeEach(() => {
      rememberHouseholdPlace(OSLO);
      vi.setSystemTime(new Date('2027-06-21T10:00:00Z'));
    });
    const schedule: ModuleSchedule = { daysOfWeek: [0, 1, 2, 3, 4, 5, 6], startTime: 'sunrise', endTime: '22:00' };

    it('stops on the last quarter hour before 24 hours, and says why', () => {
      const sunrise = sunToday()!.sunrise!;
      expect(sunrise % 15).not.toBe(0);
      // Onto Tuesday 6:00 AM, past the 24-hour mark: it used to store today's
      // sunrise, 3:54 AM, with no line under the strip.
      const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute: 360 });
      expect(patch).toEqual({ endTime: '03:45', endDayOffset: undefined });
      expect(heldBack).toBe(true);
    });

    it('lets the grip rest on 3:45 AM itself without the line', () => {
      expect(dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute: 225 }))
        .toEqual({ patch: { endTime: '03:45', endDayOffset: undefined }, heldBack: false });
    });

    it('lands the same as in December, so the drag does not depend on the season', () => {
      for (const minute of [240, 360, 600]) {
        expect(dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute }).patch?.endTime).toBe('03:45');
      }
    });

    it('still stores the full 24 hours of a set-time start as equal times, with no line', () => {
      const clockWindow = { ...schedule, startTime: '09:10' };
      expect(dragScheduleEdge(clockWindow, endOf(MON), { day: TUE, minute: 600 }))
        .toEqual({ patch: { endTime: '09:10', endDayOffset: undefined }, heldBack: false });
    });
  });

  describe('a sunset after midnight in Tromsø', () => {
    // Tuesday 18 May 2027: the sun sets at 00:22 on Wednesday.
    beforeEach(() => {
      rememberHouseholdPlace(TROMSO);
      vi.setSystemTime(new Date('2027-05-18T10:00:00Z'));
    });

    it('anchors the end of "sunrise until sunset" to the day it opened', () => {
      const segs = computeWeekSegments({ daysOfWeek: [MON], startTime: 'sunrise', endTime: 'sunset' });
      const closing = segs.find((s) => !s.continuesToNext)!;
      expect([closing.day, closing.startMin, closing.endMin]).toEqual([TUE, 0, 22]);
      expect(closing.closingAnchorDay).toBe(MON);
    });

    it('drags that end to the clock time under the pointer', () => {
      // It used to anchor on Tuesday, so 00:30 Tuesday read as before the
      // start and stored a quarter hour after sunrise.
      const schedule = { daysOfWeek: [MON], startTime: 'sunrise', endTime: 'sunset' };
      const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute: 30 });
      expect(patch).toEqual({ endTime: '00:30', endDayOffset: undefined });
      expect(heldBack).toBe(false);
      expect(lit({ ...schedule, ...patch }, TUE)).toEqual([[0, 30]]);
    });

    it('measures from a sunset start after midnight, not from the minutes after it', () => {
      // "Sunset until 6:00 AM" from Monday opens at 00:22 on Tuesday.
      const schedule = { daysOfWeek: [MON], startTime: 'sunset', endTime: '06:00' };
      expect(lit(schedule, TUE)).toEqual([[22, 360]]);
      const segs = computeWeekSegments(schedule);
      expect(segs[0].closingAnchorDay).toBe(MON);
      const { patch, heldBack } = dragScheduleEdge(schedule, endOf(MON), { day: TUE, minute: 420 });
      expect(patch).toEqual({ endTime: '07:00', endDayOffset: undefined });
      expect(heldBack).toBe(false);
      expect(lit({ ...schedule, ...patch }, TUE)).toEqual([[22, 420]]);
    });

    it('will not move a sunset start after midnight to a set time, which would open a day earlier', () => {
      const schedule = { daysOfWeek: [MON], startTime: 'sunset', endTime: '06:00' };
      expect(dragScheduleEdge(schedule, startOf(MON), { day: TUE, minute: 60 })).toEqual({ heldBack: true });
    });
  });

  describe('a sunrise end, dragging the start', () => {
    it('stops the start where "a set time until sunrise" still runs overnight', () => {
      // Tromsø on 15 March 2027, sunrise about 6 AM. The year's latest
      // sunrise is 11:24 AM, so "10:00 AM until sunrise" is the same morning:
      // empty today. 11:30 AM is the nearest start that still runs to
      // tomorrow's sunrise.
      rememberHouseholdPlace(TROMSO);
      vi.setSystemTime(new Date('2027-03-15T11:00:00Z'));
      const latest = sunThroughTheYear()!.sunrise!.latest;
      expect(latest).toBeGreaterThan(600);
      const schedule = { daysOfWeek: [MON], startTime: '15:00', endTime: 'sunrise' };
      const { patch, heldBack } = dragScheduleEdge(schedule, startOf(MON), { day: MON, minute: 600 });
      expect(heldBack).toBe(true);
      expect(patch?.startTime).toBe('11:30');
      const after = { ...schedule, ...patch };
      expect(lit(after, MON)).toEqual([[690, MINUTES_PER_DAY]]);
      expect(lit(after, TUE)).toEqual([[0, sunToday()!.sunrise!]]);
    });
  });
});

describe('fittingHourTicks', () => {
  const widths = (w: number) => ({ 0: w, 6: w, 12: w, 18: w, 24: w });

  it('labels every six hours where there is room', () => {
    expect(fittingHourTicks(widths(26), 169)).toEqual([0, 6, 12, 18, 24]);
  });

  it('leaves out the in-between hours rather than let a label wrap or touch its neighbour', () => {
    // "00 Uhr" is about 26 px at the strip's size. Four groups deep the track
    // is 61 px: five labels would not fit, nor would three.
    expect(fittingHourTicks(widths(26), 115)).toEqual([0, 12, 24]);
    expect(fittingHourTicks(widths(26), 61)).toEqual([0, 24]);
  });

  it('keeps at least the first hour', () => {
    expect(fittingHourTicks(widths(40), 61)).toEqual([0]);
    expect(fittingHourTicks(widths(80), 61)).toEqual([0]);
  });

  it('leaves 6 px between labels', () => {
    expect(fittingHourTicks(widths(20), 124)).toEqual([0, 6, 12, 18, 24]);
    expect(fittingHourTicks(widths(20), 123)).toEqual([0, 12, 24]);
  });
});
