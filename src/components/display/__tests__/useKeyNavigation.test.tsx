// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { useWallLayer } from '@/components/modules/shared/wallLayers';
import { useKeyNavigation } from '../useKeyNavigation';

afterEach(cleanup);

function mount(mayAct = () => true) {
  const onAction = vi.fn();
  renderHook(() => useKeyNavigation({ enabled: true, mayAct, onAction }));
  return onAction;
}

function OpenLayer() {
  const ref = useWallLayer({});
  return <div ref={ref} />;
}

const press = (key: string, repeat = false) => {
  const event = new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event;
};

describe('useKeyNavigation', () => {
  it('turns the wall keys into actions, Escape included', () => {
    const onAction = mount();
    press('ArrowRight');
    press('Escape');
    press('s');
    expect(onAction.mock.calls.map(([action]) => action)).toEqual(['next-screen', 'back', 'sleep']);
  });

  it('does nothing while the gate says no, and never lets Back leave the page', () => {
    const onAction = mount(() => false);
    press('ArrowRight');
    expect(press('BrowserBack').defaultPrevented).toBe(true);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('keeps its keys from the browser, which on a TV would draw a frame round a button', () => {
    let isLive = false;
    const onAction = mount(() => isLive);
    // The key that only wakes the wall.
    expect(press('ArrowDown').defaultPrevented).toBe(true);
    isLive = true;
    expect(press('ArrowRight').defaultPrevented).toBe(true);
    // Held down, it changes the screen once and is still the wall's.
    expect(press('ArrowRight', true).defaultPrevented).toBe(true);
    expect(onAction).toHaveBeenCalledTimes(1);
    // The rest is the browser's, and so is every key in an open sheet.
    expect(press('Tab').defaultPrevented).toBe(false);
    render(<OpenLayer />);
    expect(press('ArrowRight').defaultPrevented).toBe(false);
    expect(press('ArrowRight', true).defaultPrevented).toBe(false);
  });

  it('takes away a frame that was drawn before the page heard any key', () => {
    const { container } = render(<button />);
    container.querySelector('button')!.focus();
    mount();
    expect(document.activeElement).toBe(document.body);
  });

  it('waits while a sheet or the full-screen timer is open over the wall', () => {
    const onAction = mount();
    const layer = render(<OpenLayer />);
    press('ArrowRight');
    press('Escape');
    press('ArrowUp');
    expect(onAction).not.toHaveBeenCalled();
    layer.unmount();
    press('ArrowRight');
    expect(onAction).toHaveBeenCalledWith('next-screen');
  });

  it('leaves a key typed into a field alone', () => {
    const onAction = mount();
    const { container } = render(<input type="range" />);
    fireEvent.keyDown(container.querySelector('input')!, { key: 'ArrowRight' });
    expect(onAction).not.toHaveBeenCalled();
  });
});
