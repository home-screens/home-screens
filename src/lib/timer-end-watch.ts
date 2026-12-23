/**
 * Notices when a timer runs out. The walls and the phones each work that out
 * for themselves while somebody looks; this is for the phone in a pocket.
 *
 * One timeout for the one timer a household has. Every change to the session
 * goes through `updateSessionAtomic`, which hands it over here, so a pause, a
 * minute more, "Done!" and Stop all move or clear it.
 *
 * On `globalThis`, because the boot hook and each route are bundled apart.
 */
import type { TimerSession } from '@/types/timers';
import { tellPhones } from './tell-phones';
import { nextTimerMoment } from './timer-logic';

/** An end this long ago is still told, for a hub that was restarting just then. Anything older is old news. */
const LATE_MS = 2 * 60_000;
/** The longest wait before looking at the clock again: a Pi has no clock of its own and may be put right by hours after it starts. */
const LOOK_AGAIN_MS = 60_000;

interface WatchState {
  watching: boolean;
  session: TimerSession | null;
  /** The last end that was told, so nothing is told twice. */
  told: { sessionId: string; at: number } | null;
  timeout: ReturnType<typeof setTimeout> | undefined;
}
const key = Symbol.for('home-screens.timer-end-watch.v1');
const globals = globalThis as typeof globalThis & { [key]?: WatchState };
const state: WatchState = globals[key] ??= { watching: false, session: null, told: null, timeout: undefined };

function look(): void {
  clearTimeout(state.timeout);
  const { session, told } = state;
  if (!session) return;
  const now = Date.now();
  const since = Math.max(now - LATE_MS, told?.sessionId === session.id ? told.at : 0);
  const next = nextTimerMoment(session, since);
  if (!next) return;
  if (next.at > now) {
    state.timeout = setTimeout(look, Math.min(next.at - now, LOOK_AGAIN_MS));
    // Waiting must not keep a hub that is shutting down alive.
    state.timeout.unref();
    return;
  }
  state.told = { sessionId: session.id, at: next.at };
  tellPhones({ kind: 'timer', session, stepIndex: next.stepIndex, waiting: next.waiting });
  look();
}

/** The household's timer as it was just saved. */
export function watchTimerSession(session: TimerSession | null): void {
  if (!state.watching) return;
  state.session = session;
  look();
}

/** From here on, ends are noticed. Called once by the boot hook, so a build or a test never is. */
export function startTimerEndWatch(): void {
  state.watching = true;
}

/** @internal */
export function __stopTimerEndWatchForTests(): void {
  clearTimeout(state.timeout);
  Object.assign(state, { watching: false, session: null, told: null, timeout: undefined });
}
