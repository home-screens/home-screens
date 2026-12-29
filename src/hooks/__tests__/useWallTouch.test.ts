// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const load = async () => { vi.resetModules(); return import('../useWallTouch'); };
const says = (coarse: boolean) => { window.matchMedia = vi.fn(() => ({ matches: coarse, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as never; };
const press = (pointerType: string) => act(() => { window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType })); });

describe('useWallTouch', () => {
  const original = window.matchMedia;
  beforeEach(() => says(false));
  afterEach(() => { cleanup(); window.matchMedia = original; });

  it('takes the browser at its word', async () => {
    const { useWallTouch } = await load();
    expect(renderHook(() => useWallTouch()).result.current).toBe(false);
    says(true);
    expect(renderHook(() => useWallTouch()).result.current).toBe(true);
  });

  it('says yes where the browser cannot tell', async () => {
    window.matchMedia = undefined as never;
    const { useWallTouch } = await load();
    expect(renderHook(() => useWallTouch()).result.current).toBe(true);
  });

  it('believes a finger over the browser, and a mouse not at all', async () => {
    const { useWallTouch } = await load();
    const { result } = renderHook(() => useWallTouch());
    press('mouse');
    expect(result.current).toBe(false);
    press('touch');
    expect(result.current).toBe(true);
  });

  it('keeps a finger 44 px only where there is one', async () => {
    const { fingerSize } = await load();
    expect([fingerSize(22, true), fingerSize(22, false), fingerSize(60, true)]).toEqual([44, 22, 60]);
  });
});
