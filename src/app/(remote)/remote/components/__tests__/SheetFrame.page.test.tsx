// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen as dom } from '@testing-library/react';

vi.mock('@/i18n', () => ({ useTranslate: () => (key: string) => key, useFormattingLocale: () => 'en-US' }));

import MealTimeChip from '@/components/meals/MealTimeChip';
import SheetFrame from '../SheetFrame';

const back = () => {
  act(() => { window.history.back(); });
  act(() => { vi.advanceTimersByTime(10); });
};

describe('a sheet and the page under it', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, '', '/remote?tab=meals');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function Page({ open, dim, onClose }: { open: boolean; dim?: boolean; onClose?: () => void }) {
    return (
      <>
        <main data-testid="page"><button>Opener</button></main>
        {open && <SheetFrame layer="sheet" label="Dinner" dim={dim} onClose={onClose}><MealTimeChip value="18:00" onChange={() => {}} slot="dinner" timeFormat="24h" variant="phone" /></SheetFrame>}
      </>
    );
  }

  it('keeps the page from a screen reader while it is up, and still closes from a tap beside it', () => {
    const onClose = vi.fn();
    const { rerender } = render(<Page open={false} />);
    dom.getByText('Opener').focus();
    rerender(<Page open onClose={onClose} />);
    expect(dom.getByTestId('page').getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(dom.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);

    const focus = vi.spyOn(dom.getByText('Opener'), 'focus');
    rerender(<Page open={false} />);
    expect(dom.getByTestId('page').hasAttribute('aria-hidden')).toBe(false);
    // Going back to what opened it must not scroll the page or a long form.
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('leaves the page readable under a sheet that leaves it in use', () => {
    render(<Page open dim={false} />);
    expect(dom.getByTestId('page').hasAttribute('aria-hidden')).toBe(false);
  });

  it('closes the time chooser on Back, and the sheet on the next one', () => {
    const onClose = vi.fn();
    render(<Page open onClose={onClose} />);
    act(() => { vi.advanceTimersByTime(10); });
    fireEvent.click(dom.getByText(/6:00|18:00/));
    act(() => { vi.advanceTimersByTime(10); });
    expect(dom.queryByRole('dialog', { name: 'mealTimeChip.setMealTime' })).not.toBeNull();

    back();
    expect(dom.queryByRole('dialog', { name: 'mealTimeChip.setMealTime' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    back();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
