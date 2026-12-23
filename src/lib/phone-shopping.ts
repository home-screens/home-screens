/**
 * The household's shopping list as the phone app reads and ticks it: what the
 * wall's grocery view shows. That is the Mealie list the family shops from,
 * or this week's ingredients with the list for the other things to buy after
 * them. To the app it is one list, so an item's id says where it came from
 * and the app never has to know there were two.
 */
import { weekGroceryList } from './grocery-utils';
import { groceryChecksForWeek, groceryItemKey, pruneGroceryChecked, setGroceryCheck } from './grocery-checks';
import { groceryExtrasItems } from './grocery-wall';
import { householdTimezone, householdToday } from './household-day';
import { isValidISODate } from './api-utils';
import { filterPlanToWeek, fromISODate, getWeekRange } from './meal-constants';
import { readMealData, updateMealData, type MealData } from './meal-data';
import { MealieError } from './mealie';
import { addMealieShoppingItem, isMealieShoppingId, MealieShoppingGoneError, readMealieShopping, setMealieShoppingItemChecked } from './mealie-shopping';
import { RefusalError, requiredText } from './refusal';
import { shoppingAddPlan, shoppingItems, type ShoppingList } from './shopping-list';
import { oneLineText } from './text-length';
import { addItemIfNew, TodoError, updateItem } from './todo-actions';
import { readTodoData, updateTodoData } from './todo-data';
import { groceryAddListId } from './todo-wall';

/** The one list there is, to the app. */
const LIST_ID = 'groceries';
const MAX_SHOWN = 6;
const MAX_TEXT = 200;

interface PhoneShoppingItem {
  id: string;
  text: string;
}

export interface PhoneShopping {
  listId: string;
  items: PhoneShoppingItem[];
  /** How many are left over after `items`. */
  more: number;
}

const itemGone = () => new RefusalError(404, 'phone.itemGone', 'That is not on the shopping list any more.');
const listGone = () => new RefusalError(404, 'phone.listGone', 'That shopping list is not here any more.');

// ── Item ids ──

type ItemPlace =
  /** An ingredient of this week's meals, by the name the ticks are kept under. */
  | { from: 'meals'; week: string; key: string }
  | { from: 'todo'; id: string }
  | { from: 'mealie'; id: string };

/** Base64url, because an ingredient's name goes in a web address and may hold anything. */
function itemId(place: ItemPlace): string {
  const parts = place.from === 'meals' ? [place.from, place.week, place.key] : [place.from, place.id];
  return Buffer.from(JSON.stringify(parts)).toString('base64url');
}

function placeOf(id: string): ItemPlace {
  let parts: unknown;
  try {
    parts = JSON.parse(Buffer.from(id, 'base64url').toString('utf8'));
  } catch {
    throw itemGone();
  }
  if (!Array.isArray(parts) || !parts.every((part) => typeof part === 'string')) throw itemGone();
  const [from, first, second] = parts as string[];
  if (from === 'meals' && parts.length === 3 && isValidISODate(first)) return { from, week: first, key: second };
  if (from === 'todo' && parts.length === 2) return { from, id: first };
  if (from === 'mealie' && parts.length === 2 && isMealieShoppingId(first)) return { from, id: first };
  throw itemGone();
}

// ── Reading ──

/** The household's own list for its current week. Null when there is none to speak of. */
async function localShopping(data: MealData): Promise<PhoneShopping | null> {
  const [today, timezone] = await Promise.all([householdToday(), householdTimezone()]);
  const { start, end } = getWeekRange(fromISODate(today), data.settings.weekStartDay);
  const { list, counts } = weekGroceryList(filterPlanToWeek(data.plan, start, end), data.savedMeals, groceryChecksForWeek(data.groceryChecked, start));
  const extrasId = groceryAddListId(data.settings);
  const extras = extrasId ? (await readTodoData()).lists.find((candidate) => candidate.id === extrasId) : undefined;
  if (counts.total === 0 && !extras) return null;
  return shown([
    ...[...list.values()].flatMap((aisle) => aisle.items).filter((item) => !item.checked).map((item) => ({
      id: itemId({ from: 'meals', week: start, key: groceryItemKey(item.name) }),
      text: item.amount ? `${item.name} (${item.amount})` : item.name,
    })),
    ...(extras ? groceryExtrasItems(extras, start, timezone) : []).filter((item) => !item.completed).map((item) => (
      { id: itemId({ from: 'todo', id: item.id }), text: item.text }
    )),
  ]);
}

const shown = (left: PhoneShoppingItem[]): PhoneShopping => (
  { listId: LIST_ID, items: left.slice(0, MAX_SHOWN), more: Math.max(0, left.length - MAX_SHOWN) }
);

