import { promises as fs } from 'fs';
import type { FamilyMealRating } from '@/types/meal-ratings';
import { normalizeFamilyMealRatings, pruneFamilyMealRatings } from './meal-ratings';
import type { SavedMeal, PlannedMeal, MealSettings, MealSlotType } from '@/types/config';
import { createJsonStore } from './json-store';
import { readTransactionFile, withDataTransaction } from './data-transaction';
import { readConfig } from './config';
import { getAllScreens } from './display-filter';
import { toISODate, DEFAULT_MEAL_SETTINGS, normalizeMealSettings } from './meal-constants';
import { normalizeGroceryChecked, type GroceryChecked } from './grocery-checks';
import { normalizeStoredMeal, normalizeStoredPlanEntry } from './meal-courses';
import { normalizeMealieExtras, type MealieExtras } from './mealie-map';
import { newlyTypedMeal, normalizeTypedMeals, rememberTypedMeal, type TypedMealMemory } from './typed-meals';
import { logger } from '@/lib/logger';

const log = logger('meal-settings-migration');

// ── Data shape ────────────────────────────────

export interface MealData {
  /** The family's votes: one per person and recipe (see `meal-ratings.ts`). */
  familyRatings?: FamilyMealRating[];
  /** The meal library (see SavedMeal below) */
  savedMeals: SavedMeal[];
  /** Planned meals, one entry per day and slot (see PlannedMeal) */
  plan: PlannedMeal[];
  /**
   * Ingredient names checked off each week's grocery list, keyed by the date that week starts on.
   * The list itself is built from the week's planned meals and is not stored
   *
   * See `grocery-checks.ts` for the rules every surface shares. A week's ticks
   * are dropped once the plan has no meals in that week.
   */
  groceryChecked: GroceryChecked;
  /**
   * Household meal settings (see MealSettings)
   *
   * Shared planning settings (which slots are enabled, week start day, default
   * serving times). These used to live on each module's config; moved here so
   * that /remote and all meal-planner module instances stay in sync.
   */
  settings: MealSettings;
  /**
   * Set once the app has cleared an old time-format default from `settings`; leave it alone
   *
   * One-time migration marker: the legacy-default '12h' has been stripped
   * from `settings.timeFormat`. Guards against re-stripping a fresh explicit
   * '12h' picked after the migration; see parseAndMigrate.
   */
  timeFormatLegacyStripped?: boolean;
  /**
   * What the hub remembers about Mealie plan entries that Mealie cannot hold, keyed by entry id
   *
   * A serving time set for one meal, and which meal a side, dessert or drink
   * was planned with when it is not dinner (see `MealieEntryExtra`). Only
   * written while the plan lives in Mealie; never sent to clients, which get
   * it already applied to Mealie's plan.
   */
  mealieExtras?: MealieExtras;
  /**
   * The Mealie shopping list the family shops from, by id. Unset, or a list Mealie no longer has, means the one made first
   *
   * One choice for the phone, the editor and the voice answer, picked on the
   * Grocery tab. Kept outside `settings` because the settings sheets save
   * their whole block from a draft, which would put back an older pick.
   * Never sent to clients; `GET /api/mealie/shopping` says which list it is.
   */
  mealieShoppingList?: string;
  /**
   * Meals typed instead of a recipe (Leftovers, Eating out), so every picker can offer them again. Unset until one is typed
   *
   * `recent` holds the last 20, the last one used first, and `forgotten` the
   * ones taken off the list on the phone. Kept for a plan in Mealie too (see
   * `typed-meals.ts`).
   */
  typedMeals?: TypedMealMemory;
}

const EMPTY: MealData = {
  savedMeals: [],
  plan: [],
  groceryChecked: {},
  settings: { ...DEFAULT_MEAL_SETTINGS },
};

/** Prune plan entries older than this many weeks */
const PRUNE_WEEKS = 12;

/** Where the meal library, the plan and the household meal settings live, relative to the data root. */
export const MEALS_FILE = 'data/meals.json';

const mealStore = createJsonStore<MealData>({
  path: MEALS_FILE,
  defaultValue: EMPTY,
  backup: true,
  errorHandling: 'throw-corrupt',
});

