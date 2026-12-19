import type { PlannedMeal, SavedMeal } from '@/types/config';
import { plannedTypedMeals, type TypedMeal } from './grocery-utils';
import { parseMealieMealId } from './mealie-map';
import type { WeekMeal } from './meal-week-meals';
import { SLOT_ORDER } from './meal-constants';
import type { ShoppingList } from './shopping-list';

/**
 * What a week planned in Mealie needs shopping for. Mealie does not build
 * its shopping list from the plan: a family adds each recipe by hand. These
 * are the rules for doing a week at once from Home Screens: which recipes
 * the week holds, how many batches of each, and which the list already has.
 */

/** One recipe the week plans. */
export interface WeekShopRecipe {
  /** The recipe, as a saved meal's id (`mealie:<recipe id>`). */
  mealId: string;
  name: string;
  /** The days it is planned on, in order, once each; none for a meal with no day chosen. */
  dates: string[];
  /** Batches the week plans: twice in the week is 2, and a double batch counts double. */
  times: number;
  /** Batches the list is already shopping for; 0 when it is not on the list. */
  onList: number;
}

/** A recipe and how many batches of it to put on the list or take off. */
export interface ShopRecipe {
  mealId: string;
  times: number;
}

/** The most batches of one recipe a single add may ask for. */
const MAX_SHOP_TIMES = 20;

/**
 * The recipes `plan` (one week's entries) and `weekMeals` (that week's meals
 * with no day chosen) call for, in the order they come in the week, and the
 * meals typed in, which Mealie has no recipe for. `list` is the list the
 * family shops from.
 */
export function weekRecipesToShop(
  plan: readonly PlannedMeal[],
  weekMeals: readonly WeekMeal[],
  meals: readonly SavedMeal[],
  list: Pick<ShoppingList, 'recipeBatches'> | null,
): { recipes: WeekShopRecipe[]; typed: TypedMeal[] } {
  const names = new Map(meals.map((m) => [m.id, m.name]));
  const onList = new Map((list?.recipeBatches ?? []).map((r) => [r.mealId, r.times]));
  const found = new Map<string, WeekShopRecipe>();
  const count = (mealId: string | undefined, scale: number | undefined, date: string | null) => {
    if (!mealId || !parseMealieMealId(mealId)) return;
    const name = names.get(mealId);
    if (!name) return;
    let recipe = found.get(mealId);
    if (!recipe) found.set(mealId, recipe = { mealId, name, dates: [], times: 0, onList: onList.get(mealId) ?? 0 });
    recipe.times += scale && scale > 0 ? scale : 1;
    if (date && !recipe.dates.includes(date)) recipe.dates.push(date);
  };
  const inOrder = [...plan].sort(
    (a, b) => a.date.localeCompare(b.date) || SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot),
  );
  for (const entry of inOrder) {
    count(entry.mealId, entry.scale, entry.date);
    for (const course of entry.courses ?? []) count(course.mealId, course.scale, entry.date);
  }
  for (const meal of weekMeals) count(meal.mealId, meal.scale, null);
  for (const recipe of found.values()) recipe.times = Math.min(MAX_SHOP_TIMES, recipe.times);
  return { recipes: [...found.values()], typed: plannedTypedMeals(plan) };
}

/**
 * What the review list starts with: a recipe not on the list is ticked, for
 * every batch the week plans; one already there is left unticked, and ticking
 * it adds one more batch.
 */
export function weekShopStart(recipes: readonly WeekShopRecipe[]): Map<string, { on: boolean; times: number }> {
  return new Map(recipes.map((r) => [r.mealId, r.onList > 0 ? { on: false, times: 1 } : { on: true, times: r.times }]));
}

/** One step up or down on a recipe's batches, kept between one and the most an add takes. */
export function stepShopTimes(times: number, by: 1 | -1): number {
  return Math.min(MAX_SHOP_TIMES, Math.max(1, Math.round(times) + by));
}

/** The dishes of one planned meal that are Mealie recipes, with their batches: what "Add ingredients" puts on the list. */
export function mealShopRecipes(entry: PlannedMeal | undefined): ShopRecipe[] {
  if (!entry) return [];
  const found = new Map<string, number>();
  const count = (mealId: string | undefined, scale: number | undefined) => {
    if (!mealId || !parseMealieMealId(mealId)) return;
    found.set(mealId, (found.get(mealId) ?? 0) + (scale && scale > 0 ? scale : 1));
  };
  count(entry.mealId, entry.scale);
  for (const course of entry.courses ?? []) count(course.mealId, course.scale);
  return [...found].map(([mealId, times]) => ({ mealId, times: Math.min(MAX_SHOP_TIMES, times) }));
}
