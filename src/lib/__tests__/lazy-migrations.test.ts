import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs, readdirSync, readFileSync } from 'fs';
import path from 'path';
import os from 'os';
import { getLatestSchemaVersion } from '../migrations';

// Captured before any test points process.cwd at its own data folder.
const repoRoot = process.cwd();
const SETTLE_EXPORT = /export\s+(?:async\s+)?function\s+(settle\w*Migration)\b/g;

/** Every non-test source file under src/lib, relative to the repository. */
function libSources(dir = 'src/lib'): string[] {
  return readdirSync(path.join(repoRoot, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : libSources(relative);
    return /\.tsx?$/.test(entry.name) ? [relative] : [];
  });
}

describe('the list of lazy migrations', () => {
  it('names every store that exports a settle function', async () => {
    const { LAZY_MIGRATIONS } = await import('../lazy-migrations');
    const withSettle = libSources().filter((file) => readFileSync(path.join(repoRoot, file), 'utf-8').match(SETTLE_EXPORT));
    // The scan itself has to find the three known stores, or it proves nothing.
    expect(withSettle.length).toBeGreaterThanOrEqual(3);
    expect(LAZY_MIGRATIONS.map((m) => m.file).sort()).toEqual([...withSettle].sort());
  });

  it('has the update step walk the list rather than name a store', () => {
    const upgrade = readFileSync(path.join(repoRoot, 'src/lib/upgrade.ts'), 'utf-8');
    expect(upgrade).toContain('settleLazyMigrations(');
    expect(upgrade.match(/settle\w*Migration\b/g) ?? []).toEqual([]);
  });
});

describe('settleLazyMigrations', () => {
  let tmpDir: string;
  let origCwd: () => string;
  let settleLazyMigrations: typeof import('../lazy-migrations').settleLazyMigrations;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-lazy-migrations-test-'));
    origCwd = process.cwd;
    process.cwd = () => tmpDir;
    await fs.mkdir(path.join(tmpDir, 'data'), { recursive: true });
    // The to-do fold remembers in memory that it ran; start each test clean.
    vi.resetModules();
    ({ settleLazyMigrations } = await import('../lazy-migrations'));
  });

  afterEach(async () => {
    process.cwd = origCwd;
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  const dataFile = (name: string) => path.join(tmpDir, 'data', name);
  const readJson = async <T>(name: string): Promise<T> => JSON.parse(await fs.readFile(dataFile(name), 'utf-8')) as T;
  const exists = (name: string) => fs.access(dataFile(name)).then(() => true, () => false);

  // The current schema version, so reading the config starts no write of its own.
  async function writeConfig(modules: { id?: string; type: string; config: Record<string, unknown> }[]) {
    await fs.writeFile(dataFile('config.json'), JSON.stringify({
      version: getLatestSchemaVersion(),
      settings: {},
      screens: [{ id: 'screen1', name: 'Home', modules }],
    }));
  }

  const oldMealCard = {
    type: 'meal-planner',
    config: {
      weekStartDay: 'monday',
      slots: ['breakfast', 'lunch', 'dinner', 'snack'],
      savedMeals: [{ id: 'm1', name: 'Tacos', ingredients: [], tags: [] }],
      plan: [{ date: '2026-04-04', slot: 'dinner', mealId: 'm1' }],
    },
  };

  interface StoredMeals {
    savedMeals: { id: string }[];
    plan: { date: string; mealId: string }[];
    settings?: { weekStartDay?: string; enabledSlots?: string[] };
  }

  it('moves an old meal card into meals.json on a hub that never read meals and has no meals.json', async () => {
    await writeConfig([oldMealCard]);
    const lines: string[] = [];
    await settleLazyMigrations((line) => lines.push(line));

    const meals = await readJson<StoredMeals>('meals.json');
    expect(meals.savedMeals.map((m) => m.id)).toEqual(['m1']);
    expect(meals.plan).toEqual([expect.objectContaining({ date: '2026-04-04', mealId: 'm1' })]);
    expect(meals.settings?.weekStartDay).toBe('monday');
    expect([...(meals.settings?.enabledSlots ?? [])].sort()).toEqual(['breakfast', 'dinner', 'lunch', 'snack']);
    expect(lines).toEqual(['Family data is up to date', 'To-do lists are up to date', 'Meal data is up to date']);
  });

  it('moves an old meal card into a meals.json still in the shape from before shared settings', async () => {
    await writeConfig([oldMealCard]);
    await fs.writeFile(dataFile('meals.json'), JSON.stringify({
      savedMeals: [{ id: 'm0', name: 'Soup', ingredients: [], tags: [] }],
      plan: [],
      groceryChecked: [],
    }));
    await settleLazyMigrations(() => {});

    const meals = await readJson<StoredMeals>('meals.json');
    expect(meals.savedMeals.map((m) => m.id)).toEqual(['m0', 'm1']);
    expect(meals.plan).toHaveLength(1);
    expect(meals.settings?.weekStartDay).toBe('monday');
  });

  it('does not harvest twice', async () => {
    await writeConfig([oldMealCard]);
    await settleLazyMigrations(() => {});
    await settleLazyMigrations(() => {});
    const meals = await readJson<StoredMeals>('meals.json');
    expect(meals.savedMeals).toHaveLength(1);
    expect(meals.plan).toHaveLength(1);
  });

  it('leaves a hub with no meals without a meals.json', async () => {
    await writeConfig([{ type: 'clock', config: {} }]);
    await settleLazyMigrations(() => {});
    expect(await exists('meals.json')).toBe(false);
  });

  it('folds inline to-do items into todos.json', async () => {
    await writeConfig([{ id: 'todo1', type: 'todo', config: { title: 'Shopping', items: [{ id: 'i1', text: 'Milk', completed: false }] } }]);
    await settleLazyMigrations(() => {});
    const todos = await readJson<{ migratedFromConfig?: boolean; lists: { items: { text: string }[] }[] }>('todos.json');
    expect(todos.migratedFromConfig).toBe(true);
    expect(todos.lists).toHaveLength(1);
    expect(todos.lists[0].items[0].text).toBe('Milk');
  });

  it('throws when meals.json cannot be read, where a read would have too', async () => {
    await writeConfig([]);
    await fs.writeFile(dataFile('meals.json'), '{not json');
    await expect(settleLazyMigrations(() => {})).rejects.toThrow();
  });
});

describe('settleTodoMigration', () => {
  let tmpDir: string;
  let origCwd: () => string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-lazy-migrations-test-'));
    origCwd = process.cwd;
    process.cwd = () => tmpDir;
    await fs.mkdir(path.join(tmpDir, 'data'), { recursive: true });
    vi.resetModules();
  });

  afterEach(async () => {
    process.cwd = origCwd;
    await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  it('passes a failed fold quietly by default and throws it when the fold must finish', async () => {
    await fs.writeFile(path.join(tmpDir, 'data', 'config.json'), '{not json');
    const { settleTodoMigration } = await import('../todo-data');
    await expect(settleTodoMigration()).resolves.toBeUndefined();
    // Inside the minute an ordinary read waits before trying again.
    await expect(settleTodoMigration({ mustFinish: true })).rejects.toThrow();
  });
});
