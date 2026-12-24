import {
  TIMER_VIEWS,
  type MaterializedTimerSession,
  type Routine,
  type RoutineStep,
  type TimerSession,
  type TimerSessionStatus,
  type TimerTargets,
  type TimerView,
} from '@/types/timers';
import { uuid } from './uuid';
import { isCustomIconValue } from './custom-icons';
import { RefusalError, type RefusalOptions } from './refusal';

/**
 * Pure timer/session math shared by the server stores (timer-data.ts), the
 * display overlay, and /remote. No fs / store imports: this module must stay
 * importable from client components: displays materialize the polled session
 * locally every animation tick, so countdown and step advancement work
 * between polls with zero server round-trips.
 */

/**
 * Why a timer request was turned down. Each one has a sentence in the
 * `remote` dictionary under `refusals.timers`, shown on the phone's Timers
 * tab. `timers.badRequest` covers a body the app itself never sends and
 * `timers.invalid` a routine list that fails `validateRoutines`; both keep
 * the exact reason in the English `error`.
 */
export type TimerRefusalCode =
  | 'timers.notRunning'
  | 'timers.routineGone'
  | 'timers.badRequest'
  | 'timers.invalid'
  | 'timers.reload'
  | 'timers.revision';

/** Thrown by the timer routes; the route wrapper answers with its code. */
export class TimerError extends RefusalError {
  constructor(status: number, code: TimerRefusalCode, message: string, options: RefusalOptions = {}) {
    super(status, code, message, options);
    this.name = 'TimerError';
  }
}

/** An emoji or short text, or one of the household's own pictures. */
function validIcon(icon: unknown): boolean {
  return typeof icon === 'string' && (icon.length <= 16 || isCustomIconValue(icon));
}

/** How long a stopped session stays readable, so every reader sees it end. */
export const CANCELLED_LINGER_MS = 15_000;

/**
 * How long an elapsed waitForTap step holds for its "Done!" tap before the
 * routine gives up waiting and moves on. Without a cap, an abandoned hold
 * keeps the session 'running' forever and the full-screen takeover covers
 * every targeted display until someone opens /remote; on a non-touch wall
 * display there is no on-device dismiss path at all.
 */
export const HOLD_AUTO_ADVANCE_MS = 10 * 60_000;

/**
 * How long "Time's up!" stays on the wall with nobody tapping it. A parent
 * who stepped out comes back to it rather than to a clock that says nothing
 * ended; a tap closes it on that display, Stop on the phone or the hub ends
 * it everywhere, and a new timer replaces it. Capped for the same reason as
 * a held step: a wall with no touchscreen has no way to close it.
 */
export const TIMES_UP_HOLD_MS = 10 * 60_000;

const MAX_ROUTINES = 50;
export const MAX_STEPS = 20;
export const MIN_STEP_SEC = 5;
export const MAX_STEP_SEC = 4 * 60 * 60;

/** Why a typed length cannot be used. Each has its own sentence wherever a length is typed. */
export type TimerLengthProblem = 'empty' | 'tooShort' | 'tooLong';

/**
 * The length typed into a minutes box and a seconds box, in whole seconds, or
 * what is wrong with it. The two boxes are added up as they stand, so 90
 * seconds is a minute and a half and 1.5 minutes is too. One empty box counts
 * as 0, so clearing it to type never fights the keyboard; two are nothing
 * typed yet, which is a different thing to say than "too short".
 */
export function readTimerLength(minText: string, secText: string): { seconds: number } | { problem: TimerLengthProblem } {
  if (minText.trim() === '' && secText.trim() === '') return { problem: 'empty' };
  const minutes = Number(minText);
  const seconds = Number(secText);
  const total = Math.round(minutes * 60 + seconds);
  if (Number.isNaN(total)) return { problem: 'empty' };
  if (minutes < 0 || seconds < 0 || total < MIN_STEP_SEC) return { problem: 'tooShort' };
  return total > MAX_STEP_SEC ? { problem: 'tooLong' } : { seconds: total };
}

/**
 * Whether a newly-created timer chimes when it finishes. Quick timers used to
 * default to silence while routines defaulted to sound, so the same "Sound"
 * chip started in opposite states on two screens of the same tab.
 */
