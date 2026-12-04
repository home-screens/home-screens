import { describe, expect, it } from 'vitest';
import { isWallBrowserTooOld, WALL_MIN_CHROMIUM } from '../wall-browser-floor';

describe('isWallBrowserTooOld', () => {
  it('calls a browser under the floor old', () => {
    expect(isWallBrowserTooOld('79.0.3945.79')).toBe(true);
    expect(isWallBrowserTooOld(`${WALL_MIN_CHROMIUM - 1}.0.0.0`)).toBe(true);
  });

  it('leaves the floor itself and anything newer alone', () => {
    expect(isWallBrowserTooOld(`${WALL_MIN_CHROMIUM}.0.4183.0`)).toBe(false);
    expect(isWallBrowserTooOld('153.0.0.0')).toBe(false);
  });

  it('says nothing about a wall that is not Chromium or sent no version', () => {
    expect(isWallBrowserTooOld(null)).toBe(false);
    expect(isWallBrowserTooOld(undefined)).toBe(false);
    expect(isWallBrowserTooOld('')).toBe(false);
    expect(isWallBrowserTooOld('unknown')).toBe(false);
  });
});
