// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

/** A page whose letters are 10 px wide until the typeface arrives, then 12. */
let letter = 10;
const fonts = new EventTarget();

beforeEach(() => {
  letter = 10;
  vi.resetModules();
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  vi.spyOn(window, 'getComputedStyle').mockImplementation(
    (el) => ({ width: `${(el.textContent ?? '').length * letter}px` }) as CSSStyleDeclaration,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, 'fonts');
});

describe('useMeasureLabel', () => {
  it('reads the width off the page, and again once a typeface has loaded', async () => {
    const { useMeasureLabel } = await import('../useMeasureLabel');
    const { result } = renderHook(() => useMeasureLabel('var(--font-jetbrains), monospace'));
    const before = result.current;
    expect(before('Historia', 'name', 17)).toBe(80);

    letter = 12;
    act(() => void fonts.dispatchEvent(new Event('loadingdone')));
    expect(result.current).not.toBe(before);
    expect(result.current('Historia', 'name', 17)).toBe(96);
  });
});
