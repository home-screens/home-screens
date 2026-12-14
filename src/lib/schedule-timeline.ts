/**
 * Week-long segment computation for the schedule editor's visual strip.
 *
 * The strip is the only description of a schedule the editor shows, so it must
 * never disagree with the display about when a module is on. It therefore does
 * not reimplement the day/time-window rules: it evaluates the real
 * `isModuleVisible` predicate at every schedule boundary across a synthetic
 * week and merges equal neighbours. `invert` and overnight wrapping are handled
 * for free because the predicate handles them.
 *
 * This mirrors `computeTimelineSegments` in `sleep-timeline.ts` (the sleep
 * settings' 24-hour bar), one axis wider.
 */

import { isModuleVisible, resolveWindow, scheduleLeavesTime, scheduleTimeMinutes } from '@/lib/schedule';
import { isSunTime, sunThroughTheYear, sunToday } from '@/lib/sun-clock';
import type { ModuleSchedule } from '@/types/config';

export const MINUTES_PER_DAY = 1440;
const WEEK_MINUTES = 7 * MINUTES_PER_DAY;
/** The strip's grips move in quarter hours. */
export const DRAG_SNAP_MINUTES = 15;

/** Positive modulo; `%` keeps the sign of the dividend, which wraps wrongly. */
const mod = (n: number, m: number) => ((n % m) + m) % m;

export interface WeekSegment {
  /** 0=Sun … 6=Sat, matching `ModuleSchedule.daysOfWeek`. */
  day: number;
  /** Minutes from midnight, inclusive. */
  startMin: number;
  /** Minutes from midnight, exclusive. */
  endMin: number;
  /**
   * The stretch flowed in from the previous day. The renderer squares off the
   * left end to say "this continues", the way a wrapped line of text does.
   */
  continuesFromPrev: boolean;
  /** The stretch flows on into the next day; the right end is squared off. */
  continuesToNext: boolean;
  /**
   * On the piece that ends a stretch, the selected day whose window closes
   * here; `undefined` on every other piece, which has no end to drag.
   *
   * Dragging an end rewrites `endDayOffset`, and the offset is measured from
   * the day that window opened, not from the row the band is drawn on. Two
   * overlapping windows merge into one run on screen, so this cannot be found
   * by chaining backwards through the drawn pieces: that reports whichever
   * window opened earliest and rewrites one the user was not pointing at.
   */
  closingAnchorDay?: number;
}

/**
 * 2024-01-07 is a Sunday, so `anchor.getDay()` equals the `day` index we pass
 * in. Built with local-time `new Date(y, m, d, …)` so the predicate sees the
 * same wall clock the display would. Early January is clear of DST transitions
 * in every zone we support, so no day in the synthetic week is 23 or 25 hours
 * long.
 */
function instantAt(day: number, minute: number): Date {
  return new Date(2024, 0, 7 + day, Math.floor(minute / 60), minute % 60);
}

/**
 * The minutes at which visibility can possibly change within any day: midnight,
 * the window edges, and midnight again. Evaluating once per interval instead of
 * once per minute keeps this to at most three probes per day.
 */
