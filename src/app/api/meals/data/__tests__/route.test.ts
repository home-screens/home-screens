import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import { getLatestSchemaVersion } from '@/lib/migrations';

vi.mock('@/lib/auth', () => ({
  hasEditorSession: vi.fn().mockResolvedValue(true),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

// Mock the data layer (meals.json reader/writer). The route imports
// `normalizeMealSettings` directly from `meal-constants`, so we don't need
// to re-export it from this mock: the real helper runs unmocked, exercising
// the actual validation logic in the settings-handling tests.
//
// `updateMealData` is emulated as a thin wrapper over the mocked read/write
// pair so existing tests (which assert against `readMealData` / `writeMealData`
// directly) keep working. The wrapper mirrors the real atomic-update contract:
// a read failure falls through to empty defaults (matching json-store's
// default error handling), and a mutator throw propagates to the caller.
vi.mock('@/lib/meal-data', () => {
  const readMealData = vi.fn();
  const writeMealData = vi.fn();
  const DEFAULT_FALLBACK = {
    savedMeals: [],
    plan: [],
    groceryChecked: {},
    settings: {
      enabledSlots: ['breakfast', 'lunch', 'dinner'],
      weekStartDay: 'sunday',
      defaultSlotTimes: {},
      timeFormat: '12h',
    },
  };
  return {
    MEALS_FILE: 'data/meals.json',
    readMealData,
    writeMealData,
    prunePlan: vi.fn((plan: unknown[]) => plan), // pass-through for tests
    updateMealData: vi.fn(async (mutator: (current: unknown) => unknown) => {
      let current: unknown;
      try {
        current = await readMealData();
      } catch {
        // Emulates json-store's default error handling: ENOENT or any read
        // failure yields the empty default, so the mutator still runs.
        current = DEFAULT_FALLBACK;
      }
      // Mutator throws (including Response throws for guards) propagate.
      const mutated = await mutator(current);
      await writeMealData(mutated);
      return mutated;
    }),
  };
});

// Mealie is only read in Mealie mode; the block it builds is stubbed here and
// tested on its own in mealie-map.test.ts and the /api/mealie routes.
vi.mock('@/lib/mealie-plan', () => ({
  buildDefaultMealieBlock: vi.fn(async () => ({
    status: 'ok',
    plan: [{ date: '2026-10-31', slot: 'dinner', customText: 'From Mealie', sourceId: 'mealie:1' }],
    meals: [],
    range: { start: '2026-10-25', end: '2026-11-28' },
    fetchedAt: 1,
  })),
}));

import { GET, PUT } from '@/app/api/meals/data/route';
import { buildDefaultMealieBlock } from '@/lib/mealie-plan';
import { readMealData, writeMealData } from '@/lib/meal-data';
import { mealRevision } from '@/lib/meal-revision';
import { __resetConfigReadCacheForTests } from '@/lib/config-cache';

const defaultSettings = {
  enabledSlots: ['breakfast', 'lunch', 'dinner'],
  weekStartDay: 'sunday',
  defaultSlotTimes: {},
  timeFormat: '12h',
};
const emptyData = { savedMeals: [], plan: [], groceryChecked: {}, settings: defaultSettings };
const populatedData = {
  savedMeals: [{ id: 'm1', name: 'Tacos', emoji: '🌮' }],
  plan: [{ date: '2026-04-04', slot: 'dinner', mealId: 'm1' }],
  // Monday-start weeks: Saturday Apr 4 is in the week of Monday Mar 30.
  groceryChecked: { '2026-03-30': ['tortillas'] },
  settings: { ...defaultSettings, weekStartDay: 'monday', defaultSlotTimes: { dinner: '18:30' } },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readMealData).mockResolvedValue(emptyData as never);
  vi.mocked(writeMealData).mockResolvedValue(undefined);
  // The GET reads config through the shared read cache; without a reset,
  // a config.json seeded mid-suite would be shadowed by a prior test's read.
  __resetConfigReadCacheForTests();
});

// ------- GET tests -------

describe('GET /api/meals/data', () => {
  it('returns meal data', async () => {
    vi.mocked(readMealData).mockResolvedValue(populatedData as never);

    const req = new NextRequest('http://localhost/api/meals/data');
    const res = await GET(req);
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(json.savedMeals).toHaveLength(1);
    expect(json.plan).toHaveLength(1);
    // The revision a wall compares with its heartbeat's (`useMealsRefresh`).
    expect(res.headers.get('X-Meals-Revision')).toMatch(/^"[0-9a-f]+"$/);
    // The vitest sandbox's data/ has no config.json, so the global falls
    // through to the default rather than a configured preference.
    expect(json.globalTimeFormat).toBe('12h');
  });

  it('reports the household global timeFormat from config.json', async () => {
    vi.mocked(readMealData).mockResolvedValue(populatedData as never);
    // The cached config read runs for real against the sandbox cwd; seed it
    // with a versioned config (a version-less one kicks off readConfig's
    // fire-and-forget migrate-on-boot persist, which can outlive the test).
    const dataDir = path.join(process.cwd(), 'data');
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(path.join(dataDir, 'config.json'), JSON.stringify({
      version: getLatestSchemaVersion(),
      settings: { timeFormat: '24h' },
    }));

    try {
      const req = new NextRequest('http://localhost/api/meals/data');
      const res = await GET(req);
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.globalTimeFormat).toBe('24h');
    } finally {
      // Leave the sandbox config-less for any test that runs after this one.
      await fs.rm(path.join(dataDir, 'config.json'), { force: true });
    }
  });

  it('returns 500 when readMealData throws', async () => {
    vi.mocked(readMealData).mockRejectedValue(new Error('disk error'));

    const req = new NextRequest('http://localhost/api/meals/data');
    const res = await GET(req);

    expect(res.status).toBe(500);
  });
});

