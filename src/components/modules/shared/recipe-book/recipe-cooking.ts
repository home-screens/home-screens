import { recipePageOfStep } from '@/lib/meal-recipe';

/**
 * A tap on a step keeps the screen where it is this long. Someone cooking
 * taps Next a few minutes apart, and the usual tap hold (seconds) would
 * rotate the recipe away between two steps.
 */
export const RECIPE_TAP_HOLD_MS = 5 * 60_000;

/** Where someone is in a recipe on the wall. Nothing here is saved. */
export interface CookingState {
  /** The page on view while no step is marked: turned by the clock, Back or a page dot. */
  page: number;
  /** The step being cooked, once Next or a tap on a step has marked one. */
  marker: number | null;
  /**
   * A page looked at by hand while a step is marked (the ingredients, a dot):
   * shown over the marker's page until the next step button.
   */
  peek: number | null;
  /** Any touch on the recipe: its pages stop turning by themselves. */
  touched: boolean;
  /** The ingredient lines ticked off, by line key. */
  ticked: ReadonlySet<string>;
}

/** The steps on each page, by step number, as measured from the wall. */
type Pages = readonly number[][];

export type CookingAction =
  /** A new recipe, or the same one opened again: page one, no step marked, nothing ticked. */
  | { type: 'reset' }
  /** A finger anywhere on the recipe. */
  | { type: 'touch' }
  /** The clock turning to the next page, round to the first after the last. */
  | { type: 'turn'; pageCount: number }
  | { type: 'next'; pages: Pages; stepCount: number }
  | { type: 'back'; pages: Pages }
  /** A tap on a step. */
  | { type: 'jump'; step: number }
  /** A tap on a page dot, or on the line back to the ingredients. */
  | { type: 'page'; page: number; pages: Pages }
  | { type: 'tick'; key: string };

export const COOKING_START: CookingState = { page: 0, marker: null, peek: null, touched: false, ticked: new Set() };

/** The page the marked step is on, or null with no step marked. */
export function markerPageOf(state: CookingState, pages: Pages): number | null {
  return state.marker !== null ? recipePageOfStep(pages, state.marker) : null;
}

/**
 * The page on view: the one peeked at, else the marked step's, else the one
 * turned to. Held inside the pages there are, since a new measurement can
 * leave fewer of them.
 */
export function shownPageOf(state: CookingState, pages: Pages): number {
  return Math.min(state.peek ?? markerPageOf(state, pages) ?? state.page, pages.length - 1);
}

export function cookingReducer(state: CookingState, action: CookingAction): CookingState {
  switch (action.type) {
    case 'reset':
      return COOKING_START;
    case 'touch':
      return state.touched ? state : { ...state, touched: true };
    case 'turn':
      return { ...state, page: (state.page + 1) % action.pageCount };
    case 'next': {
      const cooking = { ...state, touched: true, peek: null };
      if (action.stepCount === 0) return cooking;
      if (state.marker !== null) return { ...cooking, marker: Math.min(state.marker + 1, action.stepCount - 1) };
      // The first Next marks the first step of the page being read, not step
      // one: someone who read ahead starts where they are. A page with no
      // steps (the ingredients filled it) starts at the first step there is.
      const { pages } = action;
      const first = pages[shownPageOf(state, pages)]?.[0] ?? pages.find((p) => p.length > 0)?.[0] ?? 0;
      return { ...cooking, marker: first };
    }
    case 'back': {
      const cooking = { ...state, touched: true, peek: null };
      // With no step marked, Back turns the page back instead.
      if (state.marker === null) return { ...cooking, page: Math.max(0, shownPageOf(state, action.pages) - 1) };
      return { ...cooking, marker: Math.max(0, state.marker - 1) };
    }
    case 'jump':
      return { ...state, touched: true, peek: null, marker: action.step };
    case 'page': {
      const markerPage = markerPageOf(state, action.pages);
      if (markerPage === null) return { ...state, touched: true, peek: null, page: action.page };
      // While cooking, a page is only looked at: the marked step keeps its
      // place, and going to its own page ends the look.
      return { ...state, touched: true, peek: action.page === markerPage ? null : action.page };
    }
    case 'tick': {
      const ticked = new Set(state.ticked);
      if (ticked.has(action.key)) ticked.delete(action.key);
      else ticked.add(action.key);
      return { ...state, touched: true, ticked };
    }
  }
}
