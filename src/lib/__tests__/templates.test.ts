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
  TEMPLATE_CATALOG,
  TEMPLATE_CATEGORIES,
} from '@/lib/templates';
import type { TemplateMeta } from '@/lib/templates';
import { getAllModuleDefinitions } from '@/lib/module-registry';
import editorWords from '@/translations/en-US/editor.json';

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

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('selects portrait filename when orientation is portrait', async () => {
    mockFetch(fakeLayoutExport);

    await loadTemplate(template, 'portrait');

    expect(global.fetch).toHaveBeenCalledWith('/templates/test-portrait.json', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('selects landscape filename when orientation is landscape', async () => {
    mockFetch(fakeLayoutExport);

    await loadTemplate(template, 'landscape');

    expect(global.fetch).toHaveBeenCalledWith('/templates/test-landscape.json', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('returns parsed JSON on success', async () => {
    mockFetch(fakeLayoutExport);

    const result = await loadTemplate(template, 'portrait');

    expect(result).toEqual(fakeLayoutExport);
  });

  it('throws on fetch failure with status code in message', async () => {
    mockFetchError(404);

    await expect(loadTemplate(template, 'portrait')).rejects.toThrow(
      'Failed to load template: 404',
    );
  });

  it('throws on fetch failure with 500 status', async () => {
    mockFetchError(500);

    await expect(loadTemplate(template, 'landscape')).rejects.toThrow(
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
