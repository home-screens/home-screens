/**
 * What the hub makes of the service's answer when it tells it "this address
 * was closed from here", and how long it waits before telling it again.
 *
 * Three kinds of answer, and they must not be mixed up:
 *
 * - There is nobody left to tell. The service took the line down, or says it
 *   holds none for this hub (it was closed already), or does not know this
 *   hub at all (it was unlinked). Asking again changes nothing, so the hub
 *   stops and owes nothing.
 * - The service answered, and said no for some other reason. That answer is
 *   the service's own decision and will be the same in a minute, so the hub
 *   asks once a day and no more. It still owes the word: a service that is
 *   put right hears it the next day, or at the next restart.
 * - The service was not reached. That passes by itself, so the hub goes on
 *   as before: every minute for an hour, then four times an hour.
 *
 * No imports but the answer's type, and nothing here reads a clock.
 */
import type { ServiceFailure } from './remote-service';

/**
 * `told`: the service took the line down. `noLine`: it holds no line for this
 * hub. `unknownHub`: it does not know this hub. `refused`: it said no for any
 * other reason. `notHeard`: it did not answer.
 */
export type CutOffHeard = 'told' | 'noLine' | 'unknownHub' | 'refused' | 'notHeard';

/** The service's own names for "nobody left to tell". */
const NO_LINE = 'hub.notSetUp';
const UNKNOWN_HUB = 'hub.notRecognised';

export function cutOffHeard(answer: { ok: true } | ServiceFailure): CutOffHeard {
  if (answer.ok) return 'told';
  if (answer.reason !== 'refused') return 'notHeard';
  if (answer.code === NO_LINE) return 'noLine';
  if (answer.code === UNKNOWN_HUB) return 'unknownHub';
  return 'refused';
}

/** Whether that answer ends the telling: there is nobody left to tell. */
export function cutOffIsOver(heard: CutOffHeard): heard is 'told' | 'noLine' | 'unknownHub' {
  return heard === 'told' || heard === 'noLine' || heard === 'unknownHub';
}

/**
 * Whether the line's secret is no use any more. A line the service took down
 * or never held is gone. One it does not know the hub for is left to whatever
 * forgets the link, which removes the secret itself.
 */
export function cutOffEndsSecret(heard: CutOffHeard): boolean {
  return heard === 'told' || heard === 'noLine';
}

/** A service that was not reached is told again every minute for the first hour, then four times an hour. */
const NOT_HEARD_SOON_MS = 60_000;
const NOT_HEARD_TRIES_SOON = 60;
const NOT_HEARD_LATER_MS = 15 * 60_000;
/** A service that answers no is asked once a day. */
const REFUSED_MS = 24 * 60 * 60_000;

/** How long to wait before telling the service again, after `tries` earlier waits. */
export function cutOffRetryMs(heard: 'refused' | 'notHeard', tries: number): number {
  if (heard === 'refused') return REFUSED_MS;
  return tries < NOT_HEARD_TRIES_SOON ? NOT_HEARD_SOON_MS : NOT_HEARD_LATER_MS;
}
