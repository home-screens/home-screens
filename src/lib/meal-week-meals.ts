import type { MealCourseKind, MealSlotType, SavedMeal } from '@/types/config';
import { SLOT_ORDER } from './meal-constants';

/**
 * Meals planned for a week with no day chosen.
 *
 * Mealie (3.30 on) lets a family say "chili, some time this week" without
 * picking the day. Such a meal belongs to no day's breakfast, lunch or
 * dinner, so it is never part of the plan (`PlannedMeal`): the views list it
 * on a line of its own, "Any day this week", and Home Screens never moves,
 * changes or removes one. Choosing its day happens in Mealie.
 *
 * The plan Home Screens keeps itself has none.
 */
export interface WeekMeal {
  /** The first of its seven days, `YYYY-MM-DD`. */
  start: string;
  /** The last of them. */
  end: string;
  /** Which meal it is for; a side, dessert or drink goes with dinner. */
  slot: MealSlotType;
  /** `main` for a breakfast, lunch, snack or dinner; otherwise what kind of course it is. */
  kind: MealCourseKind;
  /** The recipe, as a saved meal's id. */
  mealId?: string;
  /** Typed text in place of a recipe. */
  customText?: string;
  /** Batches, when not one. */
  scale?: number;
  /** Which Mealie entry it is; unique, so it is the list key. */
  sourceId: string;
}

/** One week meal ready to draw. */
export interface ResolvedWeekMeal {
  key: string;
  /** What to print. */
  name: string;
  /** The recipe behind it; null for typed text. */
  meal: SavedMeal | null;
  slot: MealSlotType;
  kind: MealCourseKind;
}

const KIND_ORDER: readonly MealCourseKind[] = ['main', 'side', 'dessert', 'drink'];

/**
 * The week meals to list for the days `start` to `end` (inclusive), ready to
 * draw: every one whose seven days touch that range, since Mealie's week can
 * begin on another day than the household's. A view of one day (Today, Next
 * meal) passes that day as both ends. Meals the household has
 * switched off are left out, as they are on a day. In the day's order
 * (breakfast first), main dishes before their sides.
 */
export function weekMealsFor(
  weekMeals: readonly WeekMeal[] | undefined,
  range: { start: string; end: string },
  savedMeals: readonly SavedMeal[] | undefined,
  enabledSlots: readonly MealSlotType[],
): ResolvedWeekMeal[] {
  if (!weekMeals || weekMeals.length === 0) return [];
  const out: ResolvedWeekMeal[] = [];
  for (const wm of weekMeals) {
    if (wm.start > range.end || wm.end < range.start) continue;
    if (!enabledSlots.includes(wm.slot)) continue;
    const meal = wm.mealId ? savedMeals?.find((m) => m.id === wm.mealId) ?? null : null;
    const name = (meal?.name ?? wm.customText ?? '').trim();
    if (!name) continue;
    out.push({ key: wm.sourceId, name, meal, slot: wm.slot, kind: wm.kind });
  }
  const rank = (m: ResolvedWeekMeal) => SLOT_ORDER.indexOf(m.slot) * 10 + KIND_ORDER.indexOf(m.kind);
  // A stable sort: within a meal and kind they stay in the order Mealie made them.
  return out.sort((a, b) => rank(a) - rank(b));
}
