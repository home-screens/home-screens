// @vitest-environment jsdom

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderHook } from '@testing-library/react';
import { useDisplayId, WallDisplayIdProvider } from '@/hooks/useDisplayId';

vi.mock('next/navigation', () => ({
  usePathname: vi.fn(),
}));

import { usePathname } from 'next/navigation';

describe('useDisplayId', () => {
  const mockPath = (path: string | null) => {
    (usePathname as ReturnType<typeof vi.fn>).mockReturnValue(path);
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the id from /display/[id]', () => {
    mockPath('/display/kitchen');
    const { result } = renderHook(() => useDisplayId());
    expect(result.current).toBe('kitchen');
  });

  it('returns undefined for the single-display /display route', () => {
    mockPath('/display');
    const { result } = renderHook(() => useDisplayId());
    expect(result.current).toBeUndefined();
  });

  it('returns undefined when not on a display route (e.g. /editor)', () => {
    mockPath('/editor');
    const { result } = renderHook(() => useDisplayId());
    expect(result.current).toBeUndefined();
  });

  it('returns undefined when pathname is null (SSR)', () => {
    mockPath(null);
    const { result } = renderHook(() => useDisplayId());
    expect(result.current).toBeUndefined();
  });

  it('goes by the wall around it before the address', () => {
    const on = (value: string | undefined) => function Wall({ children }: { children: ReactNode }) {
      return createElement(WallDisplayIdProvider, { value }, children);
    };
    // The only wall of a home, open at the address it had among several.
    mockPath('/display/main');
    expect(renderHook(() => useDisplayId(), { wrapper: on(undefined) }).result.current).toBeUndefined();
    // The main display, drawn at the bare address.
    mockPath('/display');
    expect(renderHook(() => useDisplayId(), { wrapper: on('main') }).result.current).toBe('main');
  });

  it('strips trailing slash', () => {
    mockPath('/display/kitchen/');
    const { result } = renderHook(() => useDisplayId());
    expect(result.current).toBe('kitchen');
  });
});
