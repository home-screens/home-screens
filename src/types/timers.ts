/**
 * Visual timer / routine sequence types.
 *
 * Routines are family data (like meals and chores), NOT display config: they
 * live in `data/routines.json` and are managed from /remote. A running timer
 * is a `TimerSession`: a snapshot of the routine's steps plus epoch
 * timestamps, so clients derive the countdown locally and editing a routine
 * mid-run can't corrupt the session.
 */

/** Which full-screen takeover rendering a timer uses. */
export type TimerView = 'ring' | 'face' | 'cascade' | 'path';

export const TIMER_VIEWS: TimerView[] = ['ring', 'face', 'cascade', 'path'];

export interface RoutineStep {
  id: string;
  label: string;
  /** Emoji shown in the step bubble/chips. */
  icon: string;
  durationSec: number;
  /**
   * When true the step holds at 0:00 with a big "Done!" tap target instead of
   * auto-advancing, for steps a kid must actually finish (brush teeth),
   * as opposed to steps that just end (quiet reading).
   */
  waitForTap?: boolean;
}

export interface Routine {
  id: string;
  name: string;
  /** Emoji shown on the routine card and takeover header. */
  icon?: string;
  view: TimerView;
  /** Soft chimes on the display while this routine runs. Defaults to on. */
  sound?: boolean;
  steps: RoutineStep[];
}

/** Display ids the session shows on; 'all' covers every display (and a single-display install). */
export type TimerTargets = 'all' | string[];

export type TimerSessionStatus = 'running' | 'done' | 'cancelled';

export interface TimerSession {
  id: string;
  kind: 'routine' | 'quick';
  /** Routine name; absent for quick timers (clients localize "N minute timer"). */
  name?: string;
  icon?: string;
  view: TimerView;
  /** Snapshot of the steps at start time. Quick timers have one synthetic step. */
  steps: RoutineStep[];
  stepIndex: number;
  /**
   * Epoch ms the current step's countdown is anchored to. Resume shifts it
   * forward by the pause; lazy materialization advances it by exactly the
   * elapsed steps' durations so mid-run history stays exact. A nudge leaves
   * it alone and changes the step's own `durationSec` instead, so a dial
   * drawn against that length grows and shrinks with it.
   */
  stepStartedAt: number;
  /** Set while paused; countdown freezes at (pausedAt - stepStartedAt). */
  pausedAt?: number;
  targets: TimerTargets;
  startedAt: number;
  status: TimerSessionStatus;
  /**
   * Set when status leaves 'running'. A finished session lingers 10 minutes
   * for Time's up!, a stopped one 15s so every reader sees it end.
   */
  completedAt?: number;
  /** Soft chimes on nudge / step change / completion. */
  sound: boolean;
  /**
   * Quick timers: the length it was started with, which is what it is named
   * after. The step's own `durationSec` moves with every minute added or
   * taken off.
   */
  quickSec?: number;
  /**
   * Whether a targeted display covers its screen with the timer. Absent means
   * it does, so routines and every timer the phone starts are unaffected.
   *
   * False only reaches here from a Quick Timer module set to stay in its box:
   * the choice has to travel with the session because the takeover has no way
   * to know which module started it, and a module on one display can start a
   * timer on all of them. A display with no Quick Timer module on the screen
   * then shows nothing, which is why the two settings sit together.
   */
  fullScreen?: boolean;
}

/** A session after lazy materialization: what GET /api/timers/session returns. */
export interface MaterializedTimerSession extends TimerSession {
  /** Current step's time is up but it's a waitForTap step holding for "Done!". */
  awaitingTap: boolean;
}