export const DEFAULT_TIMER_SOUND = true;

/**
 * The quick lengths a timer can be started with in one tap, in seconds: the
 * phone's Timers tab and the wall's Timers sheet offer the same six.
 */
export const QUICK_TIMER_PRESETS_SEC = [30, 60, 120, 300, 600, 900] as const;

/** How long a routine runs with every step taken at its own length, in seconds. */
export function routineTotalSec(routine: Pick<Routine, 'steps'>): number {
  return routine.steps.reduce((sum, s) => sum + s.durationSec, 0);
}

/**
 * Where a timer started from a wall shows: on that display alone, so the
 * kitchen starting a pasta timer never takes over the kids' room. A hub with
 * no display list has one display, which `all` covers (and which a display
 * without an id of its own matches).
 */
export function wallTimerTargets(displayId: string | undefined, hasDisplayList: boolean): TimerTargets {
  return hasDisplayList && displayId ? [displayId] : 'all';
}

/**
 * Lazily materialize a session at `now`: advance past fully-elapsed
 * auto-advance steps, hold on an elapsed waitForTap step, flip to 'done'
 * past the last step, and expire finished sessions after the linger window.
 *
 * Pure: persisting the result is optional because the derivation is
 * idempotent: every reader materializing the same raw session at a later
 * `now` reaches the same (or a further-advanced) state.
 */
export function materializeSession(
  session: TimerSession | null,
  now: number,
): MaterializedTimerSession | null {
  if (!session) return null;

  if (session.status !== 'running') {
    const endedAt = session.completedAt ?? session.startedAt;
    const lingerMs = session.status === 'done' ? TIMES_UP_HOLD_MS : CANCELLED_LINGER_MS;
    if (now - endedAt > lingerMs) return null;
    return { ...session, awaitingTap: false };
  }

  // While paused the countdown is frozen at the pause instant, but steps
  // whose time fully elapsed BEFORE the pause still advance, so pausing a
  // moment after a step ended can't resurrect it.
  const effectiveNow = session.pausedAt ?? now;

  let { stepIndex, stepStartedAt } = session;
  let status: TimerSessionStatus = session.status;
  let completedAt = session.completedAt;
  let awaitingTap = false;

  while (stepIndex < session.steps.length) {
    const step = session.steps[stepIndex];
    const durMs = step.durationSec * 1000;
    if (effectiveNow - stepStartedAt < durMs) break;
    if (step.waitForTap) {
      const heldMs = effectiveNow - (stepStartedAt + durMs);
      if (heldMs < HOLD_AUTO_ADVANCE_MS) {
        awaitingTap = true;
        break;
      }
      // Unattended past the cap: advance as if Done was tapped when the cap
      // expired, so the takeover is time-bounded even when nobody taps.
      stepStartedAt += durMs + HOLD_AUTO_ADVANCE_MS;
      stepIndex += 1;
      continue;
    }
    stepStartedAt += durMs;
    stepIndex += 1;
  }

  if (stepIndex >= session.steps.length) {
    status = 'done';
    // The session finished the moment the last step's time elapsed, not when
    // someone happened to read it, keeps the celebration window honest.
    completedAt = stepStartedAt;
    if (now - completedAt > TIMES_UP_HOLD_MS) return null;
  }

  return { ...session, stepIndex, stepStartedAt, status, completedAt, awaitingTap };
}

/** A time at which a running timer has something to say by itself. */
export interface TimerMoment {
  at: number;
  stepIndex: number;
  /** The step is over and waits for its "Done!" tap. False when the timer is over. */
  waiting: boolean;
}

/**
 * The first such time after `since`, or null for a timer that is paused, over
 * or has said all it will. One step running into the next is not one: the
 * walls show it and nobody has to do anything. Neither is the end of a last
 * step nobody tapped, since that was already said when the waiting began.
 */
export function nextTimerMoment(session: TimerSession, since: number): TimerMoment | null {
  if (session.status !== 'running' || session.pausedAt !== undefined) return null;
  let at = session.stepStartedAt;
  for (let stepIndex = session.stepIndex; stepIndex < session.steps.length; stepIndex++) {
    const step = session.steps[stepIndex];
    const waiting = step.waitForTap === true;
    at += step.durationSec * 1000;
    if ((waiting || stepIndex === session.steps.length - 1) && at > since) return { at, stepIndex, waiting };
    if (waiting) at += HOLD_AUTO_ADVANCE_MS;
  }
  return null;
}