// ------- PUT tests -------

describe('PUT /api/meals/data', () => {
  /** The revision a client that loaded the current mock would quote. */
  async function currentRevision(): Promise<string> {
    const existing = await readMealData().catch(() => emptyData);
    return mealRevision(existing as never);
  }

  /**
   * A body carrying `savedMeals` or `plan` quotes the current revision unless
   * the test set one itself; the revision tests below cover the mismatch and
   * missing cases.
   */
  async function makePutRequest(body: Record<string, unknown>): Promise<NextRequest> {
    const replacesArrays = body.savedMeals !== undefined || body.plan !== undefined;
    const withRevision = replacesArrays && !('revision' in body)
      ? { ...body, revision: await currentRevision() }
      : body;
    return new NextRequest('http://localhost/api/meals/data', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(withRevision),
    });
  }

  describe('revision check', () => {
    it('returns the revision a save has to quote', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);
      const res = await GET(new NextRequest('http://localhost/api/meals/data'));
      const json = await res.json();
      expect(json.revision).toBe(mealRevision(populatedData as never));
    });

    it('refuses an array write that quotes no revision', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);
      const res = await PUT(await makePutRequest({ plan: [{ date: '2026-04-05', slot: 'lunch', mealId: 'm1' }], revision: undefined }));
      expect(res.status).toBe(400);
      expect(writeMealData).not.toHaveBeenCalled();
    });

    /* Two phones that both loaded [original] and save [original, A] and
     * [original, B]: the second save must not quietly drop A. */
    it('answers a save built from an older copy with 409 and the current data', async () => {
      const stale = mealRevision(emptyData as never);
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        plan: [{ date: '2026-04-05', slot: 'lunch', mealId: 'm1' }],
        revision: stale,
      }));
      const json = await res.json();

      expect(res.status).toBe(409);
      expect(json.reason).toBe('revision');
      expect(json.plan).toEqual(populatedData.plan);
      expect(json.savedMeals).toEqual(populatedData.savedMeals);
      expect(json.revision).toBe(mealRevision(populatedData as never));
      expect(writeMealData).not.toHaveBeenCalled();
    });

    it('answers an accepted save with the new revision', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);
      const newPlan = [...populatedData.plan, { date: '2026-04-05', slot: 'lunch', mealId: 'm1' }];
      const res = await PUT(await makePutRequest({ plan: newPlan }));
      const json = await res.json();
      expect(res.status).toBe(200);
      expect(json.revision).toBe(mealRevision({ savedMeals: populatedData.savedMeals, plan: newPlan } as never));
      expect(json.globalTimeFormat).toBeDefined();
    });

    it('does not make a settings-only write quote a revision', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);
      const res = await PUT(await makePutRequest({ settings: { weekStartDay: 'sunday' } }));
      expect(res.status).toBe(200);
    });
  });

  it('saves valid meal data', async () => {
    const payload = { savedMeals: populatedData.savedMeals, plan: populatedData.plan };
    const res = await PUT(await makePutRequest(payload));
    const json = await res.json();

    expect(res.status).toBe(200);
    expect(writeMealData).toHaveBeenCalled();
    expect(json.savedMeals).toHaveLength(1);
    expect(json.plan).toHaveLength(1);
  });

  it('returns 400 when savedMeals is present but not an array', async () => {
    const res = await PUT(await makePutRequest({ savedMeals: 'not-array', plan: [] }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Meals need a list of saved meals.');
  });

  it('returns 400 when plan is present but not an array', async () => {
    const res = await PUT(await makePutRequest({ savedMeals: [], plan: 'not-array' }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Meals need a plan.');
  });

  it('returns 400 when groceryChecked is present but not a map of weeks', async () => {
    const res = await PUT(await makePutRequest({ groceryChecked: 'not-array' }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('groceryChecked');
  });

  it('returns 400 for the single all-weeks tick list', async () => {
    // One list for every week ticked an item on every week's grocery list.
    const res = await PUT(await makePutRequest({ groceryChecked: ['tortillas'] }));

    expect(res.status).toBe(400);
    expect(writeMealData).not.toHaveBeenCalled();
  });

  it('returns 400 when no writable fields are present', async () => {
    const res = await PUT(await makePutRequest({ force: true }));

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toContain('at least one');
  });

  // ------- Empty overwrite protection -------

  describe('empty overwrite protection', () => {
    it('returns 409 when overwriting non-empty data with empty payload', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ savedMeals: [], plan: [] }));

      expect(res.status).toBe(409);
      const json = await res.json();
      expect(json.error).toContain('empty payload');
      expect(writeMealData).not.toHaveBeenCalled();
    });

    it('allows empty payload when existing data is also empty', async () => {
      vi.mocked(readMealData).mockResolvedValue(emptyData as never);

      const res = await PUT(await makePutRequest({ savedMeals: [], plan: [] }));

      expect(res.status).toBe(200);
      expect(writeMealData).toHaveBeenCalled();
    });

    it('allows empty payload when force flag is true', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ savedMeals: [], plan: [], force: true }));

      expect(res.status).toBe(200);
      expect(writeMealData).toHaveBeenCalled();
    });

    it('allows empty payload when readMealData fails (cannot verify existing)', async () => {
      vi.mocked(readMealData).mockRejectedValue(new Error('file not found'));

      const res = await PUT(await makePutRequest({ savedMeals: [], plan: [] }));

      expect(res.status).toBe(200);
      expect(writeMealData).toHaveBeenCalled();
    });

    // Regression tests for asymmetric-empty-payload data loss. Previously the
    // guard only fired when BOTH savedMeals AND plan were empty in the body,
    // so `{savedMeals: []}` alone could silently wipe the meal library while
    // leaving orphaned mealId references in plan (or vice versa).
    it('returns 409 when wiping savedMeals alone without force', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ savedMeals: [] }));

      expect(res.status).toBe(409);
      expect(writeMealData).not.toHaveBeenCalled();
    });

    it('returns 409 when wiping plan alone without force', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ plan: [] }));

      expect(res.status).toBe(409);
      expect(writeMealData).not.toHaveBeenCalled();
    });

    it('allows wiping savedMeals alone with force flag', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ savedMeals: [], force: true }));

      expect(res.status).toBe(200);
      expect(writeMealData).toHaveBeenCalled();
    });

    it('allows non-empty savedMeals with empty plan (partial wipe is still a valid edit)', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      // Guard only fires if ALL present fields are empty. Here savedMeals has
      // content so the user is clearly making a deliberate edit.
      const res = await PUT(await makePutRequest({
        savedMeals: [{ id: 'm2', name: 'Pasta' }],
        plan: [],
      }));

      expect(res.status).toBe(200);
      expect(writeMealData).toHaveBeenCalled();
    });
  });

  // ------- Field preservation -------

  describe('field preservation', () => {
    it('preserves existing groceryChecked when not provided', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ savedMeals: [{ id: 'm2', name: 'Pasta' }], plan: populatedData.plan }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.groceryChecked).toEqual(populatedData.groceryChecked);
    });

    it('drops the stored ticks of a week the plan no longer has', async () => {
      // Clearing a week and planning it again must start its list over, not
      // bring back what was bought the first time.
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const cleared = await PUT(await makePutRequest({ savedMeals: populatedData.savedMeals, plan: [] }));
      expect((await cleared.json()).groceryChecked).toEqual({});
    });

    it('uses provided groceryChecked when given', async () => {
      const newChecked = { '2026-04-05': ['flour', 'sugar'] };
      const res = await PUT(await makePutRequest({
        savedMeals: [{ id: 'm2', name: 'Pasta' }],
        plan: [{ date: '2026-04-07', slot: 'dinner', mealId: 'm2' }],
        groceryChecked: newChecked,
      }));
      const json = await res.json();

      expect(json.groceryChecked).toEqual(newChecked);
    });

    it('drops sent ticks for weeks with nothing planned', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        groceryChecked: { '2026-03-30': ['flour'], '2026-01-05': ['sugar'] },
      }));
      const json = await res.json();

      expect(json.groceryChecked).toEqual({ '2026-03-30': ['flour'] });
    });

    it('moves the stored ticks when the week start day changes', async () => {
      // Monday Mar 30 - Sunday Apr 5 becomes Sunday Mar 29 - Saturday Apr 4,
      // the week sharing six of its days: the list in progress stays ticked.
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({ settings: { ...populatedData.settings, weekStartDay: 'sunday' } }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.groceryChecked).toEqual({ '2026-03-29': ['tortillas'] });
    });

    it('falls back gracefully when readMealData fails during field preservation', async () => {
      vi.mocked(readMealData).mockRejectedValue(new Error('disk error'));

      const res = await PUT(await makePutRequest({ savedMeals: [{ id: 'm2', name: 'Pasta' }], plan: [] }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.groceryChecked).toEqual({});
    });
  });

  it('allows non-empty payload without force flag', async () => {
    vi.mocked(readMealData).mockResolvedValue(populatedData as never);

    const res = await PUT(await makePutRequest({
      savedMeals: [{ id: 'm2', name: 'Pasta' }],
      plan: [],
    }));

    expect(res.status).toBe(200);
    expect(writeMealData).toHaveBeenCalled();
  });

  // ------- Settings handling -------

  describe('settings handling', () => {
    it('preserves existing settings when body omits the settings field', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        savedMeals: populatedData.savedMeals,
        plan: populatedData.plan,
      }));
      const json = await res.json();

      expect(res.status).toBe(200);
      // Should round-trip the existing settings unchanged
      expect(json.settings.weekStartDay).toBe('monday');
      expect(json.settings.defaultSlotTimes.dinner).toBe('18:30');
    });

    it('writes provided settings through normalization', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        savedMeals: populatedData.savedMeals,
        plan: populatedData.plan,
        settings: {
          enabledSlots: ['breakfast', 'dinner'],
          weekStartDay: 'sunday',
          defaultSlotTimes: { dinner: '19:00' },
          timeFormat: '24h',
        },
      }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.settings.enabledSlots).toEqual(['breakfast', 'dinner']);
      expect(json.settings.weekStartDay).toBe('sunday');
      expect(json.settings.defaultSlotTimes.dinner).toBe('19:00');
      expect(json.settings.timeFormat).toBe('24h');
    });

    it('sanitizes malformed settings (drops bad fields, keeps good ones)', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        savedMeals: populatedData.savedMeals,
        plan: populatedData.plan,
        settings: {
          enabledSlots: ['breakfast', 'brunch', 42, 'dinner'], // brunch + 42 should be filtered
          weekStartDay: 'tuesday', // invalid → falls back to sunday
          defaultSlotTimes: { dinner: '25:99', lunch: '12:30' }, // bad time dropped
          timeFormat: '36h', // invalid → dropped entirely (follows the global)
        },
      }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.settings.enabledSlots).toEqual(['breakfast', 'dinner']);
      expect(json.settings.weekStartDay).toBe('sunday');
      expect(json.settings.defaultSlotTimes).toEqual({ lunch: '12:30' });
      expect(json.settings.timeFormat).toBeUndefined();
    });
  });

  // ------- Partial updates (each field independently optional) -------

  describe('partial updates', () => {
    it('accepts settings-only PUT (no meals/plan in body)', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        settings: { enabledSlots: ['breakfast', 'lunch'], weekStartDay: 'monday' },
      }));
      const json = await res.json();

      expect(res.status).toBe(200);
      // Settings updated
      expect(json.settings.enabledSlots).toEqual(['breakfast', 'lunch']);
      expect(json.settings.weekStartDay).toBe('monday');
      // Existing meals/plan/grocery preserved
      expect(json.savedMeals).toEqual(populatedData.savedMeals);
      expect(json.plan).toEqual(populatedData.plan);
      expect(json.groceryChecked).toEqual(populatedData.groceryChecked);
    });

    it('settings-only PUT does not trip the empty-overwrite guard', async () => {
      // Even though incoming has no meals/plan arrays, the guard should be skipped
      // because the writer isn't claiming to write meal data at all.
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        settings: { enabledSlots: ['breakfast', 'dinner'] },
      }));

      expect(res.status).toBe(200);
      expect(writeMealData).toHaveBeenCalled();
    });

    it('accepts grocery-only PUT', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        groceryChecked: { '2026-03-30': ['flour', 'sugar'] },
      }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.groceryChecked).toEqual({ '2026-03-30': ['flour', 'sugar'] });
      // All other fields preserved
      expect(json.savedMeals).toEqual(populatedData.savedMeals);
      expect(json.plan).toEqual(populatedData.plan);
      expect(json.settings.weekStartDay).toBe('monday');
    });

    it('accepts meals-only PUT (savedMeals + plan, no settings or grocery)', async () => {
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const newMeals = [{ id: 'm2', name: 'Pasta' }];
      const newPlan = [{ date: '2026-04-05', slot: 'lunch', mealId: 'm2' }];
      const res = await PUT(await makePutRequest({ savedMeals: newMeals, plan: newPlan }));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.savedMeals).toEqual(newMeals);
      expect(json.plan).toEqual(newPlan);
      // Settings + grocery preserved
      expect(json.settings.weekStartDay).toBe('monday');
      expect(json.groceryChecked).toEqual(populatedData.groceryChecked);
    });

    it('settings-only PUT does NOT clobber concurrent meal edits between GET and PUT', async () => {
      // The original race: editor's MealsSection.persist would GET, then PUT with the
      // round-tripped meals. If /remote saved a meal between the GET and PUT, the editor's
      // PUT would overwrite it. After this fix, settings-only PUTs only touch settings.
      vi.mocked(readMealData).mockResolvedValue(populatedData as never);

      const res = await PUT(await makePutRequest({
        settings: { weekStartDay: 'sunday' },
      }));
      const json = await res.json();

      expect(res.status).toBe(200);
      // The PUT body had no savedMeals/plan, so the route reads them from existing
      // (which would reflect any concurrent /remote write that happened in between).
      expect(json.savedMeals).toEqual(populatedData.savedMeals);
      expect(json.plan).toEqual(populatedData.plan);
      expect(json.settings.weekStartDay).toBe('sunday');
    });
  });
});

