/**
 * The sleep-schedule window predicate plus segment computation for the
 * sleep-settings 24-hour preview bar.
 *
 * `isMinuteInScheduleWindow` is the single source of truth for window
 * membership on a clock face: `computeTimelineSegments` draws the preview
 * from it. `useSleepManager` runs `isInstantInScheduleWindow`, which applies
 * the same minutes to real instants and so agrees with the preview on every
 * night except the two a year when the clock jumps.
 * Segment precedence mirrors `useSleepManager`'s timer: the sleep schedule is
 * checked before the dim schedule, so where the two windows overlap the
 * display is off, not dimmed. Idle dimming is time-independent and cannot be
 * drawn on a clock; the preview component notes it in the legend instead.
 *
 * `advanceSleepState` is that timer's tick itself: the ordered rungs that
 * decide, every ten seconds, whether the display wakes, dims or sleeps.
 */

import { minutesToClockTime, parseTimeToMinutes } from './clock-time';
import { addIsoDays } from './iso-date';
import { parseDateInTZ, wallClockParts } from './timezone';

/**
 * Default for `SleepSettings.wakeHoldMinutes`: how long an explicit wake
 * (touch, remote wake, remote navigation, remote brightness) holds off a
 * sleep/dim schedule window before it re-asserts. Lives here rather than in
 * `useSleepManager` so the settings-form transforms (plain lib) don't have
 * to import a 'use client' hook module for one constant.
 */
export const DEFAULT_WAKE_HOLD_MINUTES = 5;

export type TimelineState = 'bright' | 'dim' | 'off';

export interface TimelineSegment {
  state: TimelineState;
  /** Minutes from midnight, inclusive. */
  startMin: number;
  /** Minutes from midnight, exclusive. Segments tile [0, 1440]. */
  endMin: number;
}

export interface ScheduleWindow {
  startTime: string; // "HH:MM"
  endTime: string;
}

/**
 * Same-day and overnight window membership: start inclusive, end exclusive,
 * start === end is a zero-length window that matches nothing, and an
 * unparseable time makes the window match nothing (fail-safe: never dim or
 * sleep on garbage input).
 *
 * The timeline preview evaluates it directly, and `isInstantInScheduleWindow`
 * (the runtime's test) keeps the same edges, so the preview cannot disagree
 * with the display about when a window starts or ends.
 */
export function isMinuteInScheduleWindow(window: ScheduleWindow, minute: number): boolean {
  const start = parseTimeToMinutes(window.startTime);
  const end = parseTimeToMinutes(window.endTime);
  if (start === null || end === null) return false;
  if (start <= end) return minute >= start && minute < end;
  return minute >= start || minute < end;
}

/**
 * Whether `instant` falls inside a run of the window, judged on real instants
 * rather than the wall-clock minute. Each run opens at its start time and
 * closes at its end time as the household's clock reads them (converted with
 * `parseDateInTZ`), and once open it stays open until that real end even if
 * the clock steps back. On fall-back night a 01:30 to 06:00 window opens at
 * the first 01:30 and keeps the display asleep through the repeated hour,
 * where the minute test alone reads 01:00 to 01:29 as outside it. A start or
 * end in the hour spring-forward skips moves on by the size of the skip, so
 * the run still ends and keeps its usual length. On every other night this
 * agrees with `isMinuteInScheduleWindow`, edges included.
 *
 * Without a timezone the machine's own clock is the household's.
 */
export function isInstantInScheduleWindow(window: ScheduleWindow, instant: Date, timezone?: string): boolean {
  const start = parseTimeToMinutes(window.startTime);
  const end = parseTimeToMinutes(window.endTime);
  if (start === null || end === null || start === end) return false;
  const nowMs = instant.getTime();
  const today = wallClockParts(instant, timezone).isoDate;
  // A run lasts under a day, so only one that opened today or yesterday
  // (household calendar) can still be open.
  for (const opensOn of [addIsoDays(today, -1), today]) {
    const closesOn = end > start ? opensOn : addIsoDays(opensOn, 1);
    const opens = parseDateInTZ(`${opensOn}T${minutesToClockTime(start)}`, timezone).getTime();
    const closes = parseDateInTZ(`${closesOn}T${minutesToClockTime(end)}`, timezone).getTime();
    if (nowMs >= opens && nowMs < closes) return true;
  }
  return false;
}

/**
 * Tile the 24-hour day into contiguous bright/dim/off segments for the given
 * schedule windows (pass only the enabled ones). Always returns at least one
 * segment; with no windows the whole day is a single bright segment.
 */
