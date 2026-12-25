// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { useWallAppBridge } from '../useWallAppBridge';
import SleepOverlay from '@/components/display/SleepOverlay';
import type { WallLight } from '@/lib/wall-app';

vi.mock('@/components/display/Screensaver', () => ({
  default: () => <div data-testid="screensaver" />,
}));

const ACTIVE: WallLight = { displayState: 'active', dimOpacity: 0, clockOverContent: false };
const CHOSEN_60: WallLight = { displayState: 'dimmed', dimOpacity: 0.4, clockOverContent: false };
const ASLEEP: WallLight = { displayState: 'asleep', dimOpacity: 1, clockOverContent: false };

const page = window as unknown as { webkit?: unknown; HomeScreensWall?: unknown };

function setUserAgent(value: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value, configurable: true });
}

function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** The black layer's opacity, or null when the overlay draws nothing. */
function blackLayer(container: HTMLElement): string | null {
  const layer = container.firstElementChild?.firstElementChild as HTMLElement | null | undefined;
  return layer ? layer.style.opacity : null;
}

describe('useWallAppBridge', () => {
  const plainUserAgent = window.navigator.userAgent;
  let postMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    postMessage = vi.fn();
    page.webkit = { messageHandlers: { hsWall: { postMessage } } };
    setUserAgent(`${plainUserAgent} HomeScreensWall/1`);
  });

  afterEach(() => {
    cleanup();
    delete page.webkit;
    delete page.HomeScreensWall;
    setUserAgent(plainUserAgent);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('tells the app once when the wall opens', () => {
    const { result } = renderHook(() => useWallAppBridge(ACTIVE));
    expect(postMessage.mock.calls).toEqual([[{ brightness: 1, state: 'active' }]]);
    expect(result.current).toBe(true);
  });

  it('tells the app on each change, and not when nothing changed', () => {
    const { rerender } = renderHook(({ light }) => useWallAppBridge(light), { initialProps: { light: ACTIVE } });
    rerender({ light: { ...ACTIVE } });
    rerender({ light: { ...ACTIVE } });
    expect(postMessage).toHaveBeenCalledTimes(1);

    rerender({ light: CHOSEN_60 });
    rerender({ light: { ...CHOSEN_60 } });
    rerender({ light: ASLEEP });
    expect(postMessage.mock.calls.map(([message]) => message)).toEqual([
      { brightness: 1, state: 'active' },
      { brightness: 0.6, state: 'dimmed' },
      { brightness: 0, state: 'asleep' },
    ]);
  });

  it('tells the app again when the page comes back into view, with where the wall is now', () => {
    const { rerender } = renderHook(({ light }) => useWallAppBridge(light), { initialProps: { light: ACTIVE } });
    rerender({ light: CHOSEN_60 });
    postMessage.mockClear();

    act(() => setVisibility('hidden'));
    expect(postMessage).not.toHaveBeenCalled();
    act(() => setVisibility('visible'));
    expect(postMessage.mock.calls).toEqual([[{ brightness: 0.6, state: 'dimmed' }]]);
  });

  it('stops when the wall goes away', () => {
    const { unmount } = renderHook(() => useWallAppBridge(ACTIVE));
    unmount();
    postMessage.mockClear();
    act(() => setVisibility('visible'));
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('says nothing without the word in the user agent, bridge or no bridge', () => {
    setUserAgent(`${plainUserAgent} iPad`);
    const { result, rerender } = renderHook(({ light }) => useWallAppBridge(light), { initialProps: { light: ACTIVE } });
    rerender({ light: ASLEEP });
    act(() => setVisibility('visible'));
    expect(postMessage).not.toHaveBeenCalled();
    expect(result.current).toBe(false);
  });

  it('uses the Android bridge where that is the one there', () => {
    delete page.webkit;
    const android = vi.fn();
    page.HomeScreensWall = { postMessage: android };
    const { result } = renderHook(() => useWallAppBridge(CHOSEN_60));
    expect(android.mock.calls).toEqual([['{"brightness":0.6,"state":"dimmed"}']]);
    expect(result.current).toBe(true);
  });

  it('is left alone by a missing bridge', () => {
    delete page.webkit;
    const { result, rerender } = renderHook(({ light }) => useWallAppBridge(light), { initialProps: { light: ACTIVE } });
    expect(() => rerender({ light: ASLEEP })).not.toThrow();
    expect(result.current).toBe(false);
  });

  it('is left alone by a bridge that throws, and takes it up again once it works', () => {
    postMessage.mockImplementation(() => { throw new Error('gone'); });
    const { result, rerender } = renderHook(({ light }) => useWallAppBridge(light), { initialProps: { light: ACTIVE } });
    expect(result.current).toBe(false);
    postMessage.mockImplementation(() => {});
    rerender({ light: CHOSEN_60 });
    expect(result.current).toBe(true);
  });

  it('listens for nothing from the app', () => {
    const listened = vi.spyOn(window, 'addEventListener');
    renderHook(() => useWallAppBridge(ACTIVE));
    expect(listened.mock.calls.map(([type]) => type)).not.toContain('message');
    listened.mockRestore();
  });
});

describe('the sleep overlay inside the app', () => {
  const plainUserAgent = window.navigator.userAgent;
  let postMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    postMessage = vi.fn();
    page.webkit = { messageHandlers: { hsWall: { postMessage } } };
    setUserAgent(`${plainUserAgent} HomeScreensWall/1`);
  });

  afterEach(() => {
    cleanup();
    delete page.webkit;
    setUserAgent(plainUserAgent);
  });

  it('leaves a chosen brightness to the tablet once the app has it', () => {
    const { container } = render(<SleepOverlay displayState="dimmed" dimOpacity={0.4} brightnessOverride={60} />);
    expect(postMessage).toHaveBeenLastCalledWith({ brightness: 0.6, state: 'dimmed' });
    expect(blackLayer(container)).toBe('0');
  });

  it('still draws black for asleep', () => {
    const { container } = render(<SleepOverlay displayState="asleep" dimOpacity={1} />);
    expect(postMessage).toHaveBeenLastCalledWith({ brightness: 0, state: 'asleep' });
    expect(blackLayer(container)).toBe('1');
  });

  it('still draws the dim under the clock, and asks for no dimming from the tablet', () => {
    const { container } = render(<SleepOverlay displayState="dimmed" dimOpacity={0.8} brightnessOverride={null} />);
    expect(postMessage).toHaveBeenLastCalledWith({ brightness: 1, state: 'dimmed' });
    expect(blackLayer(container)).toBe('0.8');
  });

  it('leaves a dim with a blank screensaver to the tablet', () => {
    const { container } = render(<SleepOverlay displayState="dimmed" dimOpacity={0.8} brightnessOverride={null} screensaver={{ mode: 'blank' }} />);
    expect(postMessage).toHaveBeenLastCalledWith({ brightness: 0.2, state: 'dimmed' });
    expect(blackLayer(container)).toBe('0');
  });

  it('tells the app while active, when the overlay draws nothing', () => {
    const { container } = render(<SleepOverlay displayState="active" dimOpacity={0} />);
    expect(postMessage).toHaveBeenLastCalledWith({ brightness: 1, state: 'active' });
    expect(container.firstChild).toBeNull();
  });

  it('draws its own dim when the bridge throws', () => {
    postMessage.mockImplementation(() => { throw new Error('gone'); });
    const { container } = render(<SleepOverlay displayState="dimmed" dimOpacity={0.4} brightnessOverride={60} />);
    expect(blackLayer(container)).toBe('0.4');
  });

  it('draws what every wall draws with no word in the user agent', () => {
    setUserAgent(plainUserAgent);
    const dimmed = render(<SleepOverlay displayState="dimmed" dimOpacity={0.4} brightnessOverride={60} />);
    expect(blackLayer(dimmed.container)).toBe('0.4');
    expect(postMessage).not.toHaveBeenCalled();
  });
});
