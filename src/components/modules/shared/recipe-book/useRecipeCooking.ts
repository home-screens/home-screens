'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { RECIPE_PAGE_TURN_MS } from '@/lib/meal-recipe';
import { holdRotationFor } from '@/lib/interaction-hold';
import { COOKING_START, RECIPE_TAP_HOLD_MS, cookingReducer, shownPageOf } from './recipe-cooking';

interface RecipeCookingOptions {
  /** A new key starts the recipe over: page one, no step marked. */
  resetKey: string;
  /** Someone is cooking from it: the pages hold still, whatever recipe is on it. */
  held?: boolean;
  /** A tick, a step, a course, Back or Next, a page dot: someone is cooking from it. */
  onCook?: () => void;
}

/**
 * Where someone is in the recipe on the wall: the page on view, the step
 * marked, the ingredients ticked, and the pages turning by themselves while
 * nobody has touched it. The rules are `cookingReducer`'s; this adds the
 * clock, the screen hold and the word to whoever drew the recipe.
 */
export function useRecipeCooking(steps: readonly unknown[], pages: readonly number[][], options: RecipeCookingOptions) {
  const { resetKey, held = false, onCook } = options;
  const [state, dispatch] = useReducer(cookingReducer, COOKING_START);
  useEffect(() => {
    dispatch({ type: 'reset' });
  }, [resetKey]);

  const shownPage = shownPageOf(state, pages);
  const turns = pages.length > 1 && state.marker === null && !state.touched && !held;
  const pageCount = pages.length;
  useEffect(() => {
    if (!turns) return;
    const id = setInterval(() => dispatch({ type: 'turn', pageCount }), RECIPE_PAGE_TURN_MS);
    return () => clearInterval(id);
  }, [turns, pageCount, state.page]);

  const onCookRef = useRef(onCook);
  onCookRef.current = onCook;
  /** Keeps the screen here and tells the card someone is cooking. */
  const cook = useCallback(() => {
    holdRotationFor(RECIPE_TAP_HOLD_MS);
    dispatch({ type: 'touch' });
    onCookRef.current?.();
  }, []);
  const stepCount = steps.length;
  const nextStep = useCallback(() => { cook(); dispatch({ type: 'next', pages, stepCount }); }, [cook, pages, stepCount]);
  const backStep = useCallback(() => { cook(); dispatch({ type: 'back', pages }); }, [cook, pages]);
  const jumpTo = useCallback((step: number) => { cook(); dispatch({ type: 'jump', step }); }, [cook]);
  const goToPage = useCallback((page: number) => { cook(); dispatch({ type: 'page', page, pages }); }, [cook, pages]);
  const tick = useCallback((key: string) => { cook(); dispatch({ type: 'tick', key }); }, [cook]);
  const touch = useCallback(() => dispatch({ type: 'touch' }), []);

  return {
    shownPage,
    marker: state.marker,
    /** A step is marked and its own page is on view (nobody is peeking at another). */
    onMarkedStep: state.marker !== null && state.peek === null,
    /** The pages are turning by themselves. */
    turns,
    ticked: state.ticked,
    cook,
    touch,
    nextStep,
    backStep,
    jumpTo,
    goToPage,
    tick,
  };
}
