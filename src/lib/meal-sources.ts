import type { MealSettings, MealSlotType, PlannedMeal, SavedMeal, WeekStartDay } from '@/types/config';
import type { MealieFailure } from './mealie';
import type { WeekMeal } from './meal-week-meals';
import { fromISODate, getWeekRange, toISODate } from './meal-constants';
import { isLoopbackHost } from './loopback-host';

/**
 * Where the plan a surface draws comes from, decided once for everyone.
 *
 * The plan lives either in `meals.json` or, once the family switches it, in
 * Mealie. `GET /api/meals/data` answers with both: the stored data as always,
 * plus a `mealie` block holding Mealie's plan for the weeks around today. The
 * wall modules, the full-screen calendar, the phone and the editor each turn
 * that answer into the plan they draw through `mergeMealSources`, so no
 * surface can show the local plan while another shows Mealie's.
 */

/** Mealie's plan as `GET /api/meals/data` hands it over. */
export interface MealieWireBlock {
  /** `ok`: fresh from Mealie. `stale`: Mealie is not answering, this is the last good copy. `failed`: no copy at all. */
  status: 'ok' | 'stale' | 'failed';
  failure?: MealieFailure;
  plan: PlannedMeal[];
  /** The Mealie recipes the plan and the week meals use, as saved meals. */
  meals: SavedMeal[];
  /** The meals planned for a week with no day chosen (`meal-week-meals.ts`); absent for none. */
  weekMeals?: WeekMeal[];
  /** The days this block covers, inclusive. */
  range: { start: string; end: string };
  /** When Mealie gave this answer (ms since epoch); null when it never has. */
  fetchedAt: number | null;
  /** Mealie's address, for Open Mealie links. */
  baseUrl?: string;
}

/** One empty list for every answer without week meals, so a memo keyed on it holds. */
const NO_WEEK_MEALS: WeekMeal[] = [];

export interface MealSourceSnapshot {
  plan?: PlannedMeal[];
  savedMeals?: SavedMeal[];
  mealie?: MealieWireBlock | null;
}

export interface MergedMeals {
  plan: PlannedMeal[];
  savedMeals: SavedMeal[];
  source: 'local' | 'mealie';
  /** Present in Mealie mode, for status lines and Open Mealie links. */
  mealie: MealieWireBlock | null;
  /** Meals planned for a week with no day chosen; only Mealie's plan has any. */
  weekMeals: WeekMeal[];
}

/**
 * The plan and meals to draw.
 *
 * In Mealie mode Mealie's plan replaces the local one outright, even when
 * the block is missing or Mealie never answered: showing the old local plan
 * there would put meals on the wall that the family moved to Mealie and may
 * have changed since. The local plan is untouched in `meals.json` and is
 * what every surface shows again once the family switches back.
 */
export function mergeMealSources(data: MealSourceSnapshot, settings: Pick<MealSettings, 'planSource'>): MergedMeals {
  if (settings.planSource === 'mealie') {
    const mealie = data.mealie ?? null;
    return { plan: mealie?.plan ?? [], savedMeals: mealie?.meals ?? [], source: 'mealie', mealie, weekMeals: mealie?.weekMeals ?? NO_WEEK_MEALS };
  }
  return { plan: data.plan ?? [], savedMeals: data.savedMeals ?? [], source: 'local', mealie: null, weekMeals: NO_WEEK_MEALS };
}

/** Whether a surface may change the plan right now: Mealie's only while Mealie is answering. */
export function canEditMergedPlan(merged: Pick<MergedMeals, 'source' | 'mealie'>): boolean {
  return merged.source === 'local' || merged.mealie?.status === 'ok';
}

/** Weeks before the current one the hub reads from Mealie for every surface. */
export const MEALIE_WINDOW_WEEKS_BEFORE = 1;
/** Weeks after the current one. */
export const MEALIE_WINDOW_WEEKS_AFTER = 3;

/**
 * The days the hub reads from Mealie for every surface: the week before this
 * one, this one, and the three after it, aligned to the household's week. That
 * covers every wall view and the phone's usual paging; the phone asks for
 * other weeks on their own.
 */
