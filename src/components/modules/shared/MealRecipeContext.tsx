'use client';

import { createContext, useContext, type CSSProperties } from 'react';
import type { MealSettings, MealSlotType, PlannedMeal, SavedMeal, TimeFormat } from '@/types/config';
import type { ResolvedCourse } from '@/lib/meal-courses';
import { currentMealSlot, DEFAULT_ACCENT_COLOR, minutesOfDay, resolveMealWithEntry, resolvePlannedMealTime, toISODate } from '@/lib/meal-constants';
import { buildThemeCSSVars, getThemeTokens, resolveFullscreenAccent, resolveFullscreenOnAccent, type FullscreenThemeTokens } from '@/lib/fullscreen-themes';
import { UI_SANS_STACK } from '@/lib/font-registry';
import type { TypedMealMemory } from '@/lib/typed-meals';
import type { RecipeServing } from './RecipeSheet';

/**
 * What a recipe card opened from any meal view needs beyond the meal itself:
 * the plan it was tapped in (for the badge and the courses), the household's
 * time format, and the full-screen theme the card is drawn in. Provided by
 * both Meal Planner modules around their views, so the nine views never pass
 * it down by hand.
 */
export interface MealRecipeContextValue {
  /** The display's full-screen theme (Settings > Screen), or the module's own. */
  theme: string | undefined;
  /** The module's Show family ratings switch; off hides the stars and the rating buttons, never the votes. */
  showFamilyRatings?: boolean;
  plan: PlannedMeal[];
  savedMeals: SavedMeal[];
  settings: MealSettings;
  timeFormat: TimeFormat;
  now: Date;
  /**
   * The wall may put recipes on the menu from this module: its "Plan meals on
   * the wall" switch, on a real display with taps on (`mealCardPlans`).
   */
  wallPlan?: boolean;
  /** The plan lives in Mealie, which decides which recipes can go on it (`wallCanPlanMeal`). */
  planInMealie?: boolean;
  /**
   * Open a meal's recipe card at the module, where it outlives the row that
   * was tapped (`MealRecipeScope`). Absent outside a scope; the row then
   * holds its own card.
   */
  openCard?: (meal: SavedMeal, at?: MealServingRef) => void;
  /** Meals typed instead of a recipe, remembered for the picker (`typed-meals.ts`). */
  typedMeals?: TypedMealMemory;
  /** Open the sheet for a typed meal, which has no recipe card: have something else, or take it off. Like `openCard`, only inside a scope. */
  openTyped?: (at: MealServingRef) => void;
  /** Open the recipe picker to replace a planned meal, in place of whatever was open for it. */
  changeMeal?: (at: MealServingRef) => void;
}

/**
 * The wall's typing and choosing pieces (the keyboard, the choice chips, the
 * notice line) read `--wt-*` colours (see `wallTypingVars`); a surface drawn
 * in the meal theme hands them its own.
 */
export const FMP_WALL_VARS = Object.fromEntries(
  ['bg', 'surface', 'text', 'text-2', 'text-3', 'border', 'border-sub', 'accent', 'on-accent'].map((name) => [`--wt-${name}`, `var(--fmp-${name})`]),
) as CSSProperties;

export const MealRecipeContext = createContext<MealRecipeContextValue | null>(null);

export function useMealRecipeContext(): MealRecipeContextValue | null {
  return useContext(MealRecipeContext);
}

/**
 * The display's full-screen theme as a surface drawn over the wall (the
 * recipe card, the recipe book sheet) wears it: the theme's tokens as
 * `--fmp-*` variables with the default meal accent, and the panel's own
 * face (its font, colours and colour scheme) ready to spread on the panel
 * beside its position and shape. The panel also takes `className="fmp-root"`.
 */
export function useMealOverlayTheme(): { theme: FullscreenThemeTokens; panelStyle: CSSProperties } {
  const theme = getThemeTokens(useMealRecipeContext()?.theme);
  const panelStyle = {
    ...buildThemeCSSVars('fmp', theme),
    '--fmp-accent': resolveFullscreenAccent('', theme, DEFAULT_ACCENT_COLOR),
    '--fmp-on-accent': resolveFullscreenOnAccent('', theme, DEFAULT_ACCENT_COLOR),
    display: 'flex', flexDirection: 'column', overflow: 'hidden', fontFamily: UI_SANS_STACK, lineHeight: 1.5,
    backgroundColor: 'var(--fmp-bg)', backgroundImage: 'var(--fmp-bg-image)', color: 'var(--fmp-text)',
    colorScheme: theme.isDark ? 'dark' : 'light',
  } as CSSProperties;
  return { theme, panelStyle };
}

/** The day and meal a tapped dish was planned for. */
export interface MealServingRef {
  date: string;
  slot: MealSlotType;
}

/**
 * The badge, the other dishes and the batch for `meal` as planned at `at`.
 * For the dish the meal leads with, its courses; for one of its courses (a
 * dessert opened from the card), the main dish and the other courses, so the
 * card can go back. "Now" only while that meal is being served.
 */
export function recipeServingAt(
  ctx: MealRecipeContextValue | null,
  at: MealServingRef | undefined,
  meal: SavedMeal,
): { serving: RecipeServing | null; courses: ResolvedCourse[]; scale: number } {
  if (!ctx || !at) return { serving: null, courses: [], scale: 1 };
  const resolved = resolveMealWithEntry(at.date, at.slot, ctx.plan, ctx.savedMeals);
  const defaults = ctx.settings.defaultSlotTimes;
  const today = toISODate(ctx.now);
  const now = at.date === today
    && currentMealSlot(today, minutesOfDay(ctx.now), ctx.settings.enabledSlots, ctx.plan, ctx.savedMeals, defaults) === at.slot;
  const time = resolvePlannedMealTime(resolved.planned, at.slot, defaults);
  const serving = { slot: at.slot, ...(time ? { time } : {}), now };
  if (resolved.meal?.id === meal.id) return { serving, courses: resolved.courses, scale: resolved.scale };
  const course = resolved.courses.find((c) => c.meal?.id === meal.id);
  if (!course) return { serving, courses: [], scale: 1 };
  // The dish the meal leads with goes back in as what it is (a side, when the
  // meal has no main) and with its own batch.
  const lead: ResolvedCourse[] = resolved.name
    ? [{ kind: resolved.kind, meal: resolved.meal, name: resolved.name, ...(resolved.scale !== 1 ? { scale: resolved.scale } : {}) }]
    : [];
  return { serving, courses: [...lead, ...resolved.courses.filter((c) => c !== course)], scale: course.scale ?? 1 };
}