function dayBoundaries(schedule: ModuleSchedule): number[] {
  const set = new Set<number>([0, MINUTES_PER_DAY]);
  for (const time of [schedule.startTime, schedule.endTime]) {
    if (!time) continue;
    const min = scheduleTimeMinutes(time);
    // An unparseable time contributes no boundary. `isModuleVisible` treats it
    // as an open end, and the probes below will report that correctly.
    if (min !== null && min > 0 && min < MINUTES_PER_DAY) set.add(min);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Lit stretches for each day of the week, in day then time order.
 *
 * An always-on schedule yields seven full-day segments, each flagged as
 * continuing in both directions, which the strip draws as seven solid rows.
 */
export function computeWeekSegments(schedule: ModuleSchedule | undefined): WeekSegment[] {
  const bounds = dayBoundaries(schedule ?? {});
  const raw: { day: number; startMin: number; endMin: number }[] = [];

  for (let day = 0; day < 7; day++) {
    let openedAt: number | null = null;
    for (let i = 0; i < bounds.length - 1; i++) {
      const from = bounds[i];
      const to = bounds[i + 1];
      // Probe the middle of the interval: visibility cannot change inside one.
      const on = isModuleVisible(schedule, instantAt(day, Math.floor((from + to) / 2)));
      if (on && openedAt === null) openedAt = from;
      else if (!on && openedAt !== null) {
        raw.push({ day, startMin: openedAt, endMin: from });
        openedAt = null;
      }
    }
    if (openedAt !== null) raw.push({ day, startMin: openedAt, endMin: MINUTES_PER_DAY });
  }

  const startsAtMidnight = new Set(raw.filter((s) => s.startMin === 0).map((s) => s.day));
  const runsToMidnight = new Set(raw.filter((s) => s.endMin === MINUTES_PER_DAY).map((s) => s.day));

  // How far past its start day's midnight a window closes. Not "the span"
  // alone: a close at midnight is drawn at the end of the row before it, and
  // a sunset after midnight closes on the row after its own day.
  const { end, span } = resolveWindow(schedule?.startTime, schedule?.endTime, schedule?.endDayOffset);
  const closes = span * MINUTES_PER_DAY + end;

  return raw.map((s) => {
    const continuesToNext = s.endMin === MINUTES_PER_DAY && startsAtMidnight.has((s.day + 1) % 7);
    return {
      ...s,
      continuesFromPrev: s.startMin === 0 && runsToMidnight.has((s.day + 6) % 7),
      continuesToNext,
      closingAnchorDay: continuesToNext
        ? undefined
        : mod(Math.round((s.day * MINUTES_PER_DAY + s.endMin - closes) / MINUTES_PER_DAY), 7),
    };
  });
}

/** A clock time as a schedule stores it, for a minute of one day. */
function toClock(min: number): string {
  const clamped = Math.max(0, Math.min(MINUTES_PER_DAY - 1, min));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export interface EdgeDrag {
  edge: 'start' | 'end';
  /** For an end, the picked day whose window closes at the grip (`closingAnchorDay`). */
  anchorDay: number;
  shape: 'repeat' | 'span';
}

export interface EdgeDragResult {
  /** What to store, or nothing when the grip cannot move at all. */
  patch?: { startTime?: string; endTime?: string; endDayOffset?: number };
  /**
   * The pointer is somewhere the window cannot be stored to show, because a
   * sun end would read the time as a different day for part of the year, so
   * the grip stopped at the nearest place it can.
   */
  heldBack: boolean;
}

/**
 * `target` if it `fits`, or else the nearest value inside `lo..hi` that does
 * and that lands on the strip's quarter hours (`value + offset` a whole
 * number of them), the lower one on a tie; null when none does. A target off
 * the quarter hours is a cap (24 hours from a sunrise at 9:18), and a grip
 * held back from it should still stop on a time the strip could have shown.
 */
function nearestFit(
  target: number,
  lo: number,
  hi: number,
  fits: (value: number) => boolean,
  offset = 0,
): number | null {
  if (fits(target)) return target;
  const onGrid = target - mod(target + offset, DRAG_SNAP_MINUTES);
  let down = onGrid === target ? target - DRAG_SNAP_MINUTES : onGrid;
  let up = onGrid + DRAG_SNAP_MINUTES;
  while (down >= lo || up <= hi) {
    if (down >= lo && (up > hi || target - down <= up - target)) {
      if (fits(down)) return down;
      down -= DRAG_SNAP_MINUTES;
    } else {
      if (fits(up)) return up;
      up += DRAG_SNAP_MINUTES;
    }
  }
  return null;
}

/**
 * Where a grip dragged in the week strip lands, given the day row and the
 * snapped minute under the pointer.
 *
 * The end is dragged as a length from the start, so it can never land
 * before its own start and the wrap past Saturday needs no special case. A
 * repeating window tops out at 24 hours, which is what stops two picked days
 * ever lighting the same hour; it is stored as equal times, which the
 * predicate reads as a full day (from a sunrise or sunset start, the last
 * quarter hour before 24 hours). A span runs to the end of the sixth day
 * after its start day at the most, the last its offset (0-6) can name. Rows
 * disambiguate direction: measured as a distance around the week, "a little
 * before the start" and "days after it" both come out large.
 *
 * The start moves along its own row only. Letting it change rows would
 * silently repick the day, which is the day chips' job.
 *
 * Either way the result is read back through `resolveWindow`, the rule the
 * wall uses, and kept only if the window it stores runs exactly where the
 * grip was dropped. A repeating window stores no day for its end, and with a
 * sun at the other end a clock time can mean this day or the next depending
 * on the year at home: "sunrise until 6:00 AM" in Oslo is the same morning,
 * so a band dragged to 6:00 AM tomorrow would vanish. Where the stored window
 * would run anywhere else, the grip stops at the nearest point that stores
 * what is drawn, and `heldBack` says so; it says so too when the pointer is
 * past 24 hours from a sun start, the one cap the sun decides.
 */
export function dragScheduleEdge(
  schedule: ModuleSchedule,
  drag: EdgeDrag,
  slot: { day: number; minute: number },
): EdgeDragResult {
  const sun = sunToday();
  const current = resolveWindow(schedule.startTime, schedule.endTime, schedule.endDayOffset, sun);
  const length = (startTime: string | undefined, endTime: string | undefined, endDayOffset: number | undefined) => {
    const w = resolveWindow(startTime, endTime, endDayOffset, sun);
    return { opens: w.start, length: w.span * MINUTES_PER_DAY + w.end - w.start };
  };

  if (drag.edge === 'start') {
    // Tonight's sunset after midnight: the start is drawn on the row after
    // its own day, and no clock time opens a window there.
    if (current.start >= MINUTES_PER_DAY) return { heldBack: true };
    const fits = (minute: number) =>
      length(toClock(minute), schedule.endTime, schedule.endDayOffset).length > 0;
    const minute = nearestFit(slot.minute, 0, MINUTES_PER_DAY, fits);
    if (minute === null) return { heldBack: true };
    return { patch: { startTime: toClock(minute) }, heldBack: minute !== slot.minute };
  }

  const start = current.start;
  const dayDelta = mod(slot.day - drag.anchorDay, 7);
  const minuteDelta = slot.minute - start;
  // A start at today's sunrise or sunset sits between the strip's quarter
  // hours, and so would its shortest window and its 24-hour mark. The end
  // lands on the quarter hours all the same: its shortest is the first one at
  // least a quarter hour after the start, its longest the last one before 24
  // hours. 24 hours itself is the sun's: a clock end at today's 3:54 AM
  // sunrise runs past 24 hours on a day the sun rises earlier.
  const sunStart = isSunTime(schedule.startTime) && (sun?.[schedule.startTime] ?? null) !== null;
  const offGrid = mod(start, DRAG_SNAP_MINUTES);
  const floor = sunStart ? DRAG_SNAP_MINUTES + mod(-offGrid, DRAG_SNAP_MINUTES) : DRAG_SNAP_MINUTES;
  // A span closes at the end of the sixth day after its start day at the
  // latest (Saturday, for a Sunday start): its offset counts at most six days.
  // A span from midnight stops a quarter hour short, since a whole week is
  // "always on", which is what no schedule already means.
  const ceiling = drag.shape === 'span'
    ? (start > 0 ? WEEK_MINUTES - start : WEEK_MINUTES - DRAG_SNAP_MINUTES)
    : MINUTES_PER_DAY - (sunStart ? offGrid || DRAG_SNAP_MINUTES : 0);
  const pointed = dayDelta === 0 && minuteDelta <= 0
    ? floor // dragged back onto or behind its own start
    : dayDelta * MINUTES_PER_DAY + minuteDelta;
  const wanted = Math.min(Math.max(pointed, floor), ceiling);

  const patchFor = (len: number) => {
    const closes = start + len;
    // The end of the sixth day has no clock time under an offset of 0-6
    // ("00:00" seven days on), so it is stored as an empty end, which the
    // rule reads as the end of its day: the strip and the summary then say
    // midnight, not 11:59 PM.
    if (drag.shape === 'span' && closes === WEEK_MINUTES) return { endTime: undefined, endDayOffset: 6 };
    return {
      endTime: toClock(closes % MINUTES_PER_DAY),
      // A repeating window carries no day for its end; the rule reads one.
      endDayOffset: drag.shape === 'span' ? Math.floor(closes / MINUTES_PER_DAY) : undefined,
    };
  };
  const fits = (len: number) => {
    const p = patchFor(len);
    const stored = length(schedule.startTime, p.endTime, p.endDayOffset);
    return stored.opens === start && stored.length === len;
  };
  const len = nearestFit(wanted, floor, ceiling, fits, start);
  if (len === null) return { heldBack: true };
  // Past the 24-hour mark from a sun start, the grip stops short of the
  // pointer because of the sun, wherever that turns out to be.
  const sunCapped = drag.shape === 'repeat' && sunStart && pointed > ceiling;
  return { patch: patchFor(len), heldBack: len !== wanted || sunCapped };
}

/**
 * Why a schedule leaves the week empty, or null when it gives some time.
 *
 * `today`: it names the sun, and today's sunrise or sunset leaves it no time
 * ("sunset until 10:00 PM" on a June evening in Oslo), but some other day of
 * the year at home does. The strip is drawn from today's sun, and calling
 * that "never" would send a parent to change a schedule that is right.
 * `never`: no day of the year has any time, such as hiding during a window
 * that covers the whole week, or a sun window with no location to follow.
 */
export function emptyScheduleReason(schedule: ModuleSchedule | undefined): 'never' | 'today' | null {
  if (!schedule || computeWeekSegments(schedule).length > 0) return null;
  if (!isSunTime(schedule.startTime) && !isSunTime(schedule.endTime)) return 'never';
  const year = sunThroughTheYear();
  return year?.days.some((sun) => scheduleLeavesTime(schedule, sun)) ? 'today' : 'never';
}

/** The hours the strip can label under its rows; 24 is the next midnight. */
export const HOUR_TICKS = [0, 6, 12, 18, 24] as const;

/** Fuller sets first: what is dropped when the labels do not fit beside each other. */
const HOUR_TICK_SETS: readonly (readonly number[])[] = [HOUR_TICKS, [0, 12, 24], [0, 24], [0]];

/** The least room between two labels, in px. */
const HOUR_TICK_GAP = 6;

/**
 * Which hours to label along a track `width` px wide, given each label's own
 * width by hour. The labels are spread from edge to edge (the first at the
 * left, the last at the right) and never wrap, so the fullest set whose
 * labels fit side by side with room between them is kept: "00 Uhr" under a
 * condition four groups deep keeps 00 and 00, rather than breaking every
 * label into "00" over "Uhr". At least the first hour is always kept.
 */
export function fittingHourTicks(widths: Readonly<Record<number, number>>, width: number): readonly number[] {
  for (const set of HOUR_TICK_SETS) {
    const needed = set.reduce((sum, hour) => sum + (widths[hour] ?? 0), 0) + (set.length - 1) * HOUR_TICK_GAP;
    if (needed <= width) return set;
  }
  return HOUR_TICK_SETS[HOUR_TICK_SETS.length - 1];
}

type Range = { startMin: number; endMin: number };

/**
 * `base` minus every range in `holes`, used by the strip's hover preview to
 * draw only the parts a day would *add*. Without it, a ghost band would be
 * drawn underneath an existing solid one and its rounded ends would peek out.
 */
export function subtractRanges(base: Range, holes: Range[]): Range[] {
  let parts: Range[] = [base];
  for (const hole of holes) {
    const next: Range[] = [];
    for (const part of parts) {
      if (hole.endMin <= part.startMin || hole.startMin >= part.endMin) {
        next.push(part);
        continue;
      }
      if (hole.startMin > part.startMin) next.push({ startMin: part.startMin, endMin: hole.startMin });
      if (hole.endMin < part.endMin) next.push({ startMin: hole.endMin, endMin: part.endMin });
    }
    parts = next;
  }
  return parts;
}
