import { describe, it, expect } from 'vitest';
import type { MealSlotType, SavedMeal } from '@/types/config';
import { weekMealsFor, type WeekMeal } from '../meal-week-meals';
import { mealieWeekEntriesToWeekMeals } from '../mealie-map';
import type { MealiePlanEntry } from '../mealie';
import { mergeMealSources } from '../meal-sources';

const ALL: MealSlotType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const chili: SavedMeal = { id: 'm-chili', name: 'Chili' } as SavedMeal;
const wm = (over: Partial<WeekMeal>): WeekMeal => ({ start: '2026-11-23', end: '2026-11-29', slot: 'dinner', kind: 'main', sourceId: 'mealie:1.a', ...over });

describe('weekMealsFor', () => {
  it('lists a week meal on every week its seven days touch, since Mealie may start its week on another day', () => {
    // Mealie's week runs Monday to Sunday; the wall's runs Sunday to Saturday.
    const meals = [wm({ mealId: 'm-chili' })];
    const names = (start: string, end: string) => weekMealsFor(meals, { start, end }, [chili], ALL).map((m) => m.name);
    expect(names('2026-11-22', '2026-11-28')).toEqual(['Chili']);
    expect(names('2026-11-29', '2026-12-05')).toEqual(['Chili']);
    expect(names('2026-11-15', '2026-11-21')).toEqual([]);
    expect(names('2026-11-30', '2026-12-06')).toEqual([]);
  });

  it('is on Today only while today is one of its seven days', () => {
    const meals = [wm({ customText: 'Soup' })];
    const on = (day: string) => weekMealsFor(meals, { start: day, end: day }, [], ALL);
    expect(on('2026-11-23')).toHaveLength(1);
    expect(on('2026-11-29')).toHaveLength(1);
    expect(on('2026-11-30')).toHaveLength(0);
  });

  it('leaves out a meal the household has switched off, and one with nothing to print', () => {
    const meals = [
      wm({ slot: 'lunch', customText: 'Grilled cheese', sourceId: 'mealie:2.a' }),
      wm({ mealId: 'gone', sourceId: 'mealie:3.a' }),
      wm({ customText: 'Chili', sourceId: 'mealie:4.a' }),
    ];
    expect(weekMealsFor(meals, { start: '2026-11-23', end: '2026-11-29' }, [], ['dinner']).map((m) => m.name)).toEqual(['Chili']);
  });

  it('lists them in the order of the day, a main dish before its side', () => {
    const meals = [
      wm({ kind: 'side', customText: 'Rice', sourceId: 'mealie:1.a' }),
      wm({ customText: 'Salmon', sourceId: 'mealie:2.a' }),
      wm({ slot: 'breakfast', customText: 'Granola', sourceId: 'mealie:3.a' }),
      wm({ customText: 'Chili', sourceId: 'mealie:4.a' }),
    ];
    expect(weekMealsFor(meals, { start: '2026-11-23', end: '2026-11-29' }, [], ALL).map((m) => m.name)).toEqual(['Granola', 'Salmon', 'Chili', 'Rice']);
  });

  it('answers nothing for the plan Home Screens keeps itself', () => {
    expect(weekMealsFor(undefined, { start: '2026-11-23', end: '2026-11-29' }, [], ALL)).toEqual([]);
  });
});

describe('mealieWeekEntriesToWeekMeals', () => {
  const ctx = { baseUrl: 'http://mealie.local', groupSlug: 'home' };
  const entry = (over: Partial<MealiePlanEntry>): MealiePlanEntry => ({
    id: 1, date: '2026-11-23', endDate: '2026-11-29', entryType: 'dinner', title: '', text: '', recipeId: null, recipe: null, ...over,
  });

  it('reads a recipe and a note planned for the week, each with its seven days and its meal', () => {
    const { weekMeals, meals } = mealieWeekEntriesToWeekMeals([
      entry({ id: 7, recipeId: 'r1', recipe: { id: 'r1', name: 'Chili', slug: 'chili' } as MealiePlanEntry['recipe'], recipeScale: 2 }),
      entry({ id: 8, entryType: 'lunch', title: 'Grilled cheese' }),
      entry({ id: 9, entryType: 'side', title: 'Rice' }),
    ], ctx);
    expect(meals.map((m) => m.name)).toEqual(['Chili']);
    expect(weekMeals).toMatchObject([
      { start: '2026-11-23', end: '2026-11-29', slot: 'dinner', kind: 'main', mealId: meals[0].id, scale: 2 },
      { slot: 'lunch', kind: 'main', customText: 'Grilled cheese' },
      { slot: 'dinner', kind: 'side', customText: 'Rice' },
    ]);
    expect(new Set(weekMeals.map((w) => w.sourceId)).size).toBe(3);
  });

  it('takes no entry that is planned for a day', () => {
    expect(mealieWeekEntriesToWeekMeals([entry({ endDate: null, title: 'Tacos' })], ctx).weekMeals).toEqual([]);
  });
});

describe('mergeMealSources', () => {
  it("carries Mealie's week meals in Mealie mode and none for the plan kept at home", () => {
    const block = { status: 'ok' as const, plan: [], meals: [], range: { start: '2026-11-22', end: '2026-11-28' }, fetchedAt: 1, weekMeals: [wm({ customText: 'Chili' })] };
    expect(mergeMealSources({ mealie: block }, { planSource: 'mealie' }).weekMeals).toHaveLength(1);
    expect(mergeMealSources({ mealie: block }, {}).weekMeals).toEqual([]);
  });
});
