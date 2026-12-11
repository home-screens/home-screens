// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useOpenedScreenBack, useOpenedScreenState, type OpenedScreen } from '../useOpenedScreenState';
import { useInteractionHold } from '@/lib/interaction-hold';

const BOOK: OpenedScreen = { screenId: 'book', returnTo: 'home', goBackAfterMs: 60_000 };

function mountBack(initial: { opened: OpenedScreen | null; renderedScreenId: string | null; openedRestarts?: number }) {
  const returnFromOpened = vi.fn();
  const rendered = renderHook(
    (props: typeof initial) => useOpenedScreenBack({
      opened: props.opened,
      openedRestarts: props.openedRestarts ?? 0,
      renderedScreenId: props.renderedScreenId,
      returnScreenName: props.opened?.returnTo ? 'Home' : null,
      returnFromOpened,
    }),
    { initialProps: initial },
  );
  return { ...rendered, returnFromOpened };
}

const pressEscape = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });

describe('useOpenedScreenState', () => {
  afterEach(cleanup);

  it('holds the opened screen, mirrors it in a ref, and counts restarts', () => {
    const { result } = renderHook(() => useOpenedScreenState());
    expect(result.current.opened).toBeNull();
    act(() => { result.current.setOpened(BOOK); });
    expect(result.current.opened).toEqual(BOOK);
    expect(result.current.openedRef.current).toEqual(BOOK);
    const { restartOpened } = result.current;
    act(() => { restartOpened(); });
    expect(result.current.openedRestarts).toBe(1);
    expect(result.current.restartOpened).toBe(restartOpened);
    act(() => { result.current.setOpened(null); });
    expect(result.current.openedRef.current).toBeNull();
  });
});

describe('useOpenedScreenBack', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-05T09:00:00Z'));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('offers no way back while nothing is opened', () => {
    const { result, returnFromOpened } = mountBack({ opened: null, renderedScreenId: 'home' });
    expect(result.current).toBeUndefined();
    pressEscape();
    expect(returnFromOpened).not.toHaveBeenCalled();
  });

  it('gives the back chip its name, its handler and when the display goes back', () => {
    const { result, returnFromOpened } = mountBack({ opened: BOOK, renderedScreenId: 'book' });
    expect(result.current).toMatchObject({ name: 'Home', onBack: returnFromOpened, hidden: false, goesBackAt: Date.now() + 60_000 });
  });

  it('goes back when the quiet time runs out', () => {
    const { returnFromOpened } = mountBack({ opened: BOOK, renderedScreenId: 'book' });
    act(() => { vi.advanceTimersByTime(59_999); });
    expect(returnFromOpened).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(returnFromOpened).toHaveBeenCalledTimes(1);
  });

  it('starts the quiet time again when the opened screen is asked for again', () => {
    const { rerender, returnFromOpened } = mountBack({ opened: BOOK, renderedScreenId: 'book' });
    act(() => { vi.advanceTimersByTime(40_000); });
    rerender({ opened: BOOK, renderedScreenId: 'book', openedRestarts: 1 });
    act(() => { vi.advanceTimersByTime(40_000); });
    expect(returnFromOpened).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(returnFromOpened).toHaveBeenCalledTimes(1);
  });

  it('goes back on Escape', () => {
    const { returnFromOpened } = mountBack({ opened: BOOK, renderedScreenId: 'book' });
    pressEscape();
    expect(returnFromOpened).toHaveBeenCalledTimes(1);
  });

  it('holds everything while another screen is in front of the opened one', () => {
    // A rule takeover over the opened screen.
    const { result, returnFromOpened } = mountBack({ opened: BOOK, renderedScreenId: 'alert' });
    expect(result.current).toBeUndefined();
    pressEscape();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(returnFromOpened).not.toHaveBeenCalled();
  });

  it('steps aside while an overlay holds the display', () => {
    const { result, returnFromOpened } = mountBack({ opened: BOOK, renderedScreenId: 'book' });
    // What an open recipe card does for as long as it is mounted.
    const overlay = renderHook(() => useInteractionHold());
    expect(result.current).toMatchObject({ hidden: true, goesBackAt: null });
    pressEscape();
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(returnFromOpened).not.toHaveBeenCalled();
    overlay.unmount();
    expect(result.current).toMatchObject({ hidden: false });
  });
});