export interface StartSessionInput {
  kind: 'routine' | 'quick';
  routine?: Routine;
  /** Quick timers only. */
  durationSec?: number;
  targets: TimerTargets;
  /** Overrides the routine's own view; required for quick timers. */
  view?: TimerView;
  sound?: boolean;
  /** False keeps the timer out of the full-screen takeover. Defaults to on. */
  fullScreen?: boolean;
}

export function startSession(input: StartSessionInput, now: number): TimerSession {
  const base = {
    id: uuid(),
    stepIndex: 0,
    stepStartedAt: now,
    targets: input.targets,
    startedAt: now,
    status: 'running' as const,
    // Written only when it is off, so a session file from before this
    // setting, and every session that never asks, reads the same as it
    // always did.
    ...(input.fullScreen === false ? { fullScreen: false } : {}),
  };
  if (input.kind === 'routine') {
    const routine = input.routine!;
    return {
      ...base,
      kind: 'routine',
      name: routine.name,
      icon: routine.icon,
      view: input.view ?? routine.view,
      steps: routine.steps.map((s) => ({ ...s })),
      sound: input.sound ?? routine.sound ?? true,
    };
  }
  return {
    ...base,
    kind: 'quick',
    view: input.view ?? 'face',
    steps: [{ id: 'quick', label: '', icon: '⏱️', durationSec: input.durationSec! }],
    quickSec: input.durationSec!,
    sound: input.sound ?? false,
  };
}

/**
 * The length a quick timer is named after: what it was started with.
 *
 * A minute added or taken off changes the step's own length, and a "5 minute
 * timer" that turns into a "6 minute timer" (or a "4:23 timer") reads as a
 * different timer. A session saved before the length was kept falls back to
 * its step.
 */
export function quickTimerLengthSec(s: Pick<TimerSession, 'quickSec' | 'steps'>): number {
  return s.quickSec ?? s.steps[0]?.durationSec ?? 0;
}

export function pauseSession(s: TimerSession, now: number): TimerSession {
  if (s.status !== 'running' || s.pausedAt !== undefined) return s;
  return { ...s, pausedAt: now };
}

export function resumeSession(s: TimerSession, now: number): TimerSession {
  if (s.status !== 'running' || s.pausedAt === undefined) return s;
  const { pausedAt, ...rest } = s;
  return { ...rest, stepStartedAt: s.stepStartedAt + (now - pausedAt) };
}

/**
 * Advance to the next step right now. Serves both the manual "skip" control
 * and the "Done!" tap on a waitForTap step; they are the same transition.
 * Resuming from pause is implied: a skipped-to step starts counting at `now`.
 */
export function advanceStep(s: TimerSession, now: number): TimerSession {
  if (s.status !== 'running') return s;
  const nextIndex = s.stepIndex + 1;
  if (nextIndex >= s.steps.length) {
    const { pausedAt, ...rest } = s;
    void pausedAt;
    return { ...rest, stepIndex: nextIndex, status: 'done', completedAt: now };
  }
  const { pausedAt, ...rest } = s;
  void pausedAt;
  return { ...rest, stepIndex: nextIndex, stepStartedAt: now };
}

/**
 * Give the current step another minute. On an awaiting-tap hold (or any
 * overshoot), the result is always a full 60s of remaining time from now;
 * a plain `+= 60_000` would silently do nothing once the overshoot exceeded
 * a minute, making the control appear dead.
 */
export function addMinute(s: TimerSession, now: number): TimerSession {
  if (s.status !== 'running') return s;
  const step = s.steps[s.stepIndex];
  if (!step) return s;
  const effectiveNow = s.pausedAt ?? now;
  const elapsed = effectiveNow - s.stepStartedAt;
  const remaining = step.durationSec * 1000 - elapsed;
  // Grow the step rather than slide its start, so a dial drawn against the
  // step's own length becomes a six minute dial when a minute goes on a five
  // minute timer. Sliding the start left the dial full for the extra minute
  // and then draining over the old length, which reads as a stuck timer.
  //
  // A step already overshot (one waiting for a tap) revives with a whole
  // minute rather than a minute on top of a debt it has already run past.
  const nextRemaining = Math.max(remaining + 60_000, 60_000);
  const durationSec = Math.round((elapsed + nextRemaining) / 1000);
  return { ...s, steps: s.steps.map((st, i) => (i === s.stepIndex ? { ...st, durationSec } : st)) };
}

