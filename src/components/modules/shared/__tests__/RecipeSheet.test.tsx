// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/i18n', () => ({
  useTranslate: () => (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  useFormattingLocale: () => 'en-US',
}));
vi.mock('../MealRatingWall', () => ({ FamilyMealStars: () => null, useShowsFamilyStars: () => false }));
vi.mock('@/lib/interaction-hold', () => ({ holdRotationFor: vi.fn() }));

import type { SavedMeal } from '@/types/config';
import { RECIPE_PAGE_TURN_MS, type RecipeDetail } from '@/lib/meal-recipe';
import { RecipeSheet } from '../RecipeSheet';

/**
 * The recipe on a touch wall, as far as a page with no layout can show it:
 * the buttons, steps and dots drive the page and the marked step. Every step
 * is measured 100 tall in a box of 250, so five steps make three pages.
 */

const meal = { id: 'm1', name: 'Tomato soup' } as SavedMeal;
const recipe: RecipeDetail = {
  ingredients: [{ text: 'Tomatoes' }, { text: 'Salt' }, { text: 'Salt' }],
  steps: [1, 2, 3, 4, 5].map((n) => ({ text: `Do thing ${n}` })),
  notes: [],
} as RecipeDetail;

const onCook = vi.fn();
function show(props: { interactive?: boolean; resetKey?: string; recipe?: RecipeDetail } = {}) {
  const sheet = (p: typeof props) => (
    <RecipeSheet
      meal={meal}
      recipe={{ status: 'ready', recipe: p.recipe ?? recipe }}
      serving={null}
      courses={[]}
      timeFormat="12h"
      P={(n) => n}
      padding="0px"
      headerFont="serif"
      layout="portrait"
      showPicture={false}
      interactive={p.interactive ?? true}
      resetKey={p.resetKey ?? 'm1'}
      onCook={onCook}
    />
  );
  const view = render(sheet(props));
  return { rerender: (next: typeof props) => view.rerender(sheet(next)) };
}

const sheetEl = () => screen.getByTestId('recipe-sheet');
const page = () => sheetEl().getAttribute('data-page');
const stepNumbers = () => screen.getAllByTestId('recipe-step').map((el) => el.textContent);
const currentStep = () => screen.getAllByTestId('recipe-step').find((el) => el.hasAttribute('data-current'))?.textContent ?? null;
const press = (testId: string) => fireEvent.click(screen.getByTestId(testId));

let restore: Array<() => void> = [];
beforeEach(() => {
  vi.useFakeTimers();
  onCook.mockClear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  for (const [name, value] of [['offsetHeight', 100], ['clientHeight', 250], ['clientWidth', 1080]] as const) {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
    restore.push(() => {
      if (before) Object.defineProperty(HTMLElement.prototype, name, before);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
    });
  }
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  restore.forEach((undo) => undo());
  restore = [];
});

describe('RecipeSheet on a touch wall', () => {
  it('cuts the steps into pages and turns them by the clock until someone touches it', () => {
    show();
    expect(sheetEl().getAttribute('data-pages')).toBe('3');
    expect(page()).toBe('0');
    expect(sheetEl().hasAttribute('data-turning')).toBe(true);
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    expect(page()).toBe('1');
    expect(stepNumbers()).toEqual(['3Do thing 3', '4Do thing 4']);

    fireEvent.pointerDown(sheetEl());
    expect(sheetEl().hasAttribute('data-turning')).toBe(false);
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS * 2); });
    expect(page()).toBe('1');
    expect(onCook).not.toHaveBeenCalled();
  });

  it('Next marks the first step of the page on view, then walks on and takes the page along', () => {
    show();
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    press('recipe-next');
    expect(currentStep()).toBe('3Do thing 3');
    expect(onCook).toHaveBeenCalledTimes(1);
    // Following a step, the dots step aside.
    expect(screen.queryByTestId('recipe-dots')).toBeNull();
    press('recipe-next');
    press('recipe-next');
    expect(page()).toBe('2');
    expect(currentStep()).toBe('5Do thing 5');
    expect((screen.getByTestId('recipe-next') as HTMLButtonElement).disabled).toBe(true);
    press('recipe-back');
    expect(page()).toBe('1');
    expect(currentStep()).toBe('4Do thing 4');
  });

  it('Back with no step marked turns the page back and stops at page one', () => {
    show();
    fireEvent.click(screen.getAllByTestId('recipe-dot')[2]);
    expect(page()).toBe('2');
    press('recipe-back');
    expect(page()).toBe('1');
    press('recipe-back');
    expect(page()).toBe('0');
    expect((screen.getByTestId('recipe-back') as HTMLButtonElement).disabled).toBe(true);
  });

  it('the line back to the ingredients peeks at page one and keeps the marked step', () => {
    show();
    fireEvent.click(screen.getAllByTestId('recipe-dot')[1]);
    fireEvent.click(screen.getAllByTestId('recipe-step')[1]);
    expect(currentStep()).toBe('4Do thing 4');
    press('recipe-ingredients-line');
    expect(page()).toBe('0');
    // Peeking: the dots are back, and no step on this page is the current one.
    expect(screen.getByTestId('recipe-dots')).toBeTruthy();
    expect(currentStep()).toBeNull();
    press('recipe-next');
    expect(page()).toBe('2');
    expect(currentStep()).toBe('5Do thing 5');
  });

  it('ticks an ingredient line, one copy of a repeated line at a time, and forgets them for another recipe', () => {
    const view = show();
    const lines = () => screen.getAllByTestId('recipe-ingredient');
    const ticked = () => lines().map((el) => el.hasAttribute('data-ticked'));
    fireEvent.click(lines()[2]);
    expect(ticked()).toEqual([false, false, true]);
    fireEvent.click(lines()[1]);
    fireEvent.click(lines()[2]);
    expect(ticked()).toEqual([false, true, false]);
    press('recipe-next');
    view.rerender({ resetKey: 'm2' });
    expect(ticked()).toEqual([false, false, false]);
    expect(currentStep()).toBeNull();
    expect(page()).toBe('0');
  });

  it('fills each headed part of the ingredients down the left column, then the right', () => {
    const text = (n: number) => ({ text: `Thing ${n}` });
    show({
      recipe: {
        ...recipe,
        ingredients: [text(1), text(2), text(3), { ...text(4), heading: 'For the sauce' }, text(5), text(6), text(7), text(8)],
      } as RecipeDetail,
    });
    const parts = screen.getAllByTestId('recipe-ingredients-part');
    // Three lines in two rows, then five in three: the browser fills a column before it starts the next.
    expect(parts.map((el) => [el.style.gridAutoFlow, el.style.gridTemplateRows, el.children.length])).toEqual([
      ['column', 'repeat(2, auto)', 3],
      ['column', 'repeat(3, auto)', 5],
    ]);
    expect(screen.getAllByTestId('recipe-ingredient').map((el) => el.textContent)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `Thing ${n}`));
  });

  it('a wall nobody can touch has no buttons and just turns its pages', () => {
    show({ interactive: false });
    expect(screen.queryByTestId('recipe-next')).toBeNull();
    expect(screen.queryByTestId('recipe-dot')).toBeNull();
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS * 3); });
    expect(page()).toBe('0');
    act(() => { vi.advanceTimersByTime(RECIPE_PAGE_TURN_MS); });
    expect(page()).toBe('1');
  });
});
