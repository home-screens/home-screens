// @vitest-environment jsdom

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { HoldConfirmButton } from '../HoldConfirmButton';

describe('HoldConfirmButton', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('renders children', () => {
    render(
      <HoldConfirmButton onConfirm={() => {}}>
        <span>Sleep</span>
      </HoldConfirmButton>,
    );
    expect(screen.getByText('Sleep')).toBeTruthy();
  });

  it('calls onConfirm after holding for the full duration', () => {
    const onConfirm = vi.fn();
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={onConfirm}>
        Sleep
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    act(() => void fireEvent.pointerDown(btn));
    act(() => vi.advanceTimersByTime(1000));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does not call onConfirm when released early', () => {
    const onConfirm = vi.fn();
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={onConfirm}>
        Sleep
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    act(() => void fireEvent.pointerDown(btn));
    act(() => vi.advanceTimersByTime(500));
    act(() => void fireEvent.pointerUp(btn));
    act(() => vi.advanceTimersByTime(600));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('flashes the hint for about 1.5 seconds after a short tap', () => {
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={() => {}} hint="Keep holding to sleep">
        Sleep
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    expect(screen.queryByRole('status')).toBeNull();
    act(() => void fireEvent.pointerDown(btn));
    act(() => vi.advanceTimersByTime(300));
    act(() => void fireEvent.pointerUp(btn));
    expect(screen.getByRole('status').textContent).toBe('Keep holding to sleep');
    act(() => vi.advanceTimersByTime(1400));
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => vi.advanceTimersByTime(200));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not flash the hint after a completed hold', () => {
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={() => {}} hint="Keep holding to sleep">
        Sleep
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    act(() => void fireEvent.pointerDown(btn));
    act(() => vi.advanceTimersByTime(1000));
    act(() => void fireEvent.pointerUp(btn));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not flash the hint when the browser cancels the pointer', () => {
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={() => {}} hint="Keep holding to sleep">
        Sleep
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    act(() => void fireEvent.pointerDown(btn));
    act(() => vi.advanceTimersByTime(300));
    act(() => void fireEvent.pointerCancel(btn));
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('HoldConfirmButton placement and holding look', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('puts the hint above a button too narrow for it, outside the clipped sweep', () => {
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={() => {}} hint="Keep holding to stop" hintPlacement="above" hintFontSize={20}>
        Stop
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    act(() => void fireEvent.pointerDown(btn));
    act(() => vi.advanceTimersByTime(200));
    act(() => void fireEvent.pointerUp(btn));
    const hint = screen.getByRole('status');
    expect(hint.style.bottom).toBe('calc(100% + 12px)');
    expect(hint.style.top).toBe('');
    expect(btn.className).not.toContain('overflow-hidden');
    expect(screen.getByTestId('hold-sweep').parentElement!.className).toContain('overflow-hidden');
  });

  it('merges the holding style only while a finger is down', () => {
    render(
      <HoldConfirmButton durationMs={1000} onConfirm={() => {}} style={{ borderColor: 'white' }} holdingStyle={{ borderColor: 'red' }}>
        Stop
      </HoldConfirmButton>,
    );
    const btn = screen.getByRole('button');
    expect(btn.style.borderColor).toBe('white');
    act(() => void fireEvent.pointerDown(btn));
    expect(btn.style.borderColor).toBe('red');
    act(() => void fireEvent.pointerUp(btn));
    expect(btn.style.borderColor).toBe('white');
  });

  describe('from a keyboard or a remote', () => {
    it.each(['Enter', ' '])('fires once %j has been held for the full duration, its repeats doing nothing', (key) => {
      const onConfirm = vi.fn();
      render(<HoldConfirmButton durationMs={1000} onConfirm={onConfirm}>Stop</HoldConfirmButton>);
      const btn = screen.getByRole('button');
      act(() => void fireEvent.keyDown(btn, { key }));
      act(() => vi.advanceTimersByTime(500));
      // A held key repeats; that is still the one hold.
      act(() => void fireEvent.keyDown(btn, { key, repeat: true }));
      act(() => vi.advanceTimersByTime(500));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      act(() => void fireEvent.keyDown(btn, { key, repeat: true }));
      act(() => vi.advanceTimersByTime(1000));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      act(() => void fireEvent.keyUp(btn, { key }));
      expect(screen.queryByRole('status')).toBeNull();
    });

    it('a key let go early does nothing and says to keep holding', () => {
      const onConfirm = vi.fn();
      render(<HoldConfirmButton durationMs={1000} onConfirm={onConfirm} hint="Keep holding to stop">Stop</HoldConfirmButton>);
      const btn = screen.getByRole('button');
      act(() => void fireEvent.keyDown(btn, { key: 'Enter' }));
      act(() => vi.advanceTimersByTime(400));
      act(() => void fireEvent.keyUp(btn, { key: 'Enter' }));
      act(() => vi.advanceTimersByTime(1000));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.getByRole('status').textContent).toBe('Keep holding to stop');
    });

    it('stops the hold when focus leaves the button, and leaves other keys alone', () => {
      const onConfirm = vi.fn();
      render(<HoldConfirmButton durationMs={1000} onConfirm={onConfirm} hint="Keep holding">Stop</HoldConfirmButton>);
      const btn = screen.getByRole('button');
      act(() => void fireEvent.keyDown(btn, { key: 'a' }));
      act(() => vi.advanceTimersByTime(1000));
      expect(onConfirm).not.toHaveBeenCalled();
      act(() => void fireEvent.keyDown(btn, { key: ' ' }));
      act(() => vi.advanceTimersByTime(500));
      act(() => void fireEvent.blur(btn));
      act(() => vi.advanceTimersByTime(1000));
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.queryByRole('status')).toBeNull();
    });

    it.each(['Enter', ' '])('once the hold acts, the %j still held down presses nothing else', (key) => {
      const onConfirm = vi.fn();
      render(<HoldConfirmButton durationMs={1000} onConfirm={onConfirm}>Sleep</HoldConfirmButton>);
      const btn = screen.getByRole('button');
      act(() => void fireEvent.keyDown(btn, { key }));
      act(() => vi.advanceTimersByTime(1000));
      expect(onConfirm).toHaveBeenCalledTimes(1);
      // What would hear it next: the sleep manager wakes the wall on any key,
      // and the button focus goes back to when a takeover closes.
      const page = vi.fn();
      window.addEventListener('keydown', page);
      window.addEventListener('keyup', page);
      try {
        const repeat = new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true });
        act(() => void btn.dispatchEvent(repeat));
        expect(repeat.defaultPrevented).toBe(true);
        const up = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true });
        act(() => void btn.dispatchEvent(up));
        expect(up.defaultPrevented).toBe(true);
        expect(page).not.toHaveBeenCalled();
        // A fresh press is heard, and holds again.
        act(() => void fireEvent.keyDown(btn, { key }));
        expect(page).toHaveBeenCalledTimes(1);
        act(() => vi.advanceTimersByTime(1000));
        expect(onConfirm).toHaveBeenCalledTimes(2);
        act(() => void fireEvent.keyUp(btn, { key }));
      } finally {
        window.removeEventListener('keydown', page);
        window.removeEventListener('keyup', page);
      }
    });

    it('keeps the browser from pressing the button on Enter or scrolling on Space', () => {
      render(<HoldConfirmButton onConfirm={() => {}}>Stop</HoldConfirmButton>);
      const btn = screen.getByRole('button');
      for (const key of ['Enter', ' ']) {
        const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        act(() => void btn.dispatchEvent(down));
        expect(down.defaultPrevented).toBe(true);
        const up = new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true });
        act(() => void btn.dispatchEvent(up));
        expect(up.defaultPrevented).toBe(true);
      }
    });
  });
});