/** Where a running session has got to, for anything that draws it. */
export interface TimerProgress {
  /** The step being counted, absent once the session is no longer running. */
  step?: RoutineStep;
  remainingMs: number;
  /** Remaining share of the step, 0..1. */
  fraction: number;
  paused: boolean;
}

/**
 * The countdown as of `now`.
 *
 * Shared by the takeover and the Quick Timer module, which must not disagree
 * about the number on screen by a rounding rule.
 */
export function sessionProgress(
  live: MaterializedTimerSession | null,
  now: number,
): TimerProgress {
  const paused = live?.pausedAt !== undefined;
  const step = live && live.status === 'running' ? live.steps[live.stepIndex] : undefined;
  if (!live || !step) return { step: undefined, remainingMs: 0, fraction: 0, paused };
  const durMs = step.durationSec * 1000;
  const effectiveNow = live.pausedAt ?? now;
  const remainingMs = live.awaitingTap
    ? 0
    : Math.max(0, durMs - (effectiveNow - live.stepStartedAt));
  // A nudge changes the step's own length, so remaining cannot exceed it; the
  // clamp and the zero check only guard a session saved in an impossible shape.
  const fraction = durMs > 0 ? Math.min(1, Math.max(0, remainingMs / durMs)) : 0;
  return { step, remainingMs, fraction, paused };
}

/** What "-1 min" takes off. */
const MINUTE_MS = 60_000;
/** The least "-1 min" leaves on the clock, in the whole seconds the clock shows. */
const LEAST_LEFT_AFTER_SUBTRACT_SEC = 60;

/**
 * Whether a minute may come off a step with `remainingMs` to go: only while
 * the clock shows 2:00 or more, so a press always leaves at least 1:00.
 *
 * Under that, one tap at 1:03 would leave 0:03, and a child could run a
 * grown-up's timer down with plain taps while Stop asks for a hold. The wall
 * offers "-1 min" by this rule and the hub takes the press by the same one,
 * so a press made on the wall just before the button went is turned down
 * when it arrives just after. Judged on the seconds the clock shows (rounded
 * up, as `formatRemaining` does), so the button goes as 2:00 turns to 1:59.
 * A step waiting for its "Done!" has nothing left and never takes one.
 */
export function canSubtractMinute(remainingMs: number): boolean {
  return Math.ceil((remainingMs - MINUTE_MS) / 1000) >= LEAST_LEFT_AFTER_SUBTRACT_SEC;
}

/**
 * Take a minute off the running step, while `canSubtractMinute` allows it.
 *
 * Otherwise the press does nothing. The wall already hides the button then,
 * but it judges on its own clock before the press leaves: one made at 2:00.2
 * can arrive at 1:59.9, and leaving the timer under a minute is not what the
 * button offered.
 */
export function subtractMinute(s: TimerSession, now: number): TimerSession {
  if (s.status !== 'running') return s;
  const step = s.steps[s.stepIndex];
  if (!step) return s;
  const effectiveNow = s.pausedAt ?? now;
  const elapsed = effectiveNow - s.stepStartedAt;
  const remaining = step.durationSec * 1000 - elapsed;
  if (!canSubtractMinute(remaining)) return s;
  // The mirror of `addMinute`: shrink the step, so the dial becomes a four
  // minute dial rather than jumping forward against a five minute one.
  const durationSec = Math.round((elapsed + remaining - MINUTE_MS) / 1000);
  return { ...s, steps: s.steps.map((st, i) => (i === s.stepIndex ? { ...st, durationSec } : st)) };
}

/**
 * Turn this session's chimes on or off.
 *
 * Stored on the session rather than held in the overlay, because a timer is
 * one household thing shown on every wall at once: silencing it on the one
 * you are standing at has to silence it everywhere, and has to survive the
 * next heartbeat rather than being undone by it.
 *
 * It does not reach back into the routine or the module that started the
 * timer; the next one starts with whatever those say, which is what "on the
 * fly" means.
 */