// ── Migration: day-of-week → ISO date ──

function migrateLegacyPlan(plan: unknown[]): PlannedMeal[] {
  const now = new Date();
  const sunday = new Date(now);
  sunday.setDate(now.getDate() - now.getDay());

  return plan.map((raw) => {
    const entry = raw as Record<string, unknown>;
    if (typeof entry === 'object' && entry !== null && 'date' in entry && typeof entry.date === 'string') {
      return entry as unknown as PlannedMeal;
    }
    const dayNum = typeof entry.day === 'number' ? entry.day : 0;
    const d = new Date(sunday);
    d.setDate(sunday.getDate() + dayNum);
    const { day: _day, ...rest } = entry;
    return { ...rest, date: toISODate(d) } as PlannedMeal;
  });
}

// ── Migration: pull legacy meal-planner config from data/config.json ──

const VALID_SLOT_TYPES: ReadonlySet<MealSlotType> = new Set(['breakfast', 'lunch', 'dinner', 'snack']);

interface LegacyMealBackfill {
  settingsPatch: Partial<MealSettings> | null;
  /** Embedded savedMeals harvested from all meal-planner modules, dedup'd by id */
  embeddedMeals: SavedMeal[];
  /** Embedded plan entries, with legacy day-based entries normalized to ISO dates */
  embeddedPlan: PlannedMeal[];
}

/**
 * On first read after upgrade, scan `data/config.json` for any meal-planner or
 * fullscreen-meal-planner module instances that still carry legacy data:
 *   - `slots` / `weekStartDay` → seed the new shared MealSettings
 *   - `savedMeals` / `plan` → merge into the shared meals.json
 *
 * This runs inside the `updateMealData` atomic block, so concurrent readers
 * all see the same migrated result; previously this lived client-side in
 * the editor config sections and raced when multiple meal-planner modules
 * mounted in parallel, potentially dropping each module's embedded entries.
 *
 * Conflict resolution when multiple modules disagree:
 * - `enabledSlots`: the **largest** set wins. Showing an extra slot is reversible
 *   from /remote, but silently hiding a slot the user previously had enabled
 *   would be a surprise they might not know how to undo.
 * - `weekStartDay`: the **first non-default** value found. 'sunday' is the
 *   default and may be implicit; any explicit 'monday' is a deliberate user
 *   choice we should preserve.
 * - `savedMeals`: deduplicated by id across modules.
 * - `plan`: concatenated across modules (day-based entries normalized to the
 *   current week via `migrateLegacyPlan`).
 *
 * Returns an empty (null / empty) result if nothing was found or config.json
 * could not be read.
 *
 * A lazy host migration: when it is settled and when it can be deleted is in
 * src/lib/migrations/CLAUDE.md.
 */
