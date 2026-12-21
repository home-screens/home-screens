/**
 * Wrong passwords from outside the home, all counted together whoever typed
 * them. Past the limit, signing in from outside is paused for everybody
 * until the count's quarter of an hour is over. Signing in at home is never
 * counted here, and somebody already signed in is never asked again because
 * of it: only the sign-in route reads the pause.
 *
 * The count is kept in memory, so a hub that restarts starts again from none.
 * Nothing about who tried is kept at all: one number and the time it ends.
 */

/** How long a count runs from its first wrong try, and so how long a pause can last. */
export const SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
/** Wrong tries from outside, from every address together, before signing in from outside is paused. */
export const OUTSIDE_WRONG_TRIES = 10;

export interface WrongTries {
  count: number;
  /** When this count is over, in milliseconds. */
  until: number;
}

/** The count after one more wrong try at `now`. A count whose time is over starts again at one. */
export function afterWrongTry(tries: WrongTries | null, now: number): WrongTries {
  if (!tries || now >= tries.until) return { count: 1, until: now + SIGN_IN_WINDOW_MS };
  return { count: tries.count + 1, until: tries.until };
}

/** When signing in from outside starts again, or null while it is not paused. */
export function pausedUntil(tries: WrongTries | null, now: number): number | null {
  return tries && tries.count >= OUTSIDE_WRONG_TRIES && now < tries.until ? tries.until : null;
}

// On `globalThis`: the sign-in route and the remote access status read are
// built apart, and each would otherwise count for itself.
const KEY = Symbol.for('home-screens.outside-sign-in.v1');
const state = ((globalThis as Record<symbol, unknown>)[KEY] ??= { tries: null }) as { tries: WrongTries | null };

/** When signing in from outside starts again, or null while it is not paused. */
export function outsideSignInPausedUntil(now = Date.now()): number | null {
  return pausedUntil(state.tries, now);
}

/** Counts a wrong password from outside. True when this is the try that began a pause. */
export function countWrongTryFromOutside(now = Date.now()): boolean {
  const was = pausedUntil(state.tries, now);
  state.tries = afterWrongTry(state.tries, now);
  return was === null && pausedUntil(state.tries, now) !== null;
}

/** @internal Starts the count again from none, for tests. */
export function forgetOutsideTries(): void {
  state.tries = null;
}
