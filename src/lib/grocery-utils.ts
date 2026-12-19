import type { SavedMeal, PlannedMeal, MealIngredient, MealSlotType } from '@/types/config';
import { guessGroceryCategory } from '@/lib/grocery-categories';
import { planEntryMealIds } from '@/lib/meal-courses';
import { sumGroceryAmounts } from '@/lib/grocery-amounts';
import { SLOT_ORDER } from '@/lib/meal-constants';
import { groceryItemKey } from '@/lib/grocery-checks';
import { oneLineText } from '@/lib/text-length';
import { formatList } from '@/i18n/formatters';

export const GROCERY_CATEGORY_ORDER = ['produce', 'meat', 'dairy', 'bakery', 'pantry', 'frozen', 'beverages', 'other'];

// SVG path data for grocery category icons (Lucide-style)
export const GROCERY_CATEGORY_ICONS: Record<string, string> = {
  produce:   'M17 8C8 10 5.9 16.9 3.9 19.9A2 2 0 005.8 22h12.4a2 2 0 001.9-2.1c-.5-2.5-2-5-4.1-7 M2 12h20',
  meat:      'M13.3 3.7a8 8 0 0111 11l-7.4 7.4a2 2 0 01-2.8 0L3.7 11.7a2 2 0 010-2.8z M8 12l4 4',
  dairy:     'M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z M12 6a3 3 0 013 3',
  bakery:    'M4.6 13.11L10 18.5l5.4-5.39a3.82 3.82 0 000-5.39A3.82 3.82 0 0010 7.72a3.82 3.82 0 00-5.4 0 3.82 3.82 0 000 5.39z',
  pantry:    'M21 8v13H3V8 M1 3h22v5H1z M10 12h4',
  frozen:    'M12 2v20 M2 12h20 M4.93 4.93l14.14 14.14 M19.07 4.93L4.93 19.07',
  beverages: 'M8 2h8l4 10H4L8 2z M12 12v6 M6 22h12',
  other:     'M21 16V8a2 2 0 00-1-1.73l-7-4a2 2 0 00-2 0l-7 4A2 2 0 003 8v8a2 2 0 001 1.73l7 4a2 2 0 002 0l7-4A2 2 0 0021 16z',
};

/**
 * Whether the aisle headings are worth drawing.
 *
 * One heading over the whole list is not a grouping, it is a label on a flat
 * list, which is what a week of uncategorised items used to produce: a single
 * OTHER above everything. Both surfaces that draw the list read this, so they
 * agree.
 */
export function groceryListNeedsHeadings(
  list: Map<string, { items: unknown[] }>,
): boolean {
  return list.size > 1;
}

function hasIngredients(meal: SavedMeal): boolean {
  return (meal.ingredients ?? []).some((ing) => typeof ing.name === 'string' && ing.name.trim() !== '');
}

/**
 * The family's saved meals planned in the week that have no ingredients yet,
 * once each, in the order they come in the week. They add nothing to the
 * grocery list, so the list says which they are: a roast with no ingredients
 * typed in would otherwise leave the chicken off it without a word. A meal
 * typed straight into the plan has no ingredients to add and is not one.
 */
export function plannedMealsWithoutIngredients(
  planArr: readonly PlannedMeal[],
  meals: readonly SavedMeal[],
): SavedMeal[] {
  const mealMap = new Map(meals.map((m) => [m.id, m]));
  const inOrder = [...planArr].sort(
    (a, b) => a.date.localeCompare(b.date) || SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot),
  );
  const found = new Map<string, SavedMeal>();
  for (const entry of inOrder) {
    for (const id of planEntryMealIds(entry)) {
      const meal = mealMap.get(id);
      if (meal && !found.has(id) && !hasIngredients(meal)) found.set(id, meal);
    }
  }
  return [...found.values()];
}

/** A meal typed straight into the week's plan: its words, and the first day and meal it is on. */
export interface TypedMeal {
  text: string;
  date: string;
  slot: MealSlotType;
}

/**
 * The meals typed straight into the week ("Fish sticks"), once each by their
 * words, in the order they come in the week. A typed meal has no saved meal
 * behind it, so it has no ingredients and adds nothing to the grocery list:
 * the list names them and offers to save one as a meal, rather than leaving
 * the fish sticks off without a word.
 */
export function plannedTypedMeals(planArr: readonly PlannedMeal[]): TypedMeal[] {
  const inOrder = [...planArr].sort(
    (a, b) => a.date.localeCompare(b.date) || SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot),
  );
  const found = new Map<string, TypedMeal>();
  for (const entry of inOrder) {
    const words = [entry.mealId ? undefined : entry.customText, ...(entry.courses ?? []).map((c) => (c.mealId ? undefined : c.customText))];
    for (const raw of words) {
      const text = typeof raw === 'string' ? oneLineText(raw) : '';
      if (text && !found.has(typedMealKey(text))) found.set(typedMealKey(text), { text, date: entry.date, slot: entry.slot });
    }
  }
  return [...found.values()];
}

/** Two typed meals are one when their words match, whatever their capitals. */
export function typedMealKey(text: string): string {
  return oneLineText(text).toLowerCase();
}

/**
 * Names for a one-line notice, joined the way the language joins a list:
 * every name up to four, else the first three and `more(rest)` ("Soup,
 * Oatmeal, Popcorn and 2 more").
 */