async function migrateLegacyMealSettings(): Promise<LegacyMealBackfill> {
  const empty: LegacyMealBackfill = { settingsPatch: null, embeddedMeals: [], embeddedPlan: [] };
  let config;
  try {
    // Use the canonical config reader so we benefit from its ENOENT handling,
    // schema-version migration, and corrupt-config error semantics. The reader
    // throws on corruption (rather than silently returning defaults), which we
    // surface as a console warning before falling through; this catches the
    // edge case where a corrupt config.json would have caused us to silently
    // skip migration.
    config = await readConfig();
  } catch (err) {
    log.warn('Failed to read config.json for legacy meal-settings backfill:', err);
    return empty;
  }

  const mealConfigs: Record<string, unknown>[] = [];
  // `getAllScreens`, not `config.screens`; in multi-display mode the legacy pool
  // is not what renders, so a meal-planner module can live only on a display's
  // own screens. Missing it here loses the data outright: the client strips the
  // legacy embedded fields from the module config on mount whether or not the
  // server harvested them first.
  for (const screen of getAllScreens(config)) {
    for (const mod of screen.modules ?? []) {
      if (mod.type !== 'meal-planner' && mod.type !== 'fullscreen-meal-planner') continue;
      // The typed config from readConfig has `mod.config` as a per-module union;
      // we treat it as an opaque record here since the legacy fields aren't on
      // the current type.
      const cfg = mod.config as unknown;
      if (cfg && typeof cfg === 'object') {
        mealConfigs.push(cfg as Record<string, unknown>);
      }
    }
  }

  if (mealConfigs.length === 0) return empty;

  // ── enabledSlots: pick the largest valid set found across all modules ──
  let largestSlots: MealSlotType[] | null = null;
  for (const cfg of mealConfigs) {
    if (!Array.isArray(cfg.slots)) continue;
    const filtered = cfg.slots.filter(
      (s): s is MealSlotType => typeof s === 'string' && VALID_SLOT_TYPES.has(s as MealSlotType),
    );
    if (filtered.length === 0) continue;
    if (!largestSlots || filtered.length > largestSlots.length) {
      largestSlots = filtered;
    }
  }

  // ── weekStartDay: first explicit non-default found ──
  let weekStartDay: 'sunday' | 'monday' | null = null;
  for (const cfg of mealConfigs) {
    if (cfg.weekStartDay === 'monday' || cfg.weekStartDay === 'sunday') {
      weekStartDay = cfg.weekStartDay;
      if (weekStartDay !== DEFAULT_MEAL_SETTINGS.weekStartDay) break; // stop at first non-default
    }
  }

  // ── savedMeals / plan: harvest embedded data from all modules ──
  const embeddedMeals: SavedMeal[] = [];
  const seenMealIds = new Set<string>();
  const embeddedPlanRaw: unknown[] = [];
  for (const cfg of mealConfigs) {
    if (Array.isArray(cfg.savedMeals)) {
      for (const m of cfg.savedMeals as SavedMeal[]) {
        if (m && typeof m === 'object' && typeof m.id === 'string' && !seenMealIds.has(m.id)) {
          seenMealIds.add(m.id);
          embeddedMeals.push(m);
        }
      }
    }
    if (Array.isArray(cfg.plan)) {
      embeddedPlanRaw.push(...(cfg.plan as unknown[]));
    }
  }
  // Normalize day-based entries to ISO dates using the shared helper.
  const embeddedPlan = embeddedPlanRaw.length > 0 ? migrateLegacyPlan(embeddedPlanRaw) : [];

  const settingsPatch: Partial<MealSettings> | null =
    largestSlots || weekStartDay
      ? {
          ...(largestSlots ? { enabledSlots: largestSlots } : {}),
          ...(weekStartDay ? { weekStartDay } : {}),
        }
      : null;

  return { settingsPatch, embeddedMeals, embeddedPlan };
}

// ── Parse + migrate raw disk bytes into a MealData ──

/**
 * Parse the on-disk JSON and apply any pending migrations in-memory.
 * Returns the migrated data plus a flag indicating whether the file
 * needs a write-through (because something changed during migration).
 *
 * This is separated from the read path so both `readMealData` and
 * `updateMealData` can reuse the same migration logic; the update
 * path runs the migration inside an atomic read-modify-write block
 * so two concurrent migrations can't race or overwrite each other.
 */