async function mealieList(data: MealData, { fresh = false } = {}): Promise<ShoppingList | null> {
  const read = await readMealieShopping(data.mealieShoppingList, { fresh });
  if (read.status === 'failed') throw mealieQuiet();
  return read.list;
}

/** What is still to get, or null when the household has no list. Throws when Mealie keeps it and cannot be read. */
export async function readPhoneShopping(): Promise<PhoneShopping | null> {
  const data = await readMealData();
  if (data.settings.planSource !== 'mealie') return localShopping(data);
  const list = await mealieList(data);
  return list && shown(shoppingItems(list).filter((item) => !item.checked).map((item) => ({ id: itemId({ from: 'mealie', id: item.id }), text: item.text })));
}

// ── Writing ──

const mealieQuiet = () => new RefusalError(503, 'phone.shoppingUnreachable', 'The shopping list cannot be reached right now. Try again in a moment.');

/** Mealie's own troubles as the app's: gone, or not answering. */
async function askMealie<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof MealieShoppingGoneError) throw error.what === 'list' ? listGone() : itemGone();
    if (error instanceof MealieError) throw mealieQuiet();
    throw error;
  }
}

/** Refuses any list but the household's; one that is not named is that one. */
export function requirePhoneList(listId: unknown): void {
  if (listId !== undefined && listId !== null && listId !== LIST_ID) throw listGone();
}

/**
 * Puts words on the list. Ones already on it are not written twice, and ones
 * ticked off come back, as on every surface; the answer is the line they are.
 */
export async function addPhoneShopping(raw: unknown): Promise<PhoneShoppingItem> {
  const text = requiredText(
    typeof raw === 'string' ? oneLineText(raw) : raw,
    MAX_TEXT,
    () => new RefusalError(400, 'phone.textMissing', 'Type something first.'),
    () => new RefusalError(400, 'phone.textTooLong', `That can be at most ${MAX_TEXT} characters.`, { params: { max: MAX_TEXT } }),
  );
  const data = await readMealData();
  if (data.settings.planSource === 'mealie') {
    const list = await mealieList(data);
    if (!list) throw noList();
    const { item } = await askMealie(() => addMealieShoppingItem(list.id, text));
    if (item) return { id: itemId({ from: 'mealie', id: item }), text };
    // Mealie folded the words into a line it counts as the same one.
    const now = await mealieList(data, { fresh: true });
    const plan = now && shoppingAddPlan(now, text);
    return { id: itemId({ from: 'mealie', id: plan && plan.kind !== 'new' ? plan.item.id : '' }), text };
  }
  const listId = groceryAddListId(data.settings);
  if (!listId) throw noList();
  let added: PhoneShoppingItem | undefined;
  await updateTodoData((lists) => {
    const { data: next, item } = addItemIfNew(lists, listId, { text });
    added = { id: itemId({ from: 'todo', id: item.id }), text: item.text };
    return next;
  }).catch((error: unknown) => {
    throw error instanceof TodoError && error.code === 'lists.listGone' ? noList() : error;
  });
  return added!;
}

const noList = () => new RefusalError(409, 'phone.noShoppingList', 'There is no shopping list to add to yet. Pick one in the meal settings of your Home Screens, then try again.');

/** Ticks one item off, or puts it back. Already that way is fine. */
export async function tickPhoneShopping(id: string, done: boolean): Promise<void> {
  const place = placeOf(id);
  const data = await readMealData();
  if (place.from === 'mealie') {
    if (data.settings.planSource !== 'mealie') throw itemGone();
    const list = await mealieList(data);
    if (!list) throw itemGone();
    await askMealie(() => setMealieShoppingItemChecked(place.id, done, { onList: list.id }));
    return;
  }
  if (place.from === 'todo') {
    const listId = groceryAddListId(data.settings);
    if (!listId) throw itemGone();
    await updateTodoData((lists) => updateItem(lists, listId, place.id, { completed: done })).catch((error: unknown) => {
      throw error instanceof TodoError && error.status === 404 ? itemGone() : error;
    });
    return;
  }
  if (data.settings.planSource === 'mealie') throw itemGone();
  await updateMealData((current) => {
    const { start, end } = getWeekRange(fromISODate(place.week), current.settings.weekStartDay);
    const { list } = weekGroceryList(filterPlanToWeek(current.plan, start, end), current.savedMeals, []);
    if (![...list.values()].some((aisle) => aisle.items.some((item) => groceryItemKey(item.name) === place.key))) throw itemGone();
    const kept = pruneGroceryChecked(current.groceryChecked, current.plan, current.settings.weekStartDay);
    const next = setGroceryCheck(kept, start, place.key, done ? 'check' : 'uncheck');
    return next === current.groceryChecked ? current : { ...current, groceryChecked: next };
  });
}
