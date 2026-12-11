// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup } from '@testing-library/react';
import { useRef } from 'react';
import { useWallTapGuards, startScreenChangeGuard, SCREEN_CHANGE_TAP_GUARD_MS } from '../useWallTapGuards';
import { WAKE_TAP_GUARD_MS } from '@/hooks/useSleepManager';
import { wallTakesTouch } from '@/lib/wall-touch-gate';

interface Props { contentIsLive: boolean; displayState: string }

function mount(initial: Props, clearPause = vi.fn()) {
  const rendered = renderHook(
    (props: Props) => {
      const guardRef = useRef(0);
      const guards = useWallTapGuards({ ...props, clearPause, screenChangeGuardUntilRef: guardRef });
      return { guardRef, ...guards };
    },
    { initialProps: initial },
  );
  return { ...rendered, clearPause };
}

/** Click a button on the page and say whether the click reached it. */
function clickLands(attrs: Record<string, string> = {}): boolean {
  const button = document.createElement('button');
  for (const [name, value] of Object.entries(attrs)) button.setAttribute(name, value);
  document.body.appendChild(button);
  const onClick = vi.fn();
  button.addEventListener('click', onClick);
  button.click();
  button.remove();
  return onClick.mock.calls.length === 1;
}

describe('useWallTapGuards', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-05T09:00:00Z'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('lets a tap through while the content is live', () => {
    const { result } = mount({ contentIsLive: true, displayState: 'active' });
    expect(clickLands()).toBe(true);
    expect(wallTakesTouch()).toBe(true);
    expect(result.current.liveAndAwake()).toBe(true);
  });

  it('swallows a tap on a wall that is not live, except on an alert control', () => {
    const { result } = mount({ contentIsLive: false, displayState: 'asleep' });
    expect(clickLands()).toBe(false);
    expect(wallTakesTouch()).toBe(false);
    expect(result.current.liveAndAwake()).toBe(false);
    expect(clickLands({ 'data-alert-control': '' })).toBe(true);
  });

  it('swallows taps for a moment after the content becomes live', () => {
    const { result, rerender } = mount({ contentIsLive: false, displayState: 'asleep' });
    rerender({ contentIsLive: true, displayState: 'active' });
    expect(clickLands()).toBe(false);
    expect(wallTakesTouch()).toBe(false);
    expect(result.current.liveAndAwake()).toBe(false);
    vi.advanceTimersByTime(WAKE_TAP_GUARD_MS);
    expect(clickLands()).toBe(true);
    expect(wallTakesTouch()).toBe(true);
    expect(result.current.liveAndAwake()).toBe(true);
  });

  it('does not treat a change of state as a wake while the content stays live', () => {
    // A standing brightness raised back to 100: dimmed to active, live throughout.
    const { rerender } = mount({ contentIsLive: true, displayState: 'dimmed' });
    rerender({ contentIsLive: true, displayState: 'active' });
    expect(clickLands()).toBe(true);
  });

  it('swallows the second tap after a screen change, but not a key press', () => {
    const { result } = mount({ contentIsLive: true, displayState: 'active' });
    startScreenChangeGuard(result.current.guardRef);
    expect(clickLands()).toBe(false);
    expect(wallTakesTouch()).toBe(false);
    expect(result.current.liveAndAwake()).toBe(true);
    vi.advanceTimersByTime(SCREEN_CHANGE_TAP_GUARD_MS);
    expect(clickLands()).toBe(true);
    expect(wallTakesTouch()).toBe(true);
  });

  it('clears a pause when the wall wakes from sleep, and only then', () => {
    const { rerender, clearPause } = mount({ contentIsLive: false, displayState: 'asleep' });
    expect(clearPause).not.toHaveBeenCalled();
    rerender({ contentIsLive: true, displayState: 'active' });
    expect(clearPause).toHaveBeenCalledTimes(1);
    rerender({ contentIsLive: false, displayState: 'dimmed' });
    rerender({ contentIsLive: true, displayState: 'active' });
    expect(clearPause).toHaveBeenCalledTimes(1);
  });

  it('takes its gate away when the wall unmounts', () => {
    const { unmount } = mount({ contentIsLive: false, displayState: 'asleep' });
    expect(wallTakesTouch()).toBe(false);
    unmount();
    expect(wallTakesTouch()).toBe(true);
    expect(clickLands()).toBe(true);
  });
});