describe('HoldConfirmButton under a finger that moves', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function sleepButton() {
    const onConfirm = vi.fn();
    render(<HoldConfirmButton durationMs={1000} onConfirm={onConfirm} hint="Keep holding to sleep">Sleep</HoldConfirmButton>);
    return { onConfirm, btn: screen.getByRole('button') };
  }

  it.each(['touch', 'mouse'])('a %s dragged away stops the hold, says nothing, and it stays stopped', (pointerType) => {
    const { onConfirm, btn } = sleepButton();
    act(() => void fireEvent.pointerDown(btn, { pointerId: 1, pointerType, clientX: 100, clientY: 100 }));
    act(() => vi.advanceTimersByTime(300));
    act(() => void fireEvent.pointerMove(btn, { pointerId: 1, pointerType, clientX: 100, clientY: 70 }));
    expect(screen.getByTestId('hold-sweep').style.width).toBe('0%');
    // Back over where it started: still a drag, not a hold.
    act(() => void fireEvent.pointerMove(btn, { pointerId: 1, pointerType, clientX: 100, clientY: 100 }));
    act(() => vi.advanceTimersByTime(1500));
    act(() => void fireEvent.pointerUp(btn, { pointerId: 1, pointerType, clientX: 100, clientY: 100 }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('lets a finger that only trembles finish the hold', () => {
    const { onConfirm, btn } = sleepButton();
    act(() => void fireEvent.pointerDown(btn, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 }));
    act(() => void fireEvent.pointerMove(btn, { pointerId: 1, pointerType: 'touch', clientX: 106, clientY: 92 }));
    act(() => vi.advanceTimersByTime(1000));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('pays no mind to another finger moving', () => {
    const { onConfirm, btn } = sleepButton();
    act(() => void fireEvent.pointerDown(btn, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 }));
    act(() => void fireEvent.pointerMove(btn, { pointerId: 2, pointerType: 'touch', clientX: 400, clientY: 100 }));
    act(() => vi.advanceTimersByTime(1000));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('sets no touch-action of its own, so the wall\'s pan-y lets a drag that starts here be taken', () => {
    const { btn } = sleepButton();
    expect(btn.className).not.toMatch(/\btouch-/);
    expect(btn.style.touchAction).toBe('');
  });
});