export function computeTimelineSegments(
  dimWindow?: ScheduleWindow,
  sleepWindow?: ScheduleWindow,
): TimelineSegment[] {
  const stateAt = (minute: number): TimelineState => {
    if (sleepWindow && isMinuteInScheduleWindow(sleepWindow, minute)) return 'off';
    if (dimWindow && isMinuteInScheduleWindow(dimWindow, minute)) return 'dim';
    return 'bright';
  };

  // State can only change at a window edge (or midnight), so evaluate once
  // per boundary interval instead of per minute, then merge equal neighbors.
  // A window with an unparseable time contributes no boundaries; it also
  // matches no minute above, so it simply doesn't exist.
  const boundaries = new Set<number>([0, 1440]);
  for (const w of [dimWindow, sleepWindow]) {
    if (!w) continue;
    const start = parseTimeToMinutes(w.startTime);
    const end = parseTimeToMinutes(w.endTime);
    if (start === null || end === null) continue;
    boundaries.add(start);
    boundaries.add(end);
  }
  const sorted = [...boundaries].sort((a, b) => a - b);

  const segments: TimelineSegment[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const startMin = sorted[i];
    const endMin = sorted[i + 1];
    if (startMin === endMin) continue;
    const state = stateAt(startMin);
    const prev = segments[segments.length - 1];
    if (prev && prev.state === state) {
      prev.endMin = endMin;
    } else {
      segments.push({ state, startMin, endMin });
    }
  }
  return segments;
}

/** How bright a dimmed display stays when the settings do not say. */
export const DEFAULT_DIM_BRIGHTNESS = 20;

/** Whether the last tick found each schedule window open. */
export interface SleepWindowFlags {
  wasInSleepWindow: boolean;
  wasInDimWindow: boolean;
}

/** Everything one tick of the sleep timer reads. */
export interface SleepTickInputs {
  /** The sleep settings as they stand now. */
  sleep: {
    dimAfterMinutes: number;
    sleepAfterMinutes: number;
    dimBrightness?: number;
    schedule?: ScheduleWindow;
    dimSchedule?: ScheduleWindow;
  };
  /** The household's time zone; without one, this machine's clock. */
  timezone?: string;
  /** Whether dimming and sleeping after a stretch with no touches is on. */
  idleDimEnabled: boolean;
  /** Epoch ms until which a held wake keeps the display on; 0 for no hold. */
  wakeHoldUntil: number;
  /** The brightness someone chose (1 to 99), or null for full. */
  chosenLevel: number | null;
  /** How long since the last touch, in ms. */
  idleMs: number;
  /** Something open (a recipe) asks the screen to stay awake. */
  stayAwake: boolean;
  /**
   * One of the display's own screens is its screensaver. Resting on it is
   * worth a dim whatever brightness somebody chose: the wall then shows
   * something else, at no more than the chosen level.
   */
  restsOnScreen: boolean;
  /** The display is fully asleep right now. */
  asleep: boolean;
}

/**
 * The rungs of the tick, in the order they are tried. The first one that
 * applies decides the tick; `nothing` means none did.
 */
export type SleepRung =
  | 'left-sleep-window'
  | 'left-dim-window'
  | 'held'
  | 'sleep-window'
  | 'dim-window'
  | 'stay-awake'
  | 'idle-sleep'
  | 'idle-dim'
  | 'nothing';

/**
 * What the tick asks the display to do.
 *
 * - `wake`: a schedule window ended. Start the idle clock over and bring the
 *   display to its awake level.
 * - `show-awake-level`: bring the display to its awake level and leave the
 *   idle clock alone.
 * - `asleep:schedule`, `dimmed:schedule`, `asleep:idle`, `dimmed:idle`: drop
 *   any brightness on screen and go to that state for that reason.
 * - `reset-idle`: start the idle clock over and change nothing on screen.
 * - `none`: leave everything as it is.
 */
export type SleepTickAction =
  | 'wake'
  | 'show-awake-level'
  | 'asleep:schedule'
  | 'dimmed:schedule'
  | 'asleep:idle'
  | 'dimmed:idle'
  | 'reset-idle'
  | 'none';

export interface SleepTickResult extends SleepWindowFlags {
  /** The rung that decided this tick. */
  rung: SleepRung;
  action: SleepTickAction;
}

/**
 * One tick of the sleep timer as a pure function: given what the last tick
 * saw (`prev`), what is true now (`inputs`) and the time (`now`, epoch ms),
 * say what the display should do and what to remember for the next tick.
 *
 * The rungs are tried top to bottom and the first that applies wins. Their
 * order is the behaviour: each comment below says why its rung sits where it
 * does, and most of them record a bug that the other order caused.
 */