export function toggleSound(s: TimerSession): TimerSession {
  return { ...s, sound: !s.sound };
}

/**
 * Whether a session belongs on this display.
 *
 * `undefined` is the single-display route, which has no id to match
 * and therefore shows every session.
 */
export function sessionTargetsDisplay(
  session: Pick<TimerSession, 'targets'> | null,
  displayId: string | undefined,
): boolean {
  if (!session) return true;
  if (session.targets === 'all') return true;
  if (displayId === undefined) return true;
  return session.targets.includes(displayId);
}

/** Stop a running timer, or end a finished one's "Time's up!" everywhere. */
export function cancelSession(s: TimerSession, now: number): TimerSession {
  if (s.status === 'cancelled') return s;
  return { ...s, status: 'cancelled', completedAt: now };
}

/**
 * Whether a control press was made looking at the session the hub holds. A
 * press may name the session it saw and, for a "Done!" tap, the step: the
 * hub's timer can be replaced, or its step moved on, between a screen's last
 * read and the press, and a press that names neither lands on whatever is
 * there. A press that names nothing is taken as it is.
 */
export function pressIsForSession(
  live: Pick<TimerSession, 'id' | 'stepIndex'>,
  press: { sessionId?: unknown; stepIndex?: unknown },
): boolean {
  if (press.sessionId !== undefined && press.sessionId !== live.id) return false;
  if (press.stepIndex !== undefined && press.stepIndex !== live.stepIndex) return false;
  return true;
}

/** Returns an error message, or null when the routine list is valid. */
export function validateRoutines(routines: unknown): string | null {
  if (!Array.isArray(routines)) return 'routines must be an array';
  if (routines.length > MAX_ROUTINES) return `too many routines (max ${MAX_ROUTINES})`;
  const seen = new Set<string>();
  for (const r of routines as Routine[]) {
    if (!r || typeof r !== 'object') return 'invalid routine';
    if (typeof r.id !== 'string' || !r.id || r.id.length > 64) return 'invalid routine id';
    if (seen.has(r.id)) return 'duplicate routine id';
    seen.add(r.id);
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > 60) {
      return 'routine name must be 1-60 characters';
    }
    if (r.icon !== undefined && !validIcon(r.icon)) {
      return 'invalid routine icon';
    }
    if (!TIMER_VIEWS.includes(r.view)) return 'invalid routine view';
    if (r.sound !== undefined && typeof r.sound !== 'boolean') return 'invalid routine sound';
    if (!Array.isArray(r.steps) || r.steps.length < 1 || r.steps.length > MAX_STEPS) {
      return `routines need 1-${MAX_STEPS} steps`;
    }
    const stepIds = new Set<string>();
    for (const step of r.steps) {
      if (!step || typeof step !== 'object') return 'invalid step';
      if (typeof step.id !== 'string' || !step.id || step.id.length > 64) return 'invalid step id';
      if (stepIds.has(step.id)) return 'duplicate step id';
      stepIds.add(step.id);
      if (typeof step.label !== 'string' || !step.label.trim() || step.label.length > 60) {
        return 'step name must be 1-60 characters';
      }
      if (!validIcon(step.icon)) return 'invalid step icon';
      if (
        typeof step.durationSec !== 'number' ||
        !Number.isInteger(step.durationSec) ||
        step.durationSec < MIN_STEP_SEC ||
        step.durationSec > MAX_STEP_SEC
      ) {
        return `step length must be ${MIN_STEP_SEC}s to 4h`;
      }
      if (step.waitForTap !== undefined && typeof step.waitForTap !== 'boolean') {
        return 'invalid waitForTap';
      }
    }
  }
  return null;
}

/** Validate a targets value from a request body. */
export function isValidTargets(targets: unknown): targets is TimerTargets {
  if (targets === 'all') return true;
  return (
    Array.isArray(targets) &&
    targets.length > 0 &&
    targets.length <= 64 &&
    targets.every((t) => typeof t === 'string' && t.length > 0 && t.length <= 64)
  );
}