describe('the plan living in Mealie', () => {
  const mealieSettings = { ...defaultSettings, planSource: 'mealie' };

  it('adds Mealie\'s plan to the answer, and keeps the hub notes off the wire', async () => {
    vi.mocked(readMealData).mockResolvedValue({ ...populatedData, settings: mealieSettings, mealieExtras: { 1: { time: '18:30', date: '2026-10-31' } } } as never);
    const json = await (await GET(new NextRequest('http://localhost/api/meals/data'))).json();
    expect(json.mealie.plan[0].customText).toBe('From Mealie');
    expect(json.plan).toEqual(populatedData.plan);
    expect(json.mealieExtras).toBeUndefined();
    expect(buildDefaultMealieBlock).toHaveBeenCalledWith(expect.objectContaining({ planSource: 'mealie' }), { 1: { time: '18:30', date: '2026-10-31' } });
  });

  it('never asks Mealie while the plan lives in Home Screens', async () => {
    vi.mocked(readMealData).mockResolvedValue(populatedData as never);
    const json = await (await GET(new NextRequest('http://localhost/api/meals/data'))).json();
    expect(json.mealie).toBeUndefined();
    expect(buildDefaultMealieBlock).not.toHaveBeenCalled();
  });

  it('refuses a plan read from Mealie, so meals.json never keeps a copy of it', async () => {
    vi.mocked(readMealData).mockResolvedValue(emptyData as never);
    for (const plan of [
      [{ date: '2026-10-31', slot: 'dinner', customText: 'Tacos', sourceId: 'mealie:1' }],
      [{ date: '2026-10-31', slot: 'dinner', customText: 'Tacos', courses: [{ kind: 'side', customText: 'Rice', sourceId: 'mealie:2' }] }],
    ]) {
      const res = await PUT(new NextRequest('http://localhost/api/meals/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan, revision: mealRevision(emptyData as never) }),
      }));
      expect(res.status).toBe(400);
    }
    expect(writeMealData).not.toHaveBeenCalled();
  });

  it('keeps the hub notes and the chosen shopping list through a settings save', async () => {
    const extras = { 1: { time: '18:30', date: '2026-10-31' } };
    vi.mocked(readMealData).mockResolvedValue({ ...emptyData, settings: mealieSettings, mealieExtras: extras, mealieShoppingList: 'list-c' } as never);
    const res = await PUT(new NextRequest('http://localhost/api/meals/data', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings: { ...mealieSettings, weekStartDay: 'monday' } }),
    }));
    expect(res.status).toBe(200);
    expect(vi.mocked(writeMealData).mock.calls[0][0]).toMatchObject({ mealieExtras: extras, mealieShoppingList: 'list-c', settings: { planSource: 'mealie', weekStartDay: 'monday' } });
    // The hub's own choice never goes out to a surface.
    expect((await res.json()).mealieShoppingList).toBeUndefined();
  });

  it('keeps courses on a local plan and drops broken ones', async () => {
    vi.mocked(readMealData).mockResolvedValue(emptyData as never);
    const plan = [{ date: '2026-10-31', slot: 'dinner', customText: 'Tacos', courses: [{ kind: 'side', customText: 'Rice' }, { kind: 'soup', customText: 'x' }] }];
    const res = await PUT(new NextRequest('http://localhost/api/meals/data', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, revision: mealRevision(emptyData as never) }),
    }));
    expect(res.status).toBe(200);
    expect(vi.mocked(writeMealData).mock.calls[0][0]).toMatchObject({ plan: [{ customText: 'Tacos', courses: [{ kind: 'side', customText: 'Rice' }] }] });
  });
});
