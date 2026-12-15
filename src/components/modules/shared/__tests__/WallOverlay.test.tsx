// @vitest-environment jsdom

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getThemeTokens } from '@/lib/fullscreen-themes';
import { useInteractionHeld } from '@/lib/interaction-hold';
import { DOUBLE_TAP_MS } from '@/lib/sheet-tap-guard';
import { WallOverlay, WallSheetPanel } from '../WallOverlay';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const theme = getThemeTokens('linen');

function sheet(onClose: () => void, extra: Partial<Parameters<typeof WallOverlay>[0]> = {}) {
  return (
    <WallOverlay label="Dentist" onClose={onClose} autoCloseMs={10_000} {...extra}>
      <WallSheetPanel variant="sheet" theme={theme} data-detail-style="sheet">
        <p>Bring the forms</p>
      </WallSheetPanel>
    </WallOverlay>
  );
}

describe('WallOverlay', () => {
  it('is a labelled dialog on the body that holds the screen while mounted', () => {
    function HoldProbe() {
      return <span data-testid="hold">{useInteractionHeld() ? 'held' : 'free'}</span>;
    }
    const probe = render(<HoldProbe />);
    const { unmount } = render(sheet(() => {}));
    const dialog = screen.getByRole('dialog', { name: 'Dentist' });
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.querySelector('[data-detail-style="sheet"]')).not.toBeNull();
    expect(probe.getByTestId('hold').textContent).toBe('held');
    unmount();
    expect(probe.getByTestId('hold').textContent).toBe('free');
  });

  it('a settled tap on the scrim closes; a tap on the panel does not', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(sheet(onClose));
    act(() => { vi.advanceTimersByTime(DOUBLE_TAP_MS); });
    fireEvent.click(screen.getByText('Bring the forms'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a scrim tap within a double tap of opening is the tap that opened it', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(sheet(onClose));
    act(() => { vi.advanceTimersByTime(DOUBLE_TAP_MS - 50); });
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('with closeOnScrim off the scrim ignores taps', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(sheet(onClose, { closeOnScrim: false }));
    act(() => { vi.advanceTimersByTime(DOUBLE_TAP_MS); });
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes itself in time, counted from the last touch, and not while paused', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const { rerender } = render(sheet(onClose));
    act(() => { vi.advanceTimersByTime(8_000); });
    fireEvent.pointerDown(screen.getByText('Bring the forms'));
    act(() => { vi.advanceTimersByTime(8_000); });
    expect(onClose).not.toHaveBeenCalled();
    rerender(sheet(onClose, { paused: true }));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(onClose).not.toHaveBeenCalled();
    rerender(sheet(onClose, { paused: false }));
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes focus from what opened it, closes on Escape or Back, and gives focus back', () => {
    const onClose = vi.fn();
    const opener = render(<button type="button">Add to Groceries</button>);
    const button = opener.getByText('Add to Groceries');
    button.focus();
    const { unmount } = render(sheet(onClose));
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.activeElement!, { key: 'BrowserBack' });
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(document.activeElement).toBe(button);
  });

  it('counts a key as a touch, so typing on a keyboard keeps it open', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(sheet(onClose));
    act(() => { vi.advanceTimersByTime(8_000); });
    fireEvent.keyDown(document.activeElement!, { key: 'e' });
    act(() => { vi.advanceTimersByTime(8_000); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('counts a turn of the mouse wheel as a touch, so reading a long sheet keeps it open', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(sheet(onClose));
    act(() => { vi.advanceTimersByTime(8_000); });
    fireEvent.wheel(screen.getByText('Bring the forms'), { deltaY: 120 });
    act(() => { vi.advanceTimersByTime(8_000); });
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('WallSheetPanel with a footer', () => {
  function withFooter() {
    return (
      <WallOverlay label="Leg day" onClose={() => {}} autoCloseMs={10_000}>
        <WallSheetPanel variant="sheet" theme={theme} edge="#10b981" footer={<button type="button">Close</button>}>
          <p>Warm-up</p>
        </WallSheetPanel>
      </WallOverlay>
    );
  }

  /** jsdom lays nothing out: the part shows 400 px of 1000. */
  function layOut(box: HTMLElement) {
    Object.defineProperty(box, 'clientHeight', { configurable: true, get: () => 400 });
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => 1000 });
  }

  it('scrolls only what is above the footer, under a band in the edge colour', () => {
    render(withFooter());
    const scroll = screen.getByText('Warm-up').closest('[data-sheet-scroll]') as HTMLElement;
    const footer = screen.getByRole('button', { name: 'Close' }).closest('[data-sheet-footer]') as HTMLElement;
    expect(scroll).not.toBeNull();
    expect(footer).not.toBeNull();
    expect(scroll.contains(footer)).toBe(false);
    expect(scroll.style.overflowY).toBe('auto');
    // The panel itself no longer scrolls, so the footer cannot be scrolled away.
    expect((scroll.parentElement as HTMLElement).style.overflow).toBe('hidden');
    expect((scroll.previousElementSibling as HTMLElement).style.background).toBe('rgb(16, 185, 129)');
  });

  // jsdom keeps no mask in a style, so the fade is read from the mark beside it.
  it('fades the foot of the scrolling part while there is more below, and not once the end shows', () => {
    render(withFooter());
    const scroll = screen.getByText('Warm-up').closest('[data-sheet-scroll]') as HTMLElement;
    expect(scroll.hasAttribute('data-more-below')).toBe(false);
    layOut(scroll);
    fireEvent.scroll(scroll);
    expect(scroll.hasAttribute('data-more-below')).toBe(true);
    scroll.scrollTop = 600;
    fireEvent.scroll(scroll);
    expect(scroll.hasAttribute('data-more-below')).toBe(false);
  });

  it('without a footer the whole panel scrolls as before, with what it holds directly inside', () => {
    render(sheet(() => {}));
    const text = screen.getByText('Bring the forms');
    const panel = text.parentElement as HTMLElement;
    expect(panel.getAttribute('data-detail-style')).toBe('sheet');
    expect(panel.style.overflowY).toBe('auto');
    expect(panel.querySelector('[data-sheet-scroll]')).toBeNull();
  });
});
