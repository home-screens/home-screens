import { describe, it, expect } from 'vitest';
import type { PlannedMeal, SavedMeal } from '@/types/config';
import { mealieMealId } from '@/lib/mealie-map';
import { mealShopRecipes, stepShopTimes, weekRecipesToShop, weekShopStart } from '@/lib/mealie-week-shop';
import { plannedTypedMeals } from '@/lib/grocery-utils';
import { planTypedAsMeal } from '@/lib/meal-plan-actions';

const TACOS = mealieMealId('7b1c2a4e-5d3f-4e8a-9b6c-1f2e3d4c5b6a');
const SOUP = mealieMealId('2f6d1c3b-8a4e-4c7d-9e5f-6a7b8c9d0e1f');
const RICE = mealieMealId('9e1cf59f-7a72-4074-a0d9-ffd13dbc840e');
const meals = [{ id: TACOS, name: 'Tacos' }, { id: SOUP, name: 'Chicken noodle soup' }, { id: RICE, name: 'Rice' }] as SavedMeal[];
const plan: PlannedMeal[] = [
  { date: '2026-12-19', slot: 'dinner', mealId: TACOS },
  { date: '2026-12-15', slot: 'dinner', mealId: TACOS, courses: [{ kind: 'side', mealId: RICE, scale: 2 }] },
  { date: '2026-12-16', slot: 'dinner', customText: 'Fish sticks' },
  { date: '2026-12-17', slot: 'dinner', mealId: SOUP, courses: [{ kind: 'side', customText: 'fish  sticks' }, { kind: 'dessert', customText: 'Ice cream' }] },
  { date: '2026-12-18', slot: 'dinner', mealId: 'homemade' },
];

describe('weekRecipesToShop', () => {
  it('lists each recipe once, in the order of the week, with its days and batches', () => {
    const { recipes } = weekRecipesToShop(plan, [], meals, null);
    expect(recipes).toEqual([
      { mealId: TACOS, name: 'Tacos', dates: ['2026-12-15', '2026-12-19'], times: 2, onList: 0 },
      { mealId: RICE, name: 'Rice', dates: ['2026-12-15'], times: 2, onList: 0 },
      { mealId: SOUP, name: 'Chicken noodle soup', dates: ['2026-12-17'], times: 1, onList: 0 },
    ]);
  });

  it('says which the list is shopping for already, and counts a meal with no day chosen', () => {
    const weekMeals = [{ start: '2026-12-14', end: '2026-12-20', slot: 'dinner' as const, kind: 'main' as const, mealId: SOUP, sourceId: 'mealie:9' }];
    const { recipes } = weekRecipesToShop(plan, weekMeals, meals, { recipeBatches: [{ mealId: TACOS, times: 1 }] });
    expect(recipes.find((r) => r.mealId === TACOS)?.onList).toBe(1);
    expect(recipes.find((r) => r.mealId === SOUP)).toMatchObject({ times: 2, dates: ['2026-12-17'] });
  });

  it('names what was typed in, once', () => {
    expect(weekRecipesToShop(plan, [], meals, null).typed.map((m) => m.text)).toEqual(['Fish sticks', 'Ice cream']);
  });

  it('starts a recipe not on the list ticked for all its batches, and one already there unticked at one', () => {
    const { recipes } = weekRecipesToShop(plan, [], meals, { recipeBatches: [{ mealId: TACOS, times: 1 }] });
    const start = weekShopStart(recipes);
    expect(start.get(TACOS)).toEqual({ on: false, times: 1 });
    expect(start.get(RICE)).toEqual({ on: true, times: 2 });
  });

  it('steps batches between one and the most an add takes', () => {
    expect(stepShopTimes(1, -1)).toBe(1);
    expect(stepShopTimes(1.5, 1)).toBe(3);
    expect(stepShopTimes(20, 1)).toBe(20);
  });
});

describe('mealShopRecipes', () => {
  it("is one meal's recipes, main dish first, with their batches", () => {
    expect(mealShopRecipes(plan[1])).toEqual([{ mealId: TACOS, times: 1 }, { mealId: RICE, times: 2 }]);
    expect(mealShopRecipes(plan[2])).toEqual([]);
    expect(mealShopRecipes(undefined)).toEqual([]);
  });
});

describe('typed meals', () => {
  it('finds main dishes and courses typed in, by the first day they are on', () => {
    expect(plannedTypedMeals(plan)).toEqual([
      { text: 'Fish sticks', date: '2026-12-16', slot: 'dinner' },
      { text: 'Ice cream', date: '2026-12-17', slot: 'dinner' },
    ]);
  });

  it('puts the saved meal wherever those words stand on the days named, and nowhere else', () => {
    const dates = ['2026-12-16', '2026-12-17'];
    const next = planTypedAsMeal(plan, dates, 'fish sticks', 'saved-1');
    expect(next[2]).toEqual({ date: '2026-12-16', slot: 'dinner', mealId: 'saved-1' });
    expect(next[3].courses).toEqual([{ kind: 'side', mealId: 'saved-1' }, { kind: 'dessert', customText: 'Ice cream' }]);
    expect(next[0]).toBe(plan[0]);
    expect(planTypedAsMeal(plan, ['2026-12-15'], 'Fish sticks', 'saved-1')).toBe(plan);
  });
});
