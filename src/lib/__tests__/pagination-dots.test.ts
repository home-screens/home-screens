import { describe, it, expect } from 'vitest';
import {
  displayShowsPaginationDots,
  paginationDotDefaultsInUse,
  paginationDotsWidth,
  paginationScale,
  showsPaginationDots,
} from '@/lib/pagination-dots';

describe('showsPaginationDots', () => {
  it('shows the dots unless they are switched off', () => {
    expect(showsPaginationDots({})).toBe(true);
    expect(showsPaginationDots({ showPaginationDots: true })).toBe(true);
    expect(showsPaginationDots({ showPaginationDots: false })).toBe(false);
  });
});

describe('paginationDotsWidth', () => {
  it('is nothing for one screen, never narrower than the progress line, and stops growing at the short form', () => {
    expect(paginationDotsWidth(1)).toBe(0);
    expect(paginationDotsWidth(2)).toBe(200);
    expect(paginationDotsWidth(8)).toBe(420);
    expect(paginationDotsWidth(10)).toBe(524);
    expect(paginationDotsWidth(11)).toBe(200);
  });
});

describe('paginationScale', () => {
  it('shrinks the dots only on a small wall nobody touches', () => {
    expect(paginationScale(960, 540, false)).toBe(0.5);
    expect(paginationScale(960, 540, true)).toBe(1);
    expect(paginationScale(1080, 1920, false)).toBe(1);
    expect(paginationScale(3840, 2160, false)).toBe(1);
  });
});

describe('displayShowsPaginationDots', () => {
  it('uses the shared default when the display has no override', () => {
    expect(displayShowsPaginationDots({ showPaginationDots: false }, undefined)).toBe(false);
    expect(displayShowsPaginationDots({ showPaginationDots: false }, { settings: {} })).toBe(false);
    expect(displayShowsPaginationDots({}, { settings: undefined })).toBe(true);
  });

  it('lets a display override win in both directions', () => {
    expect(displayShowsPaginationDots({ showPaginationDots: false }, { settings: { showPaginationDots: true } })).toBe(true);
    expect(displayShowsPaginationDots({}, { settings: { showPaginationDots: false } })).toBe(false);
  });
});

describe('paginationDotDefaultsInUse', () => {
  it('follows the shared default on a single-display install', () => {
    expect(paginationDotDefaultsInUse(true, undefined)).toBe(true);
    expect(paginationDotDefaultsInUse(false, undefined)).toBe(false);
  });

  it('stays in use while any display turns the dots back on', () => {
    const displays = [{ settings: {} }, { settings: { showPaginationDots: true } }];
    expect(paginationDotDefaultsInUse(false, displays)).toBe(true);
    expect(paginationDotDefaultsInUse(false, [{ settings: { showPaginationDots: false } }, {}])).toBe(false);
  });
});
