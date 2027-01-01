import { describe, it, expect, vi, beforeEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { mockFetch, mockFetchError } from '@/test-utils';
import { migrateUp } from '@/lib/migrations';
import { validateLayoutExport } from '@/lib/layout-export';
import type { LayoutExport } from '@/types/layout-export';
import {
  getDisplayOrientation,
  loadTemplate,
  loadTemplateSketches,
  TEMPLATE_CATALOG,
  TEMPLATE_CATEGORIES,
} from '@/lib/templates';
import type { TemplateMeta } from '@/lib/templates';
import { getAllModuleDefinitions } from '@/lib/module-registry';
import { LOCALES } from '@/i18n/manifest';
import { lookupKey } from '@/i18n/fallback';
import type { Dictionary } from '@/i18n/types';
import { loadDict } from '@/i18n/__tests__/helpers/dict';
import editorWords from '@/translations/en-US/editor.json';

/** The editor dictionary of one locale, as the template picker reads it. */
function editorTranslator(locale: string) {
  const dict = loadDict(locale, 'editor') as Dictionary;
  return (key: string, vars?: Record<string, string | number>) => lookupKey(dict, key, vars, locale) ?? key;
}

// ---------------------------------------------------------------------------
// getDisplayOrientation
// ---------------------------------------------------------------------------
describe('getDisplayOrientation', () => {
  it('returns portrait when height > width', () => {
    expect(getDisplayOrientation(1080, 1920)).toBe('portrait');
  });

  it('returns landscape when width > height', () => {
    expect(getDisplayOrientation(1920, 1080)).toBe('landscape');
  });

  it('returns landscape when width === height', () => {
    // Code: width >= height → landscape
    expect(getDisplayOrientation(1080, 1080)).toBe('landscape');
  });

  it('handles very small dimensions', () => {
    expect(getDisplayOrientation(1, 2)).toBe('portrait');
    expect(getDisplayOrientation(2, 1)).toBe('landscape');
  });
});

// ---------------------------------------------------------------------------
// loadTemplate
// ---------------------------------------------------------------------------
describe('loadTemplate', () => {
  const template: TemplateMeta = {
    id: 'test-template',
    name: 'Test',
    category: 'Dashboard',
    portrait: 'test-portrait.json',
    landscape: 'test-landscape.json',
    screenCount: 1,
    moduleTypes: ['clock'],
  };

  const fakeLayoutExport = {
    _type: 'home-screens-layout',
    _version: 1,
    metadata: { name: 'Test', exportedAt: '2026-01-01', configVersion: 1, sourceDisplay: { width: 1080, height: 1920 }, screenCount: 1, moduleCount: 1 },
    visual: { rotationIntervalMs: 30000 },
    screens: [],
  };

  const t = (key: string) => `<${key}>`;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('selects portrait filename when orientation is portrait', async () => {
    mockFetch(fakeLayoutExport);

    await loadTemplate(template, 'portrait', t);

    expect(global.fetch).toHaveBeenCalledWith('/templates/test-portrait.json', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('selects landscape filename when orientation is landscape', async () => {
    mockFetch(fakeLayoutExport);

    await loadTemplate(template, 'landscape', t);

    expect(global.fetch).toHaveBeenCalledWith('/templates/test-landscape.json', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('returns the layout in the household\'s words', async () => {
    mockFetch(fakeLayoutExport);

    const result = await loadTemplate(template, 'portrait', t);

    expect(result).toEqual({
      ...fakeLayoutExport,
      metadata: {
        ...fakeLayoutExport.metadata,
        name: '<templatePicker.templates.test-template.name>',
        description: '<templatePicker.templates.test-template.description>',
      },
    });
  });

  it('throws on fetch failure with status code in message', async () => {
    mockFetchError(404);

    await expect(loadTemplate(template, 'portrait', t)).rejects.toThrow(
      'Failed to load template: 404',
    );
  });

  it('throws on fetch failure with 500 status', async () => {
    mockFetchError(500);

    await expect(loadTemplate(template, 'landscape', t)).rejects.toThrow(
      'Failed to load template: 500',
    );
  });
});

// ---------------------------------------------------------------------------
// TEMPLATE_CATALOG data integrity
// ---------------------------------------------------------------------------
describe('TEMPLATE_CATALOG data integrity', () => {
  // Build the set of valid module types from the registry (source of truth)
  const validModuleTypes = new Set<string>(
    getAllModuleDefinitions().map((d) => d.type),
  );

  // Build valid categories excluding 'All' (display-only filter, not a real category)
  const validCategories = new Set<string>(
    TEMPLATE_CATEGORIES.filter((c) => c !== 'All'),
  );

  it('has at least one template', () => {
    expect(TEMPLATE_CATALOG.length).toBeGreaterThan(0);
  });

  it('all template IDs are unique', () => {
    const ids = TEMPLATE_CATALOG.map((t) => t.id);
    const unique = new Set(ids);
    expect(unique.size).toBe(ids.length);
  });

  it('all templates have both portrait and landscape filenames', () => {
    for (const t of TEMPLATE_CATALOG) {
      expect(t.portrait, `${t.id}: missing portrait filename`).toBeTruthy();
      expect(t.landscape, `${t.id}: missing landscape filename`).toBeTruthy();
      expect(t.portrait, `${t.id}: portrait should end in .json`).toMatch(/\.json$/);
      expect(t.landscape, `${t.id}: landscape should end in .json`).toMatch(/\.json$/);
    }
  });

  it('all templates reference only valid ModuleType values', () => {
    for (const t of TEMPLATE_CATALOG) {
      for (const mt of t.moduleTypes) {
        expect(
          validModuleTypes.has(mt),
          `Template "${t.id}" references unknown module type "${mt}"`,
        ).toBe(true);
      }
    }
  });

  it('every template moduleTypes array is non-empty', () => {
    for (const t of TEMPLATE_CATALOG) {
      expect(
        t.moduleTypes.length,
        `Template "${t.id}" has no module types listed`,
      ).toBeGreaterThan(0);
    }
  });

  it('all template categories are in TEMPLATE_CATEGORIES', () => {
    for (const t of TEMPLATE_CATALOG) {
      expect(
        validCategories.has(t.category),
        `Template "${t.id}" has invalid category "${t.category}"`,
      ).toBe(true);
    }
  });

  it('screenCount is a positive integer for all templates', () => {
    for (const t of TEMPLATE_CATALOG) {
      expect(t.screenCount, `${t.id}: screenCount should be positive`).toBeGreaterThan(0);
      expect(Number.isInteger(t.screenCount), `${t.id}: screenCount should be an integer`).toBe(true);
    }
  });

  it('portrait and landscape filenames differ for every template', () => {
    for (const t of TEMPLATE_CATALOG) {
      expect(
        t.portrait,
        `Template "${t.id}" has identical portrait and landscape filenames`,
      ).not.toBe(t.landscape);
    }
  });

  it('all template names are non-empty strings', () => {
    for (const t of TEMPLATE_CATALOG) {
      expect(t.name.trim().length, `${t.id}: name should be non-empty`).toBeGreaterThan(0);
    }
  });

  it('every template has a name and a description in the editor dictionary', () => {
    const words = editorWords.templatePicker.templates as Record<string, { name?: string; description?: string }>;
    for (const t of TEMPLATE_CATALOG) {
      expect(words[t.id]?.name?.trim(), `${t.id}: templatePicker.templates.${t.id}.name`).toBeTruthy();
      expect(words[t.id]?.description?.trim(), `${t.id}: templatePicker.templates.${t.id}.description`).toBeTruthy();
    }
  });
});

// ---------------------------------------------------------------------------
// Bundled template files
// ---------------------------------------------------------------------------
describe('bundled template files', () => {
  const TEMPLATES_DIR = path.join(__dirname, '..', '..', '..', 'public', 'templates');

  async function readTemplate(filename: string): Promise<LayoutExport> {
    return JSON.parse(await fs.readFile(path.join(TEMPLATES_DIR, filename), 'utf-8'));
  }

  const files = TEMPLATE_CATALOG.flatMap((t) => [t.portrait, t.landscape]);

  it('every catalog entry points at a valid layout file', async () => {
    for (const filename of files) {
      const layout = await readTemplate(filename);
      const result = validateLayoutExport(layout);
      expect(result.errors, filename).toEqual([]);
    }
  });

  it('lists in the catalog exactly the module types each layout contains', async () => {
    // The palette filters and the picker card read `moduleTypes`, so a layout
    // edited without touching the catalog advertises the wrong contents.
    for (const template of TEMPLATE_CATALOG) {
      for (const filename of [template.portrait, template.landscape]) {
        const layout = await readTemplate(filename);
        const actual = new Set(layout.screens.flatMap((s) => s.modules.map((m) => m.type)));
        expect([...actual].sort(), filename).toEqual([...template.moduleTypes].sort());
      }
    }
  });

  it('offers a chore chart somewhere in the catalog', async () => {
    // An owner who follows onboarding to the end lands on a finished display.
    // With no template carrying one, the chore chart the product is built
    // around was reachable only by knowing to look for it in the palette.
    const withChores = TEMPLATE_CATALOG.filter((t) => t.moduleTypes.includes('chore-chart'));
    expect(withChores.map((t) => t.id)).toContain('family-dashboard');
  });

  it('every template already carries the current module shapes', async () => {
    // A template written for an older schema is migrated on import (see
    // importLayout), but the bundled files should not depend on that: a
    // migration that changes something here means a template fell behind.
    for (const filename of files) {
      const layout = await readTemplate(filename);
      const synthetic = { version: layout.metadata.configVersion, settings: {}, screens: layout.screens } as never;
      const { config } = migrateUp(synthetic);
      expect(config.screens, `${filename} is behind the current schema`).toEqual(layout.screens);
      expect(JSON.stringify(layout), `${filename} still uses the retired news feedUrl`).not.toContain('"feedUrl"');
    }
  });
});

// ---------------------------------------------------------------------------
// Template words: what a household reads of a template is in its language
// ---------------------------------------------------------------------------
describe('template words', () => {
  const TEMPLATES_DIR = path.join(__dirname, '..', '..', '..', 'public', 'templates');

  async function readTemplate(filename: string): Promise<LayoutExport> {
    return JSON.parse(await fs.readFile(path.join(TEMPLATES_DIR, filename), 'utf-8'));
  }

  const variants = TEMPLATE_CATALOG.flatMap((template) =>
    [template.portrait, template.landscape].map((filename) => ({ template, filename })),
  );

  /** A template file as the picker hands it to the import window, said with `t`. */
  async function picked(template: TemplateMeta, filename: string, t: (key: string) => string): Promise<LayoutExport> {
    mockFetch(await readTemplate(filename));
    return loadTemplate(template, filename === template.landscape ? 'landscape' : 'portrait', t);
  }

  /** Every string in a layout, with the path that leads to it. */
  function stringLeaves(value: unknown, at: string, out: Array<[string, string]> = []): Array<[string, string]> {
    if (typeof value === 'string') out.push([at, value]);
    else if (Array.isArray(value)) value.forEach((v, i) => stringLeaves(v, `${at}.${i}`, out));
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) stringLeaves(v, at ? `${at}.${k}` : k, out);
    }
    return out;
  }

  /** Settings whose values nobody reads as words: ids, colours, choices, addresses and dates. */
  const MACHINE_VALUE = [
    /^$/,
    /^[a-z0-9]+([-_][a-z0-9]+)*$/,
    /^#[0-9a-f]{3,8}$/i,
    /^rgba?\(/,
    /^https?:\/\//,
    /^\d{4}-\d{2}-\d{2}/,
  ];

  /** Settings that hold letters but are not words to translate, each with its reason. */
  const NOT_WORDS: Array<[RegExp, string]> = [
    [/\.config\.dateFormat$/, 'a date pattern the clock fills in the household\'s language'],
    [/\.config\.symbols$/, 'stock symbols'],
    [/\.config\.ids$/, 'coin ids the price service knows'],
    [/\.config\.feeds\.\d+\.label$/, 'the news source\'s own name'],
  ];

  it('leaves no word in any template untranslated', async () => {
    // Localized with a translator that marks what it said, every string left
    // unmarked must be a value nobody reads. A new greeting, note or title in
    // a template file fails here until its catalog entry lists it in `words`.
    const marked = (key: string) => `⟦${key}⟧`;
    const offenders: string[] = [];
    for (const { template, filename } of variants) {
      const layout = await picked(template, filename, marked);
      for (const [at, value] of stringLeaves(layout, '')) {
        if (value.startsWith('⟦')) continue;
        if (MACHINE_VALUE.some((r) => r.test(value))) continue;
        if (NOT_WORDS.some(([r]) => r.test(at))) continue;
        offenders.push(`${filename} ${at}: "${value}"`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('names only settings each template really has', async () => {
    // A word listed for a module the template no longer carries is a stale entry.
    for (const { template, filename } of variants) {
      const layout = await readTemplate(filename);
      const modules = layout.screens.flatMap((s) => s.modules);
      for (const word of template.words ?? []) {
        const owner = modules.find((m) => m.type === word.module);
        expect(owner, `${filename}: no ${word.module} module`).toBeTruthy();
        expect(typeof owner!.config[word.field], `${filename}: ${word.module}.${word.field}`).toBe('string');
      }
    }
  });

  it('is one screen per template, named after the template', async () => {
    for (const { filename } of variants) {
      expect((await readTemplate(filename)).screens, filename).toHaveLength(1);
    }
  });

  it.each(Object.keys(LOCALES))('says every template in %s', async (locale) => {
    const t = editorTranslator(locale);
    const dict = loadDict(locale, 'editor') as Dictionary;
    const say = (key: string) => {
      const value = lookupKey(dict, key, undefined, locale);
      expect(value?.trim(), `${locale} editor ${key}`).toBeTruthy();
      return value!;
    };
    for (const { template, filename } of variants) {
      const layout = await picked(template, filename, t);
      const base = `templatePicker.templates.${template.id}`;
      expect(layout.metadata.name, filename).toBe(say(`${base}.name`));
      expect(layout.metadata.description, filename).toBe(say(`${base}.description`));
      for (const screen of layout.screens) {
        expect(screen.name, filename).toBe(say(`${base}.name`));
        for (const word of template.words ?? []) {
          for (const m of screen.modules.filter((mod) => mod.type === word.module)) {
            expect(m.config[word.field], `${filename} ${word.module}.${word.field}`).toBe(say(word.key));
          }
        }
      }
    }
  });

  it('greets a German family as "Familie" on a screen called "Familien-Übersicht"', async () => {
    const template = TEMPLATE_CATALOG.find((t) => t.id === 'family-dashboard')!;
    const layout = await picked(template, template.portrait, editorTranslator('de-DE'));
    expect(layout.screens[0].name).toBe('Familien-Übersicht');
    expect(layout.screens[0].modules.find((m) => m.type === 'greeting')!.config.name).toBe('Familie');
  });

  it('changes nothing but the words', async () => {
    for (const { template, filename } of variants) {
      const original = await readTemplate(filename);
      mockFetch(original);
      const layout = await loadTemplate(template, filename === template.landscape ? 'landscape' : 'portrait', editorTranslator('fr-FR'));
      const written = new Set([
        'metadata.name', 'metadata.description',
        ...layout.screens.map((_, i) => `screens.${i}.name`),
      ]);
      layout.screens.forEach((screen, i) => screen.modules.forEach((m, j) => {
        for (const word of template.words ?? []) {
          if (word.module === m.type) written.add(`screens.${i}.modules.${j}.config.${word.field}`);
        }
      }));
      const before = new Map(stringLeaves(original, ''));
      for (const [at, value] of stringLeaves(layout, '')) {
        if (!written.has(at)) expect(value, `${filename} ${at}`).toBe(before.get(at));
      }
      expect(stringLeaves(layout, '').length, filename).toBe(before.size);
      // The fetched copy itself is left as it came.
      expect(JSON.stringify(original), filename).toBe(JSON.stringify(await readTemplate(filename)));
    }
  });
});

// ---------------------------------------------------------------------------
// loadTemplateSketches
// ---------------------------------------------------------------------------
describe('loadTemplateSketches', () => {
  const layoutFor = (file: string) => ({
    _type: 'home-screens-layout',
    _version: 1,
    metadata: { name: file, exportedAt: '2026-01-01', configVersion: 1, sourceDisplay: { width: 1080, height: 1920 }, screenCount: 1, moduleCount: 1 },
    visual: { rotationIntervalMs: 30000 },
    screens: [{ id: 's', name: file, backgroundImage: '', modules: [{ id: 'm', type: 'clock', position: { x: 1, y: 2 }, size: { w: 3, h: 4 }, zIndex: 0, config: {}, style: {} }] }],
  });

  /** Answer each template file by name; `answer` may return a response or throw. */
  function stubTemplateFiles(answer: (file: string) => { ok: boolean; status: number; json: () => Promise<unknown> }) {
    const spy = vi.fn(async (url: string) => answer(url.replace('/templates/', '')));
    vi.stubGlobal('fetch', spy);
    return spy;
  }
  const good = (file: string) => ({ ok: true, status: 200, json: async () => layoutFor(file) });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('pictures every template from the file for the screen shape asked for', async () => {
    const spy = stubTemplateFiles(good);

    const sketches = await loadTemplateSketches('landscape');

    expect(Object.keys(sketches).sort()).toEqual(TEMPLATE_CATALOG.map((t) => t.id).sort());
    expect(spy.mock.calls.map(([url]) => url).sort()).toEqual(TEMPLATE_CATALOG.map((t) => `/templates/${t.landscape}`).sort());
    expect(sketches[TEMPLATE_CATALOG[0].id]).toEqual({ width: 1080, height: 1920, boxes: [{ type: 'clock', x: 1, y: 2, w: 3, h: 4 }] });
  });

  it('reads the portrait files for a standing screen', async () => {
    const spy = stubTemplateFiles(good);
    await loadTemplateSketches('portrait');
    expect(spy.mock.calls.map(([url]) => url).sort()).toEqual(TEMPLATE_CATALOG.map((t) => `/templates/${t.portrait}`).sort());
  });

  it('leaves out a template whose file is missing, unreachable or not a layout, and still pictures the rest', async () => {
    const [missing, unreachable, garbled, notLayout, ...rest] = TEMPLATE_CATALOG;
    expect(rest.length).toBeGreaterThan(0);
    stubTemplateFiles((file) => {
      if (file === missing.portrait) return { ok: false, status: 404, json: async () => ({}) };
      if (file === unreachable.portrait) throw new TypeError('Failed to fetch');
      if (file === garbled.portrait) return { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } };
      if (file === notLayout.portrait) return { ok: true, status: 200, json: async () => ({ error: 'nope' }) };
      return good(file);
    });

    const sketches = await loadTemplateSketches('portrait');

    expect(Object.keys(sketches).sort()).toEqual(rest.map((t) => t.id).sort());
  });

  it('answers no pictures, and does not throw, when the hub cannot be reached at all', async () => {
    stubTemplateFiles(() => { throw new TypeError('Failed to fetch'); });
    await expect(loadTemplateSketches('portrait')).resolves.toEqual({});
  });

  it('draws the real bundled files with every box inside the template and of a type the catalog lists', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const raw = await fs.readFile(path.join(process.cwd(), 'public', url), 'utf-8');
      return { ok: true, status: 200, json: async () => JSON.parse(raw) };
    }));

    for (const orientation of ['portrait', 'landscape'] as const) {
      const sketches = await loadTemplateSketches(orientation);
      for (const template of TEMPLATE_CATALOG) {
        const sketch = sketches[template.id];
        const label = `${template.id} ${orientation}`;
        expect(sketch, label).toBeDefined();
        expect(sketch.boxes.length, label).toBeGreaterThan(0);
        expect(sketch.height > sketch.width ? 'portrait' : 'landscape', label).toBe(orientation);
        for (const box of sketch.boxes) {
          expect(template.moduleTypes, label).toContain(box.type);
          expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= sketch.width && box.y + box.h <= sketch.height, `${label} ${box.type}`).toBe(true);
        }
      }
    }
  });
});