export function advanceSleepState(
  prev: SleepWindowFlags,
  inputs: SleepTickInputs,
  now: number,
): SleepTickResult {
  const { sleep, timezone } = inputs;
  const dimMs = sleep.dimAfterMinutes * 60 * 1000;
  const sleepMs = sleep.sleepAfterMinutes * 60 * 1000;
  const instant = new Date(now);
  const inSleepWindow = !!sleep.schedule && isInstantInScheduleWindow(sleep.schedule, instant, timezone);
  const inDimWindow = !!sleep.dimSchedule && isInstantInScheduleWindow(sleep.dimSchedule, instant, timezone);

  // Leave-window wake detection runs BEFORE the held-wake check: a window
  // ending outranks a standing hold. A hold means "don't sleep yet", not
  // "stay dark past the scheduled wake", and a hold armed while the
  // display is dimmed (remote partial brightness) must not swallow the
  // scheduled morning wake, since nothing else would ever brighten it.
  if (prev.wasInSleepWindow && !inSleepWindow) {
    return {
      rung: 'left-sleep-window',
      action: 'wake',
      wasInSleepWindow: false,
      wasInDimWindow: inDimWindow,
    };
  }

  // Detect leaving a dim schedule window: wake the display. The sleep flag
  // has been brought up to date by now, whichever way this rung goes.
  if (prev.wasInDimWindow && !inDimWindow) {
    return {
      rung: 'left-dim-window',
      action: 'wake',
      wasInSleepWindow: inSleepWindow,
      wasInDimWindow: false,
    };
  }

  // Every rung from here on remembers both windows as they are now.
  const decide = (rung: SleepRung, action: SleepTickAction): SleepTickResult => ({
    rung,
    action,
    wasInSleepWindow: inSleepWindow,
    wasInDimWindow: inDimWindow,
  });

  // A held wake (rule action, sleep-override, or the schedule wake hold)
  // suppresses every automatic transition until it expires: schedule
  // sleep, schedule dim, AND idle; "keep the display on" must not creep
  // back to dimmed while held. State is left untouched on purpose: an
  // explicit sleep during a hold has already cancelled it (forceSleep /
  // brightness 0), so nothing fights here.
  if (now < inputs.wakeHoldUntil) return decide('held', 'none');

  // Fixed sleep schedule takes highest priority: force asleep during window.
  // The action clears the brightness on screen so remote brightness can't
  // prevent full blackout.
  if (inSleepWindow) return decide('sleep-window', 'asleep:schedule');

  // A dim only ever darkens: a chosen brightness already below the dim
  // level stays on screen through an idle or scheduled dim, unless the dim
  // also brings up a screen of its own. That dim runs, and the display draws
  // it no brighter than the chosen level.
  const chosenIsDarker = !inputs.restsOnScreen
    && inputs.chosenLevel !== null
    && inputs.chosenLevel < (sleep.dimBrightness ?? DEFAULT_DIM_BRIGHTNESS);

  // Fixed dim schedule: force dimmed during window.
  // Idle-based sleep is suppressed during dim schedule; the schedule controls behavior.
  // If you want the screen fully off at night, use a sleep schedule.
  if (inDimWindow) {
    return decide('dim-window', chosenIsDarker ? 'show-awake-level' : 'dimmed:schedule');
  }

  // Idle-based transitions run whenever the idle toggle is on; the
  // toggle alone governs them. (A dim schedule used to suppress idle
  // behavior implicitly; that rule was an ersatz for this toggle and was
  // removed when the toggle shipped. The v7 migration seeds
  // idleDimEnabled: false into configs that relied on it.) While a
  // schedule window is active the early returns above win, so schedules
  // still take priority over idle transitions.
  if (!inputs.idleDimEnabled) return decide('nothing', 'none');

  // Cooking mode: an open recipe counts as someone at the wall, so the
  // idle clock starts over from the moment it closes.
  if (inputs.stayAwake) return decide('stay-awake', 'reset-idle');

  if (sleepMs > 0 && inputs.idleMs >= dimMs + sleepMs) return decide('idle-sleep', 'asleep:idle');

  if (inputs.idleMs >= dimMs && !inputs.asleep) {
    // Idle only ever darkens. An explicit sleep (the remote's Sleep, a
    // rule, brightness 0) zeroes the idle clock, so with idle sleep off
    // this branch used to lift it straight back to dimmed on the next
    // tick, and a display cutting its screen's power lit it again. For
    // the same reason a chosen brightness already darker than the dim
    // level is left alone.
    return decide('idle-dim', chosenIsDarker ? 'none' : 'dimmed:idle');
  }

  // Never back to active from here: a touch does that, through the activity
  // listener.
  return decide('nothing', 'none');
}
