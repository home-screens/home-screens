// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { makeLocalStorage } from '@/test-utils';
import { useSetupHintMemory } from '../useSetupHintMemory';

describe('useSetupHintMemory', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', makeLocalStorage()); });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('says no on a first boot that has only ever shown the hint', () => {
    const { result } = renderHook(() => useSetupHintMemory('kitchen', true));
    expect(result.current).toBe(false);
    expect(window.localStorage.getItem('hs:had-content:kitchen')).toBeNull();
  });

  it('remembers content once it has been shown, across a remount', () => {
    const first = renderHook(({ showHint }) => useSetupHintMemory('kitchen', showHint), { initialProps: { showHint: false } });
    expect(first.result.current).toBe(true);
    expect(window.localStorage.getItem('hs:had-content:kitchen')).toBe('1');
    first.rerender({ showHint: true });
    expect(first.result.current).toBe(true);
    first.unmount();

    const second = renderHook(() => useSetupHintMemory('kitchen', true));
    expect(second.result.current).toBe(true);
  });

  it('keeps each display its own memory, with one slot for a wall with no display id', () => {
    renderHook(() => useSetupHintMemory('kitchen', false));
    expect(renderHook(() => useSetupHintMemory('hall', true)).result.current).toBe(false);
    expect(renderHook(() => useSetupHintMemory(undefined, true)).result.current).toBe(false);
    renderHook(() => useSetupHintMemory(undefined, false));
    expect(window.localStorage.getItem('hs:had-content:default')).toBe('1');
  });

  it('still answers when storage is blocked', () => {
    const blocked = () => { throw new Error('blocked'); };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(renderHook(() => useSetupHintMemory('kitchen', true)).result.current).toBe(false);
    expect(renderHook(() => useSetupHintMemory('kitchen', false)).result.current).toBe(true);
  });
});
