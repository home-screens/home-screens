import { describe, it, expect, beforeEach } from 'vitest';
import {
  OUTSIDE_WRONG_TRIES, SIGN_IN_WINDOW_MS, afterWrongTry, countWrongTryFromOutside, forgetOutsideTries,
  outsideSignInPausedUntil, pausedUntil, type WrongTries,
} from '../outside-sign-in';

const START = Date.UTC(2026, 0, 5, 16, 12);

/** The count after `n` wrong tries, one a second from `from`. */
function tries(n: number, from = START): WrongTries | null {
  let count: WrongTries | null = null;
  for (let i = 0; i < n; i++) count = afterWrongTry(count, from + i * 1000);
  return count;
}

describe('counting wrong passwords from outside', () => {
  it('runs a quarter of an hour from the first wrong try, however many follow', () => {
    expect(tries(1)).toEqual({ count: 1, until: START + SIGN_IN_WINDOW_MS });
    expect(tries(7)).toEqual({ count: 7, until: START + SIGN_IN_WINDOW_MS });
  });

  it('starts again at one once its time is over', () => {
    const later = START + SIGN_IN_WINDOW_MS;
    expect(afterWrongTry(tries(9), later)).toEqual({ count: 1, until: later + SIGN_IN_WINDOW_MS });
  });
});

describe('whether signing in from outside is paused', () => {
  it('is not, with no wrong tries or fewer than the limit', () => {
    expect(pausedUntil(null, START)).toBeNull();
    expect(pausedUntil(tries(OUTSIDE_WRONG_TRIES - 1), START + 60_000)).toBeNull();
  });

  it('is from the try that reaches the limit, until the count is over', () => {
    const count = tries(OUTSIDE_WRONG_TRIES);
    expect(pausedUntil(count, START + 60_000)).toBe(START + SIGN_IN_WINDOW_MS);
    expect(pausedUntil(count, START + SIGN_IN_WINDOW_MS - 1)).toBe(START + SIGN_IN_WINDOW_MS);
  });

  it('lifts by itself when the count is over', () => {
    const count = tries(OUTSIDE_WRONG_TRIES + 3);
    expect(pausedUntil(count, START + SIGN_IN_WINDOW_MS)).toBeNull();
    expect(pausedUntil(count, START + SIGN_IN_WINDOW_MS + 60_000)).toBeNull();
  });
});

describe('the count the hub keeps', () => {
  beforeEach(forgetOutsideTries);

  it('says which try began the pause, once', () => {
    const began: boolean[] = [];
    for (let i = 0; i < OUTSIDE_WRONG_TRIES + 2; i++) began.push(countWrongTryFromOutside(START + i));
    expect(began.indexOf(true)).toBe(OUTSIDE_WRONG_TRIES - 1);
    expect(began.filter(Boolean)).toHaveLength(1);
    expect(outsideSignInPausedUntil(START + 60_000)).toBe(START + SIGN_IN_WINDOW_MS);
  });

  it('is not paused before the limit, and no longer once the time is over', () => {
    for (let i = 0; i < OUTSIDE_WRONG_TRIES - 1; i++) countWrongTryFromOutside(START);
    expect(outsideSignInPausedUntil(START)).toBeNull();
    countWrongTryFromOutside(START);
    expect(outsideSignInPausedUntil(START)).not.toBeNull();
    expect(outsideSignInPausedUntil(START + SIGN_IN_WINDOW_MS)).toBeNull();
    // The next wrong try after that is the first of a new count, not the start of another pause.
    expect(countWrongTryFromOutside(START + SIGN_IN_WINDOW_MS + 1)).toBe(false);
    expect(outsideSignInPausedUntil(START + SIGN_IN_WINDOW_MS + 1)).toBeNull();
  });
});
