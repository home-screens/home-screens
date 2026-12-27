import { describe, expect, it } from 'vitest';
import type { PlannedMeal } from '@/types/config';
import {
  forgetTypedMeal, MAX_TYPED_MEALS, newlyTypedMeal, normalizeTypedMeals, rememberTypedMeal, typedMealChoices, unlearnTypedMeal,
} from '../typed-meals';

const STARTERS = ['Leftovers', 'Eating out', 'Takeout'];

describe('remembering typed meals', () => {
  it('puts the last one used first, one entry for two spellings, the oldest dropped at the limit', () => {
    let memory = rememberTypedMeal(undefined, '  Pizza   night ');
    memory = rememberTypedMeal(memory, 'Leftovers');
    memory = rememberTypedMeal(memory, 'pizza night');
    expect(memory).toEqual({ recent: ['pizza night', 'Leftovers'] });
    for (let i = 0; i < MAX_TYPED_MEALS; i++) memory = rememberTypedMeal(memory, `Meal ${i}`);
    expect(memory?.recent).toHaveLength(MAX_TYPED_MEALS);
    expect(memory?.recent).not.toContain('Leftovers');
  });

  it('leaves out nothing and words too long to offer again', () => {
    expect(rememberTypedMeal(undefined, '  ')).toBeUndefined();
    expect(rememberTypedMeal({ recent: ['Leftovers'] }, 'x'.repeat(61))).toEqual({ recent: ['Leftovers'] });
  });

  it('reads damaged data as what is usable in it', () => {
    expect(normalizeTypedMeals({ recent: ['Soup', 4, '', 'soup'] })).toEqual({ recent: ['Soup'] });
    expect(normalizeTypedMeals('Soup')).toBeUndefined();
  });
});

describe('the meals offered', () => {
  it('fills up to three with ready-made ones, which give way to the family\'s own', () => {
    expect(typedMealChoices(undefined, STARTERS)).toEqual(STARTERS);
    expect(typedMealChoices({ recent: ['Pizza night'] }, STARTERS)).toEqual(['Pizza night', 'Leftovers', 'Eating out']);
    expect(typedMealChoices({ recent: ['a', 'b', 'c', 'd'] }, STARTERS)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('keeps a forgotten ready-made meal away until it is planned again', () => {
    const gone = forgetTypedMeal(undefined, 'Takeout');
    expect(typedMealChoices(gone, STARTERS)).toEqual(['Leftovers', 'Eating out']);
    expect(typedMealChoices(rememberTypedMeal(gone, 'Takeout'), STARTERS)[0]).toBe('Takeout');
  });

  it('puts one back where it was, and unlearns one as if never typed', () => {
    const memory = { recent: ['a', 'b', 'c'] };
    expect(rememberTypedMeal(forgetTypedMeal(memory, 'b'), 'b', 1)).toEqual(memory);
    expect(unlearnTypedMeal({ recent: ['Leftovres'] }, 'Leftovres')).toBeUndefined();
  });
});

describe('noticing somebody typed a meal', () => {
  const meal = (date: string, extra: Partial<PlannedMeal>): PlannedMeal => ({ date, slot: 'dinner', ...extra });
  it('is one changed main dish, never a copied week or a side', () => {
    const typed = meal('2026-11-18', { customText: 'Leftovers' });
    expect(newlyTypedMeal([], [typed])).toBe('Leftovers');
    expect(newlyTypedMeal([], [typed, meal('2026-11-19', { customText: 'Soup' })])).toBeNull();
    expect(newlyTypedMeal([typed], [])).toBeNull();
    expect(newlyTypedMeal([], [meal('2026-11-18', { mealId: 'tacos' })])).toBeNull();
    expect(newlyTypedMeal([typed], [{ ...typed, courses: [{ kind: 'side', customText: 'Salad' }] }])).toBeNull();
  });
});
