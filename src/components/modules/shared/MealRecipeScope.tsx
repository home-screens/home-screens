'use client';

import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';
import type { SavedMeal } from '@/types/config';
import { MealRecipeContext, type MealRecipeContextValue, type MealServingRef } from './MealRecipeContext';

const RecipeCard = lazy(() => import('./RecipeCard').then((m) => ({ default: m.RecipeCard })));
const WallTypedMealSheet = lazy(() => import('./WallTypedMealSheet'));
const MealPickSheet = lazy(() => import('./WallMealPickSheet').then((m) => ({ default: m.MealPickSheet })));

/** The one thing open over the module: a recipe, a typed meal, or the picker replacing either. */
type Open =
  | { kind: 'card'; meal: SavedMeal; at?: MealServingRef }
  | { kind: 'typed'; at: MealServingRef }
  | { kind: 'change'; at: MealServingRef };

/**
 * `MealRecipeContext` for a meal module's views, with what a tapped meal
 * opens kept here instead of inside the meal's own row. The row goes when its
 * meal does: taking Tuesday's curry off the menu from its own card used to
 * take the card, the sheet over it and its Undo along with it.
 */
export function MealRecipeScope({ value, children }: { value: MealRecipeContextValue; children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const openCard = useCallback((meal: SavedMeal, at?: MealServingRef) => setOpen({ kind: 'card', meal, at }), []);
  const openTyped = useCallback((at: MealServingRef) => setOpen({ kind: 'typed', at }), []);
  const changeMeal = useCallback((at: MealServingRef) => setOpen({ kind: 'change', at }), []);
  const close = useCallback(() => setOpen(null), []);
  const scoped = useMemo(() => ({ ...value, openCard, openTyped, changeMeal }), [value, openCard, openTyped, changeMeal]);
  return (
    <MealRecipeContext.Provider value={scoped}>
      {children}
      {open && (
        <Suspense fallback={null}>
          {open.kind === 'card' && <RecipeCard meal={open.meal} at={open.at} onClose={close} />}
          {open.kind === 'typed' && <WallTypedMealSheet at={open.at} onClose={close} />}
          {open.kind === 'change' && <MealPickSheet ctx={scoped} target={{ ...open.at, replace: true }} onClose={close} />}
        </Suspense>
      )}
    </MealRecipeContext.Provider>
  );
}
