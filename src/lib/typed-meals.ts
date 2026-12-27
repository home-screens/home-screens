import type { PlannedMeal } from '@/types/config';
import { typedMealKey } from './grocery-utils';
import { mainDishMark } from './meal-plan-wall';
import { oneLineText, textLength } from './text-length';

/**
 * The meals a family plans without a recipe: Leftovers, Eating out, Pizza
 * night. The hub remembers each one as it is typed for a main dish, on the
 * wall, the phone or the editor and wherever the plan lives, so the next time
 * it is one tap. One household list, the last one used first, two spellings
 * that differ only in capitals counting as one. Pure, so all three pickers
 * and the hub read the same rules.
 */

/** What the hub keeps (`typedMeals` in `meals.json`). */
export interface TypedMealMemory {
  /** The family's own typed meals, the last one used first. */
  recent: string[];
  /** Meals taken off the list on the phone, so a ready-made one stays gone. Planning one again brings it back. */
  forgotten?: string[];
}

/** How many the hub keeps; the one unused the longest goes first. */
export const MAX_TYPED_MEALS = 20;

/** The most one typed meal may say at a wall, and the longest the hub remembers. Longer words typed on a phone are a note for one day. */
export const TYPED_MEAL_MAX_LENGTH = 60;

/** Ready-made meals fill the row up to this many, until the family has that many of its own. */
const STARTER_ROW = 3;

/** The ready-made meals, as translation keys (modules namespace), in the order they are offered. */
export const TYPED_MEAL_STARTER_KEYS = [
  'meal-planner.typed.starters.leftovers',
  'meal-planner.typed.starters.eatingOut',
  'meal-planner.typed.starters.takeout',
] as const;

const EMPTY: TypedMealMemory = { recent: [] };

function wordList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const text = typeof item === 'string' ? oneLineText(item) : '';
    if (!text || textLength(text) > TYPED_MEAL_MAX_LENGTH || seen.has(typedMealKey(text))) continue;
    seen.add(typedMealKey(text));
    out.push(text);
    if (out.length === MAX_TYPED_MEALS) break;
  }
  return out;
}

/** The list as it may be stored or sent: undefined when nothing was ever typed or taken off. */
export function normalizeTypedMeals(raw: unknown): TypedMealMemory | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const { recent, forgotten } = raw as Record<string, unknown>;
  const own = wordList(recent);
  const gone = wordList(forgotten);
  if (own.length === 0 && gone.length === 0) return undefined;
  return gone.length > 0 ? { recent: own, forgotten: gone } : { recent: own };
}

function without(list: readonly string[], text: string): string[] {
  const key = typedMealKey(text);
  return list.filter((word) => typedMealKey(word) !== key);
}

/** Whether the family's own list holds these words. */
export function remembersTypedMeal(memory: TypedMealMemory | undefined, text: string): boolean {
  const key = typedMealKey(text);
  return !!memory?.recent.some((word) => typedMealKey(word) === key);
}

/** Put a meal on the list, in front unless `at` says where (an Undo puts it back where it was). */
export function rememberTypedMeal(memory: TypedMealMemory | undefined, text: string, at = 0): TypedMealMemory | undefined {
  const words = oneLineText(text);
  if (!words || textLength(words) > TYPED_MEAL_MAX_LENGTH) return memory;
  const { recent, forgotten = [] } = memory ?? EMPTY;
  const rest = without(recent, words);
  return normalizeTypedMeals({ recent: [...rest.slice(0, at), words, ...rest.slice(at)], forgotten: without(forgotten, words) });
}

/** Take a meal off the list, and keep a ready-made one with the same words from coming back in its place. */
export function forgetTypedMeal(memory: TypedMealMemory | undefined, text: string): TypedMealMemory | undefined {
  const words = oneLineText(text);
  if (!words) return memory;
  const { recent, forgotten = [] } = memory ?? EMPTY;
  return normalizeTypedMeals({ recent: without(recent, words), forgotten: [words, ...without(forgotten, words)] });
}

/** Take a meal off the list as if it had never been typed: the Undo of the change that put it there. */
export function unlearnTypedMeal(memory: TypedMealMemory | undefined, text: string): TypedMealMemory | undefined {
  return memory && normalizeTypedMeals({ ...memory, recent: without(memory.recent, text) });
}

/**
 * The meals a picker offers: the family's own, then the ready-made ones
 * (`starters`, in the household's words) while there are fewer than three.
 */
export function typedMealChoices(memory: TypedMealMemory | undefined, starters: readonly string[]): string[] {
  const { recent, forgotten = [] } = memory ?? EMPTY;
  const taken = new Set([...recent, ...forgotten].map(typedMealKey));
  const room = Math.max(0, STARTER_ROW - recent.length);
  return [...recent, ...starters.filter((s) => !taken.has(typedMealKey(s))).slice(0, room)];
}

/**
 * The words one edit typed as a meal's main dish, or null. Only an edit that
 * changes a single main dish is somebody typing: a week copied or cleared
 * plans typed meals too, and must not bring back one that was taken off the
 * list.
 */
export function newlyTypedMeal(before: readonly PlannedMeal[], after: readonly PlannedMeal[]): string | null {
  if (before === after) return null;
  const marks = (plan: readonly PlannedMeal[]) => new Map(plan.map((p) => [`${p.date}|${p.slot}`, mainDishMark(p)]));
  const was = marks(before);
  const now = marks(after);
  const changed = [...new Set([...was.keys(), ...now.keys()])].filter((cell) => (was.get(cell) ?? '') !== (now.get(cell) ?? ''));
  if (changed.length !== 1) return null;
  const mark = now.get(changed[0]) ?? '';
  return mark.startsWith('t:') ? mark.slice(2) : null;
}
