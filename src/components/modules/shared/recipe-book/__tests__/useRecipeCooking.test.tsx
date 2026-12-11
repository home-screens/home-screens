// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

vi.mock('@/lib/interaction-hold', () => ({ holdRotationFor: vi.fn() }));

import { holdRotationFor } from '@/lib/interaction-hold';
import { RECIPE_PAGE_TURN_MS } from '@/lib/meal-recipe';
import { RECIPE_TAP_HOLD_MS } from '../recipe-cooking';
import { useRecipeCooking } from '../useRecipeCooking';

const steps = Array.from({ length: 7 }, (_, i) => ({ text: `Step ${i + 1}` }));
const pages = [[0, 1], [2, 3, 4], [5, 6]];

interface Props { resetKey: string; held?: boolean; pages?: number[][] }
const onCook = vi.fn();
const mount = (initialProps: Props = { resetKey: 'soup' }) => renderHook(
  (props: Props) => useRecipeCooking(steps, props.pages ?? pages, { resetKey: props.resetKey, held: props.held, onCook }),
  { initialProps },
);

beforeEach(() => {
  vi.useFakeTimers();
  onCook.mockClear();
  vi.mocked(holdRotationFor).mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useRecipeCooking', () => {
  it('turns the pages by the clock while nobody has touched it, round to page one', () => {
    const { result } = mount();
    expect(result.current.turns).toBe(true);
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    expect(result.current.shownPage).toBe(1);
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    expect(result.current.shownPage).toBe(2);
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    expect(result.current.shownPage).toBe(0);
    expect(onCook).not.toHaveBeenCalled();
    expect(holdRotationFor).not.toHaveBeenCalled();
  });

  it('stops turning at the first touch, without calling it cooking', () => {
    const { result } = mount();
    act(() => { result.current.touch(); });
    expect(result.current.turns).toBe(false);
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS * 3); });
    expect(result.current.shownPage).toBe(0);
    expect(onCook).not.toHaveBeenCalled();
  });

  it('holds still while the card says someone is cooking, and for a recipe of one page', () => {
    expect(mount({ resetKey: 'soup', held: true }).result.current.turns).toBe(false);
    expect(mount({ resetKey: 'soup', pages: [[0, 1, 2, 3, 4, 5, 6]] }).result.current.turns).toBe(false);
  });

  it('Next marks the first step of the page the clock turned to, and the page follows the marker', () => {
    const { result } = mount();
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    act(() => { result.current.nextStep(); });
    expect(result.current.marker).toBe(2);
    expect(result.current.onMarkedStep).toBe(true);
    expect(result.current.turns).toBe(false);
    act(() => { result.current.backStep(); });
    expect(result.current.marker).toBe(1);
    expect(result.current.shownPage).toBe(0);
  });

  it('a page tap while cooking peeks, and the next step button goes back to the marked step', () => {
    const { result } = mount();
    act(() => { result.current.jumpTo(5); });
    act(() => { result.current.goToPage(0); });
    expect(result.current.shownPage).toBe(0);
    expect(result.current.marker).toBe(5);
    expect(result.current.onMarkedStep).toBe(false);
    act(() => { result.current.nextStep(); });
    expect(result.current.marker).toBe(6);
    expect(result.current.shownPage).toBe(2);
    expect(result.current.onMarkedStep).toBe(true);
  });

  it.each([
    ['Next', (c: ReturnType<typeof useRecipeCooking>) => c.nextStep()],
    ['Back', (c: ReturnType<typeof useRecipeCooking>) => c.backStep()],
    ['a step', (c: ReturnType<typeof useRecipeCooking>) => c.jumpTo(3)],
    ['a page dot', (c: ReturnType<typeof useRecipeCooking>) => c.goToPage(1)],
    ['a tick', (c: ReturnType<typeof useRecipeCooking>) => c.tick('0|flour')],
    ['a course', (c: ReturnType<typeof useRecipeCooking>) => c.cook()],
  ])('%s keeps the screen here for five minutes and tells the card someone is cooking', (_name, press) => {
    const { result } = mount();
    act(() => { press(result.current); });
    expect(holdRotationFor).toHaveBeenCalledWith(RECIPE_TAP_HOLD_MS);
    expect(RECIPE_TAP_HOLD_MS).toBe(5 * 60_000);
    expect(onCook).toHaveBeenCalledTimes(1);
    expect(result.current.turns).toBe(false);
  });

  it('ticks and unticks a line by its key', () => {
    const { result } = mount();
    act(() => { result.current.tick('0|flour'); });
    expect([...result.current.ticked]).toEqual(['0|flour']);
    act(() => { result.current.tick('0|flour'); });
    expect(result.current.ticked.size).toBe(0);
  });

  it('starts over for another recipe: page one, no step, no ticks, turning again', () => {
    const { result, rerender } = mount();
    act(() => { result.current.jumpTo(5); });
    act(() => { result.current.tick('0|flour'); });
    rerender({ resetKey: 'stew' });
    expect(result.current.marker).toBeNull();
    expect(result.current.shownPage).toBe(0);
    expect(result.current.ticked.size).toBe(0);
    expect(result.current.turns).toBe(true);
  });

  it('keeps the marked step when the pages are measured again', () => {
    const { result, rerender } = mount();
    act(() => { result.current.jumpTo(5); });
    expect(result.current.shownPage).toBe(2);
    rerender({ resetKey: 'soup', pages: [[0, 1, 2], [3, 4, 5, 6]] });
    expect(result.current.marker).toBe(5);
    expect(result.current.shownPage).toBe(1);
  });
});