export function shortNameList(names: readonly string[], locale: string, more: (count: number) => string): string {
  const shown = names.length > 4 ? [...names.slice(0, 3), more(names.length - 3)] : [...names];
  return formatList(shown, locale);
}

/**
 * The aisle an ingredient is listed under on the grocery list, one of
 * `GROCERY_CATEGORY_ORDER`. The per-row category select is a fourth control on
 * a three-tap row, so most ingredients arrive without one and every item ended
 * up under a single OTHER heading: the name's guess stands in when the
 * household did not say, and a category that names an aisle always wins.
 * "Other" names none: the phone used to save it on every row nobody touched,
 * so it is read as "did not say", and the same ingredient from two meals lands
 * in one aisle, once. Seafood shares the meat aisle.
 *
 * The phone's meal form shows this on each row's aisle picker, so the picker
 * says where the list will put the item rather than "Other".
 */
export function groceryAisle(ing: Pick<MealIngredient, 'name' | 'category'>): string {
  return aisleOf(ing).aisle;
}

/**
 * `groceryAisle`, with how it was found: 2 the household named the aisle, 1
 * the name placed it, 0 neither (Other).
 */
function aisleOf(ing: Pick<MealIngredient, 'name' | 'category'>): { aisle: string; sure: 0 | 1 | 2 } {
  const said = ing.category && ing.category !== 'other' ? ing.category : undefined;
  const guessed = said ? null : guessGroceryCategory(typeof ing.name === 'string' ? ing.name : '');
  const cat = said || guessed || 'other';
  return { aisle: cat === 'seafood' ? 'meat' : cat, sure: said ? 2 : guessed ? 1 : 0 };
}

export type GroceryList = Map<string, { items: Array<{ name: string; amount: string; checked: boolean }> }>;

/**
 * Generate a grocery list grouped by category from one week's planned meals.
 *
 * `checkedItems` is that same week's ticks (`groceryChecksForWeek`): a tick
 * belongs to the list it was made on, never to every week's. Items are keyed
 * the way ticks are stored (`groceryItemKey`), so an ingredient saved as
 * "Milk " is the same item as a tick on "milk", and "Crème fraîche" in one
 * meal and "creme fraiche" in another are one item, spelled the way the
 * first meal spells it. One item is one row in one aisle: the first aisle the
 * household named for it, else the first its name places it in.
 */
export function generateGroceryList(
  planArr: readonly PlannedMeal[],
  meals: readonly SavedMeal[],
  checkedItems: readonly string[],
): GroceryList {
  const mealMap = new Map(meals.map((m) => [m.id, m]));
  // item key -> its first spelling, its aisle and every amount
  const found = new Map<string, { spelled: string; aisle: string; sure: number; amounts: string[] }>();

  // A meal's courses are shopped for like its main dish: the side and the
  // dessert need their ingredients too.
  const plannedMeals = planArr.flatMap((entry) => planEntryMealIds(entry).map((id) => mealMap.get(id)));
  for (const meal of plannedMeals) {
    if (!meal?.ingredients) continue;
    for (const ing of meal.ingredients) {
      // A row saved with no name (older meals from the phone) is not an item.
      if (typeof ing.name !== 'string' || !ing.name.trim()) continue;
      const key = groceryItemKey(ing.name);
      const { aisle, sure } = aisleOf(ing);
      const item = found.get(key);
      if (!item) {
        found.set(key, { spelled: oneLineText(ing.name).toLowerCase(), aisle, sure, amounts: [ing.amount ?? ''] });
        continue;
      }
      item.amounts.push(ing.amount ?? '');
      if (sure > item.sure) Object.assign(item, { aisle, sure });
    }
  }

  const result: GroceryList = new Map();
  for (const catKey of GROCERY_CATEGORY_ORDER) {
    const items = [...found.entries()]
      .filter(([, item]) => item.aisle === catKey)
      .map(([key, { spelled, amounts }]) => ({
        name: spelled.charAt(0).toUpperCase() + spelled.slice(1),
        // "Ground beef 5 lb" for a week that plans it three times, not "2 lb, 2 lb, 1 lb".
        amount: sumGroceryAmounts(amounts),
        checked: checkedItems.includes(key),
      }));
    if (items.length === 0) continue;
    items.sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
    result.set(catKey, { items });
  }
  return result;
}

/**
 * One week's grocery list as every surface shows it: the list
 * (`generateGroceryList`), how much of it is ticked, and the planned meals
 * that add nothing to it: saved meals with no ingredients yet, and meals typed
 * straight into the plan. `plan` is that
 * week's entries and `checkedItems` that week's ticks.
 */
export function weekGroceryList(
  plan: readonly PlannedMeal[],
  meals: readonly SavedMeal[],
  checkedItems: readonly string[],
): { list: GroceryList; counts: { total: number; checked: number }; withoutIngredients: SavedMeal[]; typed: TypedMeal[] } {
  const list = generateGroceryList(plan, meals, checkedItems);
  const items = [...list.values()].flatMap((group) => group.items);
  return {
    list,
    counts: { total: items.length, checked: items.filter((item) => item.checked).length },
    withoutIngredients: plannedMealsWithoutIngredients(plan, meals),
    typed: plannedTypedMeals(plan),
  };
}
