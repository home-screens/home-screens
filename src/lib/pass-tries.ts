/**
 * A limit on guessing at the account's pass (`POST /api/phone/sign-in`), with
 * the password's numbers for one address and counts of its own, so neither way
 * of signing in can shut the other. A good pass never counts.
 *
 * A pass is far too long to guess. What the limit saves is the service from
 * being asked about nonsense, so all addresses together wait a minute at most:
 * a stranger who keeps trying must not keep the family out for longer.
 *
 * Whether a pass is good is known only once the service has answered, so one
 * that is still being asked about counts as wrong until then. Otherwise many
 * sent at once would all get past a limit none of them had reached yet.
 *
 * On `globalThis`, because the routes are built apart.
 */
import type { NextRequest } from 'next/server';
import { createRateLimiter } from './api-utils';
import { guessKey } from './guess-key';
import { isRemoteRequest } from './remote-request';

const EVERYBODY = 'everybody';
const EVERYBODY_TRIES = 30;
/** How long to wait when only passes still being asked about are in the way. */
const BUSY_MS = 1000;

const makeSide = (tries: number) => ({
  tries,
  byAddress: createRateLimiter(tries, 15 * 60 * 1000),
  everybody: createRateLimiter(EVERYBODY_TRIES, 60 * 1000),
  asking: new Map<string, number>(),
});

const makeSides = () => ({ home: makeSide(10), outside: makeSide(5) });

const KEY = Symbol.for('home-screens.pass-tries.v1');
const globals = globalThis as typeof globalThis & { [KEY]?: ReturnType<typeof makeSides> };
const sides = globals[KEY] ??= makeSides();

const sideOf = (request: NextRequest) => (isRemoteRequest(request) ? sides.outside : sides.home);

/** How long this visitor has to wait before a pass is looked at, or 0. */
export function passWaitMs(request: NextRequest): number {
  const { tries, byAddress, everybody, asking } = sideOf(request);
  const visitor = guessKey(request);
  const wait = Math.max(byAddress.retryAfterMs(visitor), everybody.retryAfterMs(EVERYBODY));
  if (wait > 0) return wait;
  const full = byAddress.count(visitor) + (asking.get(visitor) ?? 0) >= tries
    || everybody.count(EVERYBODY) + (asking.get(EVERYBODY) ?? 0) >= EVERYBODY_TRIES;
  return full ? BUSY_MS : 0;
}

/** Runs `check`, which answers whether the pass was a wrong one. Ask `passWaitMs` right before, with nothing awaited in between. */
export async function countPassTry(request: NextRequest, check: () => Promise<{ wrong: boolean }>): Promise<void> {
  const { byAddress, everybody, asking } = sideOf(request);
  const visitor = guessKey(request);
  for (const who of [visitor, EVERYBODY]) asking.set(who, (asking.get(who) ?? 0) + 1);
  try {
    const { wrong } = await check();
    if (wrong) {
      byAddress.recordFailure(visitor);
      everybody.recordFailure(EVERYBODY);
    }
  } finally {
    for (const who of [visitor, EVERYBODY]) {
      const left = (asking.get(who) ?? 1) - 1;
      if (left > 0) asking.set(who, left);
      else asking.delete(who);
    }
  }
}

/** @internal Starts every count again from none. */
export function __resetPassTriesForTests(): void {
  Object.assign(sides, makeSides());
}