export function mealieReadWindow(todayISO: string, weekStartDay: WeekStartDay): { start: string; end: string } {
  const { start } = getWeekRange(fromISODate(todayISO), weekStartDay);
  const from = fromISODate(start);
  from.setDate(from.getDate() - 7 * MEALIE_WINDOW_WEEKS_BEFORE);
  const to = fromISODate(start);
  to.setDate(to.getDate() + 7 * (MEALIE_WINDOW_WEEKS_AFTER + 1) - 1);
  return { start: toISODate(from), end: toISODate(to) };
}

/** One meal as a surface wants it after an edit, as `PUT /api/mealie/plan` takes it. */
export interface MealieCellChange {
  date: string;
  slot: MealSlotType;
  /** The `sourceId`s the meal held in the copy the edit was made on. */
  before: string[];
  /** The meal as it should read now; null clears it. */
  after: PlannedMeal | null;
}

/** Every Mealie entry a meal is made of: its main dish, then its courses. */
function planEntrySourceIds(entry: PlannedMeal | undefined): string[] {
  if (!entry) return [];
  const ids = entry.sourceId ? [entry.sourceId] : [];
  for (const c of entry.courses ?? []) if (c.sourceId) ids.push(c.sourceId);
  return ids;
}

function sameEntry(a: PlannedMeal, b: PlannedMeal): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The meals an edit changed, for writing to Mealie. A surface edits Mealie's
 * plan with the same plan actions it uses on its own (`meal-plan-actions.ts`,
 * `meal-courses.ts`); this compares the plan before and after and keeps only
 * the meals that differ, each with the entries it held before.
 */
export function planCellChanges(before: PlannedMeal[], after: PlannedMeal[]): MealieCellChange[] {
  const key = (p: PlannedMeal) => `${p.date}|${p.slot}`;
  const was = new Map(before.map((p) => [key(p), p]));
  const now = new Map(after.map((p) => [key(p), p]));
  const changes: MealieCellChange[] = [];
  for (const k of new Set([...was.keys(), ...now.keys()])) {
    const a = was.get(k);
    const b = now.get(k);
    if (a === b || (a && b && sameEntry(a, b))) continue;
    const [date, slot] = k.split('|') as [string, MealSlotType];
    changes.push({ date, slot, before: planEntrySourceIds(a), after: b ?? null });
  }
  return changes.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.slot < y.slot ? -1 : 1));
}

/** Mealie's own meal planner page, for Open Mealie. */
export function mealiePlannerUrl(baseUrl: string): string {
  return `${baseUrl}/household/mealplan/planner/view`;
}

/** Mealie's shopping lists page. */
export function mealieShoppingListsUrl(baseUrl: string): string {
  return `${baseUrl}/shopping-lists`;
}

/** One shopping list's page in Mealie. */
export function mealieShoppingListUrl(baseUrl: string, listId: string): string {
  return `${mealieShoppingListsUrl(baseUrl)}/${encodeURIComponent(listId)}`;
}

/**
 * The address as a base to put `/api/...` after: trailing slashes go, and so
 * does a pasted `/api` or `/docs`, which is what people copy from Mealie's own
 * help pages. Null when it is not an http(s) address at all.
 */
export function normalizeMealieUrl(raw: string): string | null {
  const trimmed = raw.trim();
  // Another scheme (ftp://) is refused, not read as a host called "ftp".
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const path = parsed.pathname.replace(/\/+$/, '').replace(/\/(api|docs)$/i, '');
  return `${parsed.protocol}//${parsed.host}${path}`;
}

/**
 * A link to Mealie that the device following it can open.
 *
 * Mealie running on the same Pi as the hub is saved as
 * `http://localhost:9925`: right for the hub, which is where every call to
 * Mealie goes from, but on a phone that address names the phone. A link to
 * such an address takes `hubHostname`, the host the hub was reached on,
 * keeping the scheme, the port and the rest of the link as saved. Any other
 * address is left exactly as saved, and so is everything while the hub's own
 * host is unknown or itself loopback.
 */