async function parseAndMigrate(
  parsed: unknown,
): Promise<{ data: MealData; migrated: boolean; harvested: boolean }> {
  const raw = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
  const data: MealData = {
    savedMeals: Array.isArray(raw.savedMeals) ? (raw.savedMeals as SavedMeal[]).map(normalizeStoredMeal) : [],
    plan: Array.isArray(raw.plan) ? (raw.plan as PlannedMeal[]).map(normalizeStoredPlanEntry) : [],
    // The single list older builds kept for every week reads as nothing ticked.
    groceryChecked: normalizeGroceryChecked(raw.groceryChecked),
    settings: normalizeMealSettings(raw.settings),
  };
  // A row that is not a vote is left out rather than refused: one bad row
  // must not take the plan, the recipes and the grocery list down with it.
  const familyRatings = normalizeFamilyMealRatings(raw.familyRatings);
  const ratingsCleaned = raw.familyRatings !== undefined && familyRatings !== raw.familyRatings;
  if (familyRatings.length > 0 || Array.isArray(raw.familyRatings)) data.familyRatings = familyRatings;
  const mealieExtras = normalizeMealieExtras(raw.mealieExtras);
  if (mealieExtras) data.mealieExtras = mealieExtras;
  if (typeof raw.mealieShoppingList === 'string' && raw.mealieShoppingList) data.mealieShoppingList = raw.mealieShoppingList;
  const typedMeals = normalizeTypedMeals(raw.typedMeals);
  if (typedMeals) data.typedMeals = typedMeals;

  const needsMigration = (data.plan as unknown as Record<string, unknown>[]).some(
    (entry) => !('date' in entry && typeof entry.date === 'string') && 'day' in entry,
  );
  const needsPreviousPlanRemoval = Array.isArray(raw.previousPlan) && (raw.previousPlan as unknown[]).length > 0;
  const needsSettingsBackfill = !raw.settings || typeof raw.settings !== 'object';

  let backfilled = false;
  let harvested = false;
  if (needsSettingsBackfill) {
    // First-read-after-upgrade: pull BOTH the settings patch and any embedded
    // savedMeals/plan from data/config.json into the shared meals.json. This
    // used to live client-side in the editor config sections and raced when
    // multiple meal-planner modules mounted in parallel. Running it here,
    // inside the atomic read-modify-write path, makes the migration
    // single-shot and deterministic.
    const legacy = await migrateLegacyMealSettings();
    harvested = !!legacy.settingsPatch || legacy.embeddedMeals.length > 0 || legacy.embeddedPlan.length > 0;
    if (legacy.settingsPatch) {
      data.settings = normalizeMealSettings({ ...data.settings, ...legacy.settingsPatch });
    }
    if (legacy.embeddedMeals.length > 0) {
      const existingIds = new Set(data.savedMeals.map((m) => m.id));
      for (const m of legacy.embeddedMeals) {
        if (!existingIds.has(m.id)) {
          data.savedMeals.push(m);
          existingIds.add(m.id);
        }
      }
      backfilled = true;
    }
    if (legacy.embeddedPlan.length > 0) {
      data.plan = [...data.plan, ...legacy.embeddedPlan];
      backfilled = true;
    }
  }

  if (needsMigration) {
    data.plan = migrateLegacyPlan(data.plan as unknown as unknown[]);
  }

  // Legacy timeFormat strip: normalizeMealSettings used to write an explicit
  // '12h' into every install whether or not the user ever touched the picker,
  // so a stored '12h' is indistinguishable from "never configured". Treat it
  // as never-configured (absent = follow GlobalSettings.timeFormat) exactly
  // once, marked on disk so a later deliberate '12h' pick survives. The
  // marker is always re-set on `data` (which is built fresh above) so an
  // already-migrated file keeps it through every read-modify-write.
  data.timeFormatLegacyStripped = true;
  if (
    raw.timeFormatLegacyStripped !== true
    && raw.settings && typeof raw.settings === 'object'
    && (raw.settings as Record<string, unknown>).timeFormat === '12h'
  ) {
    const { timeFormat: _legacy, ...rest } = data.settings;
    void _legacy;
    data.settings = rest;
  }

  return {
    data,
    migrated: needsMigration || needsPreviousPlanRemoval || needsSettingsBackfill || backfilled
      || raw.timeFormatLegacyStripped !== true || ratingsCleaned,
    harvested,
  };
}

// ── Read ────────────────────────────────────────

async function readMealDataUnlocked(): Promise<MealData> {
  let parsed: unknown;
  try {
    const raw = await fs.readFile(mealStore.filePath, 'utf-8');
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ...EMPTY, settings: { ...DEFAULT_MEAL_SETTINGS } };
    }
    throw err;
  }

  const { data, migrated } = await parseAndMigrate(parsed);

  if (migrated) {
    // Persist the migration through the atomic update path so concurrent
    // migration attempts serialize on the same write queue; the first
    // writer lands, subsequent readers see the migrated file and skip
    // the backfill entirely. If the write fails we still return the
    // in-memory migrated data; the next read will retry the migration.
    await mealStore.updateAtomic(async (current) => {
      // Re-parse current in case a concurrent writer already migrated it.
      const { data: reparsed, migrated: stillNeeds } = await parseAndMigrate(current);
      return stillNeeds ? reparsed : current;
    }).catch(() => {});
  }

  return data;
}

