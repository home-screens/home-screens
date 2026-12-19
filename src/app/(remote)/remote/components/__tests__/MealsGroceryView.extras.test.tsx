// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/i18n/provider';
import { isoDateInTZ } from '@/lib/timezone';
import core from '@/translations/en-US/core.json';
import remote from '@/translations/en-US/remote.json';
import type { GroceryList } from '@/lib/grocery-utils';
import type { TodoList } from '@/types/todos';
import type { SavedMeal } from '@/types/config';

const NOW = new Date().toISOString();
const shopping: TodoList = {
  id: 'shop', name: 'Shopping', slug: 'shopping', color: '#22c55e', repeat: 'never', createdAt: NOW, updatedAt: NOW,
  items: [
    { id: 'towels', text: 'Paper towels', completed: false, createdAt: NOW },
    { id: 'food', text: 'Dog food', completed: true, createdAt: NOW, completedAt: NOW },
  ],
};

const useTodoLists = vi.fn();
const toggleItem = vi.fn();
const addItem = vi.fn(async (_listId: string, _text: string) => true);
const onAddIngredients = vi.fn();
const onSaveTyped = vi.fn();
const onPickExtrasList = vi.fn();
vi.mock('../../hooks/useTodoLists', () => ({ useTodoLists: (...args: unknown[]) => useTodoLists(...args) }));
const shareOrCopyText = vi.fn(async (_text: string) => 'copied' as const);
vi.mock('../share-text', () => ({ shareOrCopyText: (text: string) => shareOrCopyText(text) }));

import MealsGroceryView from '../MealsGroceryView';
import { HouseholdClockProvider } from '../../household-clock';

const groceryList: GroceryList = new Map([
  ['dairy', { items: [{ name: 'Eggs', amount: '4', checked: false }, { name: 'Milk', amount: '2 cups', checked: true }] }],
]) as unknown as GroceryList;

function view(extras: { listId: string; since: string } | null, more: Partial<React.ComponentProps<typeof MealsGroceryView>> = {}) {
  return render(
    <I18nProvider locale="en-US" blob={{ core, remote }}>
      <HouseholdClockProvider timezone="UTC" today={isoDateInTZ(new Date(), 'UTC')} timeFormat="12h">
        <MealsGroceryView
          groceryList={groceryList}
          groceryStats={{ total: 2, checked: 1 }}
          withoutIngredients={[]}
          typed={[]}
          planned
          onAddIngredients={onAddIngredients}
          onSaveTyped={onSaveTyped}
          onPlanWeek={() => {}}
          toggleGroceryItem={async () => {}}
          week={{ thisWeek: true, range: '' }}
          extras={extras}
          onOpenList={() => {}}
          {...more}
        />
      </HouseholdClockProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useTodoLists.mockReturnValue({ lists: [shopping], toggleItem, addItem });
});
afterEach(cleanup);

describe('MealsGroceryView with a list for other things to buy', () => {
  it('counts that list with the ingredients and shares what is still to get on it', async () => {
    view({ listId: 'shop', since: '2000-01-01' });
    expect(screen.getByText(/2 of 4/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: remote.mealsGrocery.shareButton }));
    await waitFor(() => expect(shareOrCopyText).toHaveBeenCalled());
    const text = shareOrCopyText.mock.calls[0][0];
    expect(text).toContain('Eggs (4)');
    expect(text).toContain('Shopping\n  Paper towels');
    expect(text).not.toContain('Dog food');
  });

  it('ticks an item there on its own list', () => {
    view({ listId: 'shop', since: '2000-01-01' });
    fireEvent.click(screen.getByText('Paper towels'));
    expect(toggleItem).toHaveBeenCalledWith('shop', 'towels');
  });

  it('reads no lists at all without one picked', () => {
    view(null);
    expect(useTodoLists).not.toHaveBeenCalled();
    expect(screen.getByText(/1 of 2/)).toBeTruthy();
  });

  it('adds to that list from the box on its group', async () => {
    view({ listId: 'shop', since: '2000-01-01' });
    const box = screen.getByPlaceholderText('Add to Shopping');
    fireEvent.change(box, { target: { value: ' Milk ' } });
    fireEvent.submit(box.closest('form')!);
    await waitFor(() => expect(addItem).toHaveBeenCalledWith('shop', 'Milk'));
    await waitFor(() => expect((box as HTMLInputElement).value).toBe(''));
  });

  it('offers to pick a list only when asked to', () => {
    view(null);
    expect(screen.queryByText(remote.mealsGrocery.pickList.action)).toBeNull();
    cleanup();
    view(null, { onPickExtrasList });
    fireEvent.click(screen.getByText(remote.mealsGrocery.pickList.action));
    expect(onPickExtrasList).toHaveBeenCalled();
  });
});

describe('MealsGroceryView with meals that add nothing', () => {
  const salmon = { id: 'salmon', name: 'Baked salmon and rice' } as SavedMeal;
  const fish = { text: 'Fish sticks', date: '2026-12-16', slot: 'dinner' as const };

  it('makes each one a row that opens the right form', () => {
    view(null, { withoutIngredients: [salmon], typed: [fish] });
    expect(screen.getByText('2 meals add nothing to the list yet')).toBeTruthy();
    expect(screen.getByText('Typed in on Wednesday, so nothing is saved for it')).toBeTruthy();
    fireEvent.click(screen.getByText('Baked salmon and rice'));
    expect(onAddIngredients).toHaveBeenCalledWith(salmon);
    fireEvent.click(screen.getByText('Fish sticks'));
    expect(onSaveTyped).toHaveBeenCalledWith(fish);
  });

  it('folds a long run behind Show more', () => {
    const many = ['Soup', 'Stew', 'Pie', 'Curry', 'Chili'].map((name) => ({ id: name, name }) as SavedMeal);
    view(null, { withoutIngredients: many });
    expect(screen.queryByText('Chili')).toBeNull();
    fireEvent.click(screen.getByText('Show 2 more'));
    expect(screen.getByText('Chili')).toBeTruthy();
  });

  it('offers the plan when the list is empty and nothing is planned', () => {
    const onPlanWeek = vi.fn();
    view(null, { groceryList: new Map() as GroceryList, groceryStats: { total: 0, checked: 0 }, planned: false, onPlanWeek });
    fireEvent.click(screen.getByRole('button', { name: remote.mealsGrocery.empty.planThisWeek }));
    expect(onPlanWeek).toHaveBeenCalled();
  });

  it('still offers the plan when only the other things to buy are on the list', () => {
    const onPlanWeek = vi.fn();
    view({ listId: 'shop', since: '2000-01-01' }, { groceryList: new Map() as GroceryList, groceryStats: { total: 0, checked: 0 }, planned: false, onPlanWeek });
    expect(screen.queryByText(remote.mealsGrocery.empty.title)).toBeNull();
    const row = screen.getByRole('button', { name: new RegExp(remote.mealsTab.weekView.empty.title) });
    expect(row.textContent).toContain(remote.mealsGrocery.empty.planThisWeek);
    fireEvent.click(row);
    expect(onPlanWeek).toHaveBeenCalled();
  });

  it('says nothing about the plan once something is planned', () => {
    view({ listId: 'shop', since: '2000-01-01' });
    expect(screen.queryByText(remote.mealsTab.weekView.empty.title)).toBeNull();
  });
});