export function mealieLinkFor(url: string, hubHostname: string | null | undefined): string {
  const m = /^(https?:\/\/)([^/?#]*)(.*)$/is.exec(url);
  if (!m || !hubHostname || isLoopbackHost(hubHostname)) return url;
  const [, scheme, authority, rest] = m;
  let saved: URL;
  try {
    saved = new URL(`${scheme}${authority}`);
  } catch {
    return url;
  }
  if (!isLoopbackHost(saved.hostname)) return url;
  const host = hubHostname.includes(':') && !hubHostname.startsWith('[') ? `[${hubHostname}]` : hubHostname;
  return `${scheme}${host}${saved.port ? `:${saved.port}` : ''}${rest}`;
}

/**
 * Why there is no plan from Mealie, in the words a family can act on: its
 * address or token is not saved, Mealie refused the token, the saved address
 * does not lead to a Mealie Home Screens can use (`setup`: not a web
 * address, not Mealie, or a Mealie older than 2.0), or Mealie is not
 * answering. Only the last is fixed by waiting.
 */
export type MealieProblem = 'not-connected' | 'token' | 'setup' | 'unreachable';

export function mealieProblem(failure: MealieFailure | undefined): MealieProblem {
  if (failure === 'not-set-up') return 'not-connected';
  if (failure === 'key-rejected') return 'token';
  if (failure === 'bad-address' || failure === 'not-mealie' || failure === 'too-old') return 'setup';
  return 'unreachable';
}

/**
 * What a surface says about where its plan came from. `local`: nothing (the
 * plan is Home Screens' own). `ok`: fresh from Mealie. `stale`: Mealie gave
 * no answer this time, this is the copy from `updatedAt`; planning waits.
 * `unreachable`: Mealie never answered and there is no copy at all. Both of
 * the last two say why (`problem`): a refused token or a Mealie Home Screens
 * cannot use is not fixed by waiting.
 */
export type MealieStatus =
  | { state: 'local' }
  | { state: 'ok'; updatedAt: number | null; baseUrl?: string }
  | { state: 'stale'; updatedAt: number | null; baseUrl?: string; problem: MealieProblem }
  | { state: 'unreachable'; baseUrl?: string; problem: MealieProblem };

export function mealieStatus(merged: Pick<MergedMeals, 'source' | 'mealie'>): MealieStatus {
  if (merged.source === 'local') return { state: 'local' };
  const block = merged.mealie;
  if (!block || block.status === 'failed') return { state: 'unreachable', baseUrl: block?.baseUrl, problem: mealieProblem(block?.failure) };
  if (block.status === 'stale') return { state: 'stale', updatedAt: block.fetchedAt, baseUrl: block.baseUrl, problem: mealieProblem(block.failure) };
  return { state: 'ok', updatedAt: block.fetchedAt, baseUrl: block.baseUrl };
}

/** True when `outer` holds every day of `inner`. */
export function rangeCovers(outer: { start: string; end: string } | undefined, inner: { start: string; end: string }): boolean {
  return !!outer && outer.start <= inner.start && outer.end >= inner.end;
}

/** The smallest range holding both. */
export function unionRange(a: { start: string; end: string }, b: { start: string; end: string }): { start: string; end: string } {
  return { start: a.start < b.start ? a.start : b.start, end: a.end > b.end ? a.end : b.end };
}

/**
 * Whether the copy holds every day of `week`, so the week can be drawn. Always
 * for the plan Home Screens keeps, and with no Mealie copy at all, which a
 * surface says in place of any week (`mealieStatus`).
 */
export function mealieWeekHeld(merged: Pick<MergedMeals, 'source' | 'mealie'>, week: { start: string; end: string }): boolean {
  return merged.source !== 'mealie' || !merged.mealie || rangeCovers(merged.mealie.range, week);
}

/**
 * The days of Mealie's plan a surface showing `week` asks the hub for: the
 * week and the one before it (what Copy last week copies). Null when there is
 * nothing to ask: the plan is Home Screens' own, the copy already holds those
 * days, or Mealie is not answering. Asked then, the hub would only wait on
 * Mealie again, and answer with no plan for days it has no copy of.
 */
export function mealieRangeWanted(merged: Pick<MergedMeals, 'source' | 'mealie'>, week: { start: string; end: string }): { start: string; end: string } | null {
  if (merged.source !== 'mealie' || merged.mealie?.status !== 'ok') return null;
  const from = fromISODate(week.start);
  from.setDate(from.getDate() - 7);
  const wanted = { start: toISODate(from), end: week.end };
  return rangeCovers(merged.mealie.range, wanted) ? null : wanted;
}