/**
 * Atomic read-modify-write for meal data. The mutator receives the current
 * on-disk state (already migrated to the latest schema) and returns the new
 * state to persist. The entire cycle runs inside the json-store's write
 * queue, so cross-surface writers (editor settings, /remote meal edits,
 * grocery checks, migration) can't interleave and clobber each other.
 *
 * The mutator may throw. Throwing a `Response` short-circuits for API
 * routes that need to return a 4xx without writing (e.g. the empty-overwrite
 * guard in PUT /api/meals/data).
 *
 * **No-op signal:** if the user mutator returns the same `MealData`
 * reference it was given AND no migration was applied, the wrapper
 * returns the original `current` reference so `updateAtomic` skips the
 * disk write. Migration always forces a write (its whole point is to
 * land normalized fields on disk) regardless of whether the user
 * mutator was a no-op.
 */
export function updateMealData(
  mutator: (current: MealData) => MealData | Promise<MealData>,
): Promise<MealData> {
  return mealStore.updateAtomic(async (current) => {
    // Run the same migration logic that readMealData applies, so the
    // mutator always sees normalized data even if the file still has
    // legacy fields on disk.
    const { data, migrated } = await parseAndMigrate(current);
    const result = await mutator(data);
    // No-op fast path: user mutator returned its input unchanged AND
    // parseAndMigrate didn't backfill anything → skip the write by
    // returning the original on-disk reference.
    if (result === data && !migrated) {
      return current;
    }
    // A family recipe deleted by this write takes its votes along, whichever
    // route deleted it.
    const votes = result.familyRatings;
    const keptVotes = votes && result.savedMeals !== data.savedMeals ? pruneFamilyMealRatings(votes, result.savedMeals) : votes;
    const swept = keptVotes === votes ? result : { ...result, familyRatings: keptVotes };
    // A meal typed in place of a recipe is remembered, whichever surface typed it.
    const typed = newlyTypedMeal(data.plan, result.plan);
    const typedMeals = typed ? rememberTypedMeal(result.typedMeals, typed) : undefined;
    // Mutators that build a fresh object (e.g. the PUT route's field-level
    // literal) don't carry the strip marker; stamp it so a deliberate
    // '12h' pick made after the migration is never re-stripped on a later
    // read. Bare `writeMealData` callers bypass this and keep their bytes.
    return { ...swept, ...(typedMeals ? { typedMeals } : {}), timeFormatLegacyStripped: true };
  });
}

// ── Pruning ──

export function prunePlan(plan: PlannedMeal[]): PlannedMeal[] {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - PRUNE_WEEKS * 7);
  const cutoffStr = toISODate(cutoff);
  return plan.filter((p) => p.date >= cutoffStr);
}

// ── Write (queued, atomic) ────────────────────

export const writeMealData = mealStore.write;

export function readMealData(): Promise<MealData> {
  return withDataTransaction(readMealDataUnlocked);
}

/**
 * Finish the meal migration now and put the result on disk, for a hub where
 * nobody has opened Meals and no wall shows a meal card.
 *
 * A read is not enough for that: it lets a failed write pass, and with no
 * meals.json at all it never looks in config.json for the meals, the plan and
 * the settings old module cards carried. This looks there too, and writes
 * meals.json only when it found something to move. It throws when the file
 * cannot be read or written, so the update step that calls it stops.
 *
 * A lazy host migration: when it is settled and when it can be deleted is in
 * src/lib/migrations/CLAUDE.md.
 */
export function settleMealMigration(): Promise<void> {
  return withDataTransaction(async () => {
    await mealStore.updateAtomic(async (current) => {
      // The store hands back its defaults for a missing file, which already
      // carry settings and so would never be checked against config.json.
      const missing = await readTransactionFile(MEALS_FILE) === null;
      const { data, migrated, harvested } = await parseAndMigrate(missing ? {} : current);
      return (missing ? harvested : migrated) ? data : current;
    });
  });
}
