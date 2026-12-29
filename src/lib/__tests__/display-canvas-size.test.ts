import { describe, it, expect } from 'vitest';
import { startingCanvasForWindow } from '../display-canvas-size';

const UPRIGHT = { width: 1080, height: 1440, looksLike: 'ipad' };
const ON_ITS_SIDE = { width: 1440, height: 1080, looksLike: 'ipad' };

describe('startingCanvasForWindow', () => {
  it.each([
    { name: 'iPad Pro 12.9', width: 1024, height: 1366 },
    { name: 'iPad Air 11', width: 820, height: 1180 },
    { name: 'iPad Pro 11', width: 834, height: 1194 },
    { name: 'the newer iPad Pro 11', width: 834, height: 1210 },
    { name: 'iPad 10.2', width: 810, height: 1080 },
    { name: 'iPad 9.7 and iPad mini 5', width: 768, height: 1024 },
    { name: 'iPad Pro 12.9 under a status bar', width: 1024, height: 1342 },
  ])('starts an upright $name on the upright iPad canvas', ({ width, height }) => {
    expect(startingCanvasForWindow(width, height)).toEqual(UPRIGHT);
  });

  it.each([
    { name: 'iPad Pro 12.9', width: 1366, height: 1024 },
    { name: 'iPad Air 11', width: 1180, height: 820 },
    { name: 'iPad Pro 11', width: 1194, height: 834 },
    { name: 'iPad 10.2', width: 1080, height: 810 },
    { name: 'iPad 9.7 and iPad mini 5', width: 1024, height: 768 },
    { name: 'iPad Pro 12.9 under a status bar', width: 1366, height: 1000 },
  ])('starts an $name on its side on the sideways iPad canvas', ({ width, height }) => {
    expect(startingCanvasForWindow(width, height)).toEqual(ON_ITS_SIDE);
  });

  it.each([
    { name: 'a 1080p TV', width: 1920, height: 1080 },
    { name: 'a 1080p TV standing up', width: 1080, height: 1920 },
    { name: 'a 720p TV', width: 1280, height: 720 },
    { name: 'a 4K TV', width: 3840, height: 2160 },
    { name: 'a phone', width: 390, height: 844 },
    { name: 'a phone on its side', width: 844, height: 390 },
    { name: 'a 16:10 tablet', width: 1280, height: 800 },
    { name: 'a 3:2 laptop', width: 1500, height: 1000 },
    { name: 'a 5:4 monitor', width: 1280, height: 1024 },
    { name: 'a square window', width: 900, height: 900 },
    { name: 'an odd window', width: 1317, height: 642 },
    { name: 'a 4:3 monitor already as large as a wall', width: 1600, height: 1200 },
    { name: 'the iPad canvas itself', width: 1440, height: 1080 },
  ])('leaves $name with the size it reported', ({ width, height }) => {
    expect(startingCanvasForWindow(width, height)).toEqual({ width, height, looksLike: null });
  });

  it.each([
    { name: 'an Android TV, which says half its size', width: 960, height: 540, canvas: [1920, 1080] },
    { name: 'the same one standing up', width: 540, height: 960, canvas: [1080, 1920] },
    { name: 'a TV that says a little less', width: 854, height: 480, canvas: [1920, 1080] },
  ])('starts $name on the usual TV canvas', ({ width, height, canvas }) => {
    expect(startingCanvasForWindow(width, height)).toEqual({ width: canvas[0], height: canvas[1], looksLike: 'tv' });
  });

  it('leaves a window with no size alone', () => {
    expect(startingCanvasForWindow(0, 0)).toEqual({ width: 0, height: 0, looksLike: null });
    expect(startingCanvasForWindow(0, 768).looksLike).toBeNull();
    expect(startingCanvasForWindow(Number.NaN, 768).looksLike).toBeNull();
  });

  it('keeps an iPad mini 6, which is narrower than 4:3, on what it reported', () => {
    // 744 x 1133 is 1.52: nearer a 3:2 laptop than an iPad, so the rule does not claim it.
    expect(startingCanvasForWindow(744, 1133).looksLike).toBeNull();
  });
});
