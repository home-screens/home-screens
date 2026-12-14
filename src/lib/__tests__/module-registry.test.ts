import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  MODULE_CATEGORIES,
  getModuleDefinition,
  getAllModuleDefinitions,
  getModulesByCategory,
  registerPluginModule,
  unregisterModule,
  resolveModuleLabel,
  setListedPluginNames,
  styleReachesModule,
  addedModuleSize,
  addsAtOrigin,
} from '@/lib/module-registry';
import type { ModuleDefinition } from '@/lib/module-registry';
import type { ModuleType, BuiltinModuleType } from '@/types/config';

const ALL_MODULE_TYPES: ModuleType[] = [
  'clock', 'calendar', 'weather',
  'countdown', 'dad-joke', 'text', 'image', 'video', 'quote', 'todo', 'notes',
  'sticky-note', 'greeting', 'news', 'stock-ticker', 'crypto',
  'word-of-day', 'history', 'moon-phase', 'sunrise-sunset',
  'photo-slideshow', 'qr-code', 'year-progress', 'traffic',
  'sports', 'air-quality', 'todoist', 'rain-map',
  'multi-month', 'garbage-day', 'standings', 'affirmations',
  'date', 'meal-planner', 'iframe', 'chore-chart',
  'fullscreen-calendar', 'fullscreen-chore-chart', 'fullscreen-meal-planner',
  'fullscreen-photo', 'fullscreen-weather', 'fullscreen-news', 'display-control', 'quick-timer', 'icon', 'shape', 'system-health',
  'timetable',
];

describe('MODULE_CATEGORIES', () => {
  it('contains exactly the 9 expected categories in order', () => {
    expect(MODULE_CATEGORIES).toEqual([
      'Full Screen',
      'Time & Date',
      'Weather & Environment',
      'News & Finance',
      'Knowledge & Fun',
      'Personal',
      'Health & Fitness',
      'Media & Display',
      'Travel',
    ]);
  });
});

describe('Registry completeness', () => {
  it('registers all 48 module types', () => {
    for (const type of ALL_MODULE_TYPES) {
      expect(getModuleDefinition(type as ModuleType), `Missing module: ${type}`).toBeDefined();
    }
  });

  it('every module has a non-empty label', () => {
    for (const def of getAllModuleDefinitions()) {
      expect(def.label.length, `${def.type} has empty label`).toBeGreaterThan(0);
    }
  });

  it('every module has a defaultSize with w and h > 0', () => {
    for (const def of getAllModuleDefinitions()) {
      expect(def.defaultSize.w, `${def.type} defaultSize.w`).toBeGreaterThan(0);
      expect(def.defaultSize.h, `${def.type} defaultSize.h`).toBeGreaterThan(0);
    }
  });

  it('every built-in module has a category that is one of the 8 valid categories', () => {
    const validCategories = new Set<string>(MODULE_CATEGORIES);
    for (const def of getAllModuleDefinitions()) {
      if (def.type.startsWith('plugin:')) continue; // plugins may use custom categories
      expect(validCategories.has(def.category), `${def.type} has invalid category: ${def.category}`).toBe(true);
    }
  });

  it('every module has an icon (Lucide component)', () => {
    for (const def of getAllModuleDefinitions()) {
      // Lucide icons are React forwardRef objects with a render function
      expect(def.icon, `${def.type} should have an icon`).toBeDefined();
      expect(def.icon, `${def.type} icon should not be null`).not.toBeNull();
    }
  });

  it('every module has a defaultConfig that is a plain object', () => {
    for (const def of getAllModuleDefinitions()) {
      expect(def.defaultConfig, `${def.type} defaultConfig`).toBeTypeOf('object');
      expect(def.defaultConfig, `${def.type} defaultConfig should not be null`).not.toBeNull();
    }
  });
});

describe('getModuleDefinition', () => {
  it('returns the correct definition for clock', () => {
    const def = getModuleDefinition('clock');
    expect(def).toBeDefined();
    expect(def!.type).toBe('clock');
    expect(def!.label).toBe('Clock');
    expect(def!.category).toBe('Time & Date');
  });

  it('returns the correct definition for calendar', () => {
    const def = getModuleDefinition('calendar');
    expect(def).toBeDefined();
    expect(def!.type).toBe('calendar');
    expect(def!.label).toBe('Calendar');
    expect(def!.category).toBe('Time & Date');
  });

  it('returns the correct definition for traffic', () => {
    const def = getModuleDefinition('traffic');
    expect(def).toBeDefined();
    expect(def!.type).toBe('traffic');
    expect(def!.label).toBe('Traffic / Commute');
    expect(def!.category).toBe('Travel');
  });

  it('returns the correct definition for air-quality', () => {
    const def = getModuleDefinition('air-quality');
    expect(def).toBeDefined();
    expect(def!.type).toBe('air-quality');
    expect(def!.label).toBe('Air Quality');
    expect(def!.category).toBe('Weather & Environment');
  });

  it('returns undefined for an unknown type', () => {
    const def = getModuleDefinition('nonexistent-widget' as ModuleType);
    expect(def).toBeUndefined();
  });

  describe('defaultConfig has expected keys', () => {
    it('clock has hourFormat, showSeconds, showDate, dateFormat, showWeekNumber, showDayOfYear', () => {
      const config = getModuleDefinition('clock')!.defaultConfig;
      expect(config).toHaveProperty('hourFormat');
      expect(config).toHaveProperty('showSeconds');
      expect(config).toHaveProperty('showDate');
      expect(config).toHaveProperty('dateFormat');
      expect(config).toHaveProperty('showWeekNumber');
      expect(config).toHaveProperty('showDayOfYear');
    });

    it('calendar has viewMode, daysToShow, showTime, showLocation, maxEvents, showWeekNumbers', () => {
      const config = getModuleDefinition('calendar')!.defaultConfig;
      expect(config).toHaveProperty('viewMode');
      expect(config).toHaveProperty('daysToShow');
      expect(config).toHaveProperty('showTime');
      expect(config).toHaveProperty('showLocation');
      expect(config).toHaveProperty('maxEvents');
      expect(config).toHaveProperty('showWeekNumbers');
    });

    it('traffic has routes array and refreshIntervalMs', () => {
      const config = getModuleDefinition('traffic')!.defaultConfig;
      expect(config).toHaveProperty('routes');
      expect(config).toHaveProperty('refreshIntervalMs');
      expect(Array.isArray(config.routes)).toBe(true);
    });

    it('fullscreen-calendar has todayHighlightStyle, eventOverlap, wrapEventTitles', () => {
      const config = getModuleDefinition('fullscreen-calendar')!.defaultConfig;
      expect(config).toHaveProperty('todayHighlightStyle', 'full');
      expect(config).toHaveProperty('eventOverlap', 'columns');
      expect(config).toHaveProperty('wrapEventTitles', false);
    });

    it('air-quality has showAQI, showPollutants, refreshIntervalMs', () => {
      const config = getModuleDefinition('air-quality')!.defaultConfig;
      expect(config).toHaveProperty('showAQI');
      expect(config).toHaveProperty('showPollutants');
      expect(config).toHaveProperty('refreshIntervalMs');
    });
  });
});

describe('getAllModuleDefinitions', () => {
  it('returns an array of length 48', () => {
    expect(getAllModuleDefinitions()).toHaveLength(48);
  });

  it('all items have required fields', () => {
    for (const def of getAllModuleDefinitions()) {
      expect(def).toHaveProperty('type');
      expect(def).toHaveProperty('label');
      expect(def).toHaveProperty('icon');
      expect(def).toHaveProperty('category');
      expect(def).toHaveProperty('defaultConfig');
      expect(def).toHaveProperty('defaultSize');
    }
  });

  it('returns unique module types (no duplicates)', () => {
    const types = getAllModuleDefinitions().map((d) => d.type);
    expect(new Set(types).size).toBe(types.length);
  });

  it('contains exactly the expected set of module types', () => {
    const types = new Set(getAllModuleDefinitions().map((d) => d.type));
    for (const expected of ALL_MODULE_TYPES) {
      expect(types.has(expected), `Missing: ${expected}`).toBe(true);
    }
    expect(types.size).toBe(ALL_MODULE_TYPES.length);
  });
});

describe('getModulesByCategory', () => {
  it('returns a Map with exactly 9 categories', () => {
    const grouped = getModulesByCategory();
    expect(grouped.size).toBe(9);
  });

  it('the Map keys match MODULE_CATEGORIES exactly', () => {
    const grouped = getModulesByCategory();
    const keys = Array.from(grouped.keys());
    expect(keys).toEqual(MODULE_CATEGORIES);
  });

  it('every category has at least 1 built-in module, except plugin-reserved ones', () => {
    // Health & Fitness ships empty on purpose: it exists for plugins (Strava,
    // Garmin) and the palette hides empty categories.
    const PLUGIN_RESERVED = new Set(['Health & Fitness']);
    const grouped = getModulesByCategory();
    for (const [cat, modules] of grouped) {
      if (PLUGIN_RESERVED.has(cat)) {
        expect(modules.length, `Category "${cat}" is plugin-reserved`).toBe(0);
        continue;
      }
      expect(modules.length, `Category "${cat}" is empty`).toBeGreaterThanOrEqual(1);
    }
  });

  it('Full Screen contains fullscreen-calendar, fullscreen-chore-chart, fullscreen-meal-planner, fullscreen-photo, fullscreen-weather, fullscreen-news', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Full Screen')!.map((d) => d.type);
    expect(types).toContain('fullscreen-calendar');
    expect(types).toContain('fullscreen-chore-chart');
    expect(types).toContain('fullscreen-meal-planner');
    expect(types).toContain('fullscreen-photo');
    expect(types).toContain('fullscreen-weather');
    expect(types).toContain('fullscreen-news');
    expect(types).toHaveLength(6);
  });

  it('Time & Date contains clock, calendar, countdown, year-progress', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Time & Date')!.map((d) => d.type);
    expect(types).toContain('clock');
    expect(types).toContain('calendar');
    expect(types).toContain('countdown');
    expect(types).toContain('year-progress');
  });

  it('Weather & Environment contains weather, moon-phase, sunrise-sunset, air-quality', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Weather & Environment')!.map((d) => d.type);
    expect(types).toContain('weather');
    expect(types).toContain('moon-phase');
    expect(types).toContain('sunrise-sunset');
    expect(types).toContain('air-quality');
  });

  it('News & Finance contains news, stock-ticker, crypto, sports', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('News & Finance')!.map((d) => d.type);
    expect(types).toContain('news');
    expect(types).toContain('stock-ticker');
    expect(types).toContain('crypto');
    expect(types).toContain('sports');
  });

  it('Knowledge & Fun contains dad-joke, quote, word-of-day, history', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Knowledge & Fun')!.map((d) => d.type);
    expect(types).toContain('dad-joke');
    expect(types).toContain('quote');
    expect(types).toContain('word-of-day');
    expect(types).toContain('history');
  });

  it('Personal contains todo, sticky-note, greeting, affirmations', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Personal')!.map((d) => d.type);
    expect(types).toContain('todo');
    expect(types).toContain('sticky-note');
    expect(types).toContain('greeting');
    expect(types).toContain('affirmations');
  });

  it('Media & Display contains text, image, photo-slideshow, qr-code', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Media & Display')!.map((d) => d.type);
    expect(types).toContain('text');
    expect(types).toContain('image');
    expect(types).toContain('photo-slideshow');
    expect(types).toContain('qr-code');
  });

  it('Travel contains traffic', () => {
    const grouped = getModulesByCategory();
    const types = grouped.get('Travel')!.map((d) => d.type);
    expect(types).toContain('traffic');
    expect(types).toHaveLength(1);
  });

  it('total modules across all categories equals 48 (no duplicates, no missing)', () => {
    const grouped = getModulesByCategory();
    let total = 0;
    const allTypes = new Set<string>();
    for (const modules of grouped.values()) {
      for (const mod of modules) {
        allTypes.add(mod.type);
        total++;
      }
    }
    expect(total).toBe(48);
    expect(allTypes.size).toBe(48);
  });
});

describe('Data correctness spot checks', () => {
  it('clock defaultConfig: hourFormat inherit, showSeconds true', () => {
    const config = getModuleDefinition('clock')!.defaultConfig;
    expect(config.hourFormat).toBe('inherit');
    expect(config.showSeconds).toBe(true);
    expect(config.showDate).toBe(true);
    // Empty: the date line follows the household language's own order.
    expect(config.dateFormat).toBe('');
    expect(config.showWeekNumber).toBe(false);
    expect(config.showDayOfYear).toBe(false);
  });

  it('calendar defaultConfig: viewMode daily, daysToShow 3', () => {
    const config = getModuleDefinition('calendar')!.defaultConfig;
    expect(config.viewMode).toBe('daily');
    expect(config.daysToShow).toBe(3);
    expect(config.showTime).toBe(true);
    expect(config.showLocation).toBe(false);
    expect(config.maxEvents).toBe(20);
    expect(config.showWeekNumbers).toBe(false);
  });

  it('news defaultConfig: BBC preset feed, refreshIntervalMs 300000', () => {
    const config = getModuleDefinition('news')!.defaultConfig;
    expect(config.feeds).toEqual([
      { id: 'default-bbc', url: 'https://feeds.bbci.co.uk/news/rss.xml', label: 'BBC News' },
    ]);
    expect('feedUrl' in config).toBe(false);
    expect(config.refreshIntervalMs).toBe(300000);
    expect(config.rotateIntervalMs).toBe(10000);
  });

  it('sports defaultConfig: leagues nba and nfl', () => {
    const config = getModuleDefinition('sports')!.defaultConfig;
    expect(config.leagues).toEqual(['nba', 'nfl']);
    expect(config.refreshIntervalMs).toBe(60000);
  });

  it('qr-code defaultConfig: fgColor white, bgColor transparent', () => {
    const config = getModuleDefinition('qr-code')!.defaultConfig;
    expect(config.mode).toBe('custom');
    expect(config.data).toBe('');
    expect(config.label).toBe('');
    expect(config.ssid).toBe('');
    expect(config.password).toBe('');
    expect(config.authType).toBe('WPA');
    expect(config.hiddenNetwork).toBe(false);
    expect(config.showPassword).toBe(true);
    expect(config.showNetworkName).toBe(true);
    expect(config.fgColor).toBe('#ffffff');
    expect(config.bgColor).toBe('transparent');
  });

  it('sticky-note defaultConfig: noteColor yellow', () => {
    const config = getModuleDefinition('sticky-note')!.defaultConfig;
    expect(config.content).toBe('Write something here');
    expect(config.noteColor).toBe('#fef08a');
  });

  it('year-progress defaultConfig: all bars enabled by default', () => {
    const config = getModuleDefinition('year-progress')!.defaultConfig;
    expect(config.showYear).toBe(true);
    expect(config.showMonth).toBe(true);
    expect(config.showWeek).toBe(true);
    expect(config.showDay).toBe(true);
    expect(config.showPercentage).toBe(true);
  });

  it('weather defaultConfig: view hourly, iconSet color, provider global, hoursToShow 8, daysToShow 5', () => {
    const config = getModuleDefinition('weather')!.defaultConfig;
    expect(config.view).toBe('hourly');
    expect(config.iconSet).toBe('color');
    expect(config.provider).toBe('global');
    expect(config.hoursToShow).toBe(8);
    expect(config.daysToShow).toBe(5);
    expect(config.showFeelsLike).toBe(true);
    expect(config.showHighLow).toBe(true);
    expect(config.showPrecipitation).toBe(true);
    expect(config.showPrecipAmount).toBe(false);
    expect(config.showHumidity).toBe(false);
    expect(config.showWind).toBe(false);
  });

  it('air-quality defaultConfig: AQI on, pollutants off, refresh follows FETCH_KEY_REGISTRY', () => {
    const config = getModuleDefinition('air-quality')!.defaultConfig;
    expect(config.showAQI).toBe(true);
    expect(config.showPollutants).toBe(false);
    // 5min: aligned with the air-quality server cache via FETCH_KEY_REGISTRY
    expect(config.refreshIntervalMs).toBe(300000);
  });
});

// ---------------------------------------------------------------------------
// Cross-wiring contract tests
//
// These verify that the 3 places a module must be registered stay in sync:
//   1. module-registry.ts  (the source of truth; also owns `defaultSize`,
//      which the TypeScript interface marks required so a missing size is
//      a compile error, not a runtime surprise)
//   2. module-components.ts (dynamic import map)
//   3. PropertyPanel.tsx    (CONFIG_SECTIONS)
// ---------------------------------------------------------------------------

/** Extract keys from a `const NAME ... = { key: ..., 'key': ... }` object in source. */
function extractKeysFromSource(filePath: string, anchor: string): string[] {
  const src = fs.readFileSync(filePath, 'utf-8');
  const idx = src.indexOf(anchor);
  if (idx === -1) return [];
  // Find the `= {` assignment after the anchor (skip type annotations, params, etc.)
  const assignIdx = src.indexOf('= {', idx);
  if (assignIdx === -1) return [];
  const braceStart = assignIdx + 2; // the `{`
  // Walk forward counting braces to find the matching close
  let depth = 0;
  let blockEnd = braceStart;
  for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    if (src[i] === '}') depth--;
    if (depth === 0) { blockEnd = i; break; }
  }
  const block = src.slice(braceStart, blockEnd + 1);
  const keys: string[] = [];
  // Match both 'key-name': and key: patterns at the top level
  for (const match of block.matchAll(/(?:'([^']+)'|"([^"]+)"|(\w[\w-]*))\s*:/g)) {
    keys.push(match[1] ?? match[2] ?? match[3]);
  }
  return keys;
}

const srcRoot = path.resolve(__dirname, '../..');

describe('Cross-wiring contract: every registered module is wired in all 4 places', () => {
  const builtinTypes = getAllModuleDefinitions()
    .map((d) => d.type)
    .filter((t) => !t.startsWith('plugin:')) as BuiltinModuleType[];

  const componentKeys = extractKeysFromSource(
    path.join(srcRoot, 'lib/module-components.ts'),
    'builtinComponentEntries',
  );

  const configSectionKeys = extractKeysFromSource(
    path.join(srcRoot, 'components/editor/PropertyPanel.tsx'),
    'CONFIG_SECTIONS',
  );

  it('every built-in module has a dynamic import in module-components.ts', () => {
    for (const type of builtinTypes) {
      expect(componentKeys, `${type} missing from builtinComponents`).toContain(type);
    }
  });

  it('module-components.ts has no extra entries beyond registered modules', () => {
    const registeredSet = new Set(builtinTypes);
    for (const key of componentKeys) {
      expect(registeredSet.has(key as BuiltinModuleType), `builtinComponents has unregistered key: ${key}`).toBe(true);
    }
  });

  it('every built-in module has a non-zero default size on its registry entry', () => {
    // `defaultSize` is required on the `ModuleDefinition` interface, so a
    // missing field is a compile error. This test just guards against
    // someone writing `{ w: 0, h: 0 }` by accident, which would silently
    // spawn zero-sized drops from the palette.
    for (const type of builtinTypes) {
      const def = getModuleDefinition(type)!;
      expect(def.defaultSize.w, `${type} has zero width`).toBeGreaterThan(0);
      expect(def.defaultSize.h, `${type} has zero height`).toBeGreaterThan(0);
    }
  });

  it('every built-in module has a CONFIG_SECTIONS entry in PropertyPanel.tsx', () => {
    for (const type of builtinTypes) {
      expect(configSectionKeys, `${type} missing from CONFIG_SECTIONS`).toContain(type);
    }
  });

  it('CONFIG_SECTIONS has no extra entries beyond registered modules', () => {
    const registeredSet = new Set(builtinTypes);
    for (const key of configSectionKeys) {
      expect(registeredSet.has(key as BuiltinModuleType), `CONFIG_SECTIONS has unregistered key: ${key}`).toBe(true);
    }
  });
});

describe('registerPluginModule: providesState namespacing', () => {
  const baseManifest = {
    id: 'MyPlugin',
    name: 'My Plugin',
    version: '1.0.0',
    moduleType: 'my-widget',
    category: 'Personal',
  } as unknown as import('@/types/plugins').PluginManifest;

  afterEach(() => {
    unregisterModule('plugin:my-widget' as ModuleType);
  });

  it('prefixes static providesState keys with the lowercased plugin namespace', () => {
    registerPluginModule({
      ...baseManifest,
      providesState: [{ key: 'door', label: 'Door', sampleValues: ['open'] }],
    });
    const def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(def.providesState).toEqual([
      { key: 'plugin:myplugin:door', label: 'Door', sampleValues: ['open'] },
    ]);
  });

  it('strips a pre-prefixed manifest key instead of double-prefixing', () => {
    registerPluginModule({
      ...baseManifest,
      providesState: [{ key: 'plugin:MyPlugin:door', label: 'Door' }],
    });
    const def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(def.providesState![0].key).toBe('plugin:myplugin:door');
  });

  it('drops malformed static entries and non-array providesState (dev-plugin path skips validateManifest)', () => {
    registerPluginModule({
      ...baseManifest,
      providesState: [
        { key: 'ok', label: 'OK' },
        { key: 42, label: 'bad key' },
        { label: 'missing key' },
        null,
      ] as unknown as import('@/lib/shared-state-types').ProvidedStateKey[],
    });
    let def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(def.providesState!.map((e) => e.key)).toEqual(['plugin:myplugin:ok']);

    registerPluginModule({
      ...baseManifest,
      providesState: 'door' as unknown as import('@/lib/shared-state-types').ProvidedStateKey[],
    });
    def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(def.providesState).toEqual([]);
  });

  it('leaves providesState undefined when the manifest omits it', () => {
    registerPluginModule(baseManifest);
    expect(getModuleDefinition('plugin:my-widget' as ModuleType)!.providesState).toBeUndefined();
  });

  it('records hasStateProvider true only when the runtime flag is passed', () => {
    registerPluginModule(baseManifest, { hasStateProvider: true });
    expect(getModuleDefinition('plugin:my-widget' as ModuleType)!.hasStateProvider).toBe(true);
  });

  it('defaults hasStateProvider to false when omitted', () => {
    registerPluginModule(baseManifest);
    expect(getModuleDefinition('plugin:my-widget' as ModuleType)!.hasStateProvider).toBe(false);
  });

  it('wraps deriveProvidedKeys to prefix and sanitize results', () => {
    registerPluginModule(baseManifest, {
      deriveProvidedKeys: (config) => [
        { key: `${config.entity}`, label: 'Derived' },
        { key: 'plugin:myplugin:already', label: 'Prefixed' },
        { key: 7, label: 'bad' },
      ] as unknown as import('@/lib/shared-state-types').ProvidedStateKey[],
    });
    const def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(def.deriveProvidedKeys!({ entity: 'door' })).toEqual([
      { key: 'plugin:myplugin:door', label: 'Derived' },
      { key: 'plugin:myplugin:already', label: 'Prefixed' },
    ]);
  });

  it('wrapped deriver returns [] for a non-array result', () => {
    registerPluginModule(baseManifest, {
      deriveProvidedKeys: (() => 'nope') as unknown as (
        config: Record<string, unknown>,
      ) => import('@/lib/shared-state-types').ProvidedStateKey[],
    });
    const def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(def.deriveProvidedKeys!({})).toEqual([]);
  });

  it('wrapped deriver propagates throws (caller catches third-party errors)', () => {
    registerPluginModule(baseManifest, {
      deriveProvidedKeys: () => { throw new Error('plugin bug'); },
    });
    const def = getModuleDefinition('plugin:my-widget' as ModuleType)!;
    expect(() => def.deriveProvidedKeys!({})).toThrow('plugin bug');
  });
});

describe('styleReachesModule', () => {
  it('is true for an ordinary card module', () => {
    expect(styleReachesModule(getModuleDefinition('clock'))).toBe(true);
  });

  it('is false for a module that fills the canvas', () => {
    expect(styleReachesModule(getModuleDefinition('fullscreen-calendar'))).toBe(false);
  });

  it('is false for a cardless module', () => {
    expect(styleReachesModule(getModuleDefinition('display-control'))).toBe(false);
  });

  it('stays true for a module that draws one card per item', () => {
    // `itemCards` means several cards, not no card: every card is handed the
    // same style, so the Style section and the Card Title control must keep
    // showing. The style E2E matrix picks its modules from this same answer,
    // so folding the flag in here would quietly drop one from the matrix.
    const def: Partial<ModuleDefinition> = { itemCards: true };
    expect(styleReachesModule(def)).toBe(true);
  });
});

describe('resolveModuleLabel', () => {
  const t = (key: string) => `translated:${key}`;

  it('translates built-in types through the registry dictionary key', () => {
    expect(resolveModuleLabel('clock', t)).toBe('translated:registry.types.clock');
  });

  it('keeps a registered plugin label verbatim', () => {
    registerPluginModule({
      id: 'acme',
      name: 'Acme Widget',
      version: '1.0.0',
      moduleType: 'acme-widget',
      category: 'Personal',
    } as unknown as import('@/types/plugins').PluginManifest);
    try {
      expect(resolveModuleLabel('plugin:acme-widget' as ModuleType, t)).toBe('Acme Widget');
    } finally {
      unregisterModule('plugin:acme-widget' as ModuleType);
    }
  });

  it("calls a plugin that did not load by the installed list's name for it", () => {
    // A plugin that will not start registers nothing, but the hub still read its manifest.
    setListedPluginNames(new Map([['plugin:tp-lan', 'Test LAN']]));
    try {
      expect(resolveModuleLabel('plugin:tp-lan' as ModuleType, t)).toBe('Test LAN');
    } finally {
      setListedPluginNames(new Map());
    }
  });

  it('falls back to the type, without its plugin: prefix, for anything unregistered and unnamed', () => {
    expect(resolveModuleLabel('plugin:acme:missing' as ModuleType, t)).toBe('acme:missing');
    expect(resolveModuleLabel('not-a-module' as ModuleType, t)).toBe('not-a-module');
  });
});

describe('addedModuleSize: the box a new module takes', () => {
  const portrait = { width: 1080, height: 1920 };
  const landscape = { width: 1920, height: 1080 };
  const manifest = {
    id: 'big', name: 'Big', version: '1.0.0', moduleType: 'big-widget', category: 'Personal',
    defaultSize: { w: 1080, h: 1920 },
  } as unknown as import('@/types/plugins').PluginManifest;

  afterEach(() => {
    unregisterModule('plugin:big-widget' as ModuleType);
  });

  it('keeps a default size that fits', () => {
    expect(addedModuleSize(getModuleDefinition('clock'), landscape)).toEqual(getModuleDefinition('clock')!.defaultSize);
  });

  it('shrinks a default bigger than the canvas, keeping its shape', () => {
    registerPluginModule(manifest);
    const def = getModuleDefinition('plugin:big-widget' as ModuleType);
    expect(addedModuleSize(def, portrait)).toEqual({ w: 1080, h: 1920 });
    expect(addedModuleSize(def, landscape)).toEqual({ w: 607, h: 1080 });
    expect(addsAtOrigin(def)).toBe(false);
  });

  it('gives a plugin that asks for it the whole canvas, in either orientation', () => {
    registerPluginModule({ ...manifest, fillsCanvasOnAdd: true });
    const def = getModuleDefinition('plugin:big-widget' as ModuleType)!;
    expect(def.fillsCanvasOnAdd).toBe(true);
    expect(addedModuleSize(def, landscape)).toEqual({ w: 1920, h: 1080 });
    expect(addedModuleSize(def, portrait)).toEqual({ w: 1080, h: 1920 });
    expect(addsAtOrigin(def)).toBe(true);
    // Still an ordinary module: Style reaches it, unlike fillsCanvas.
    expect(def.fillsCanvas).toBeUndefined();
    expect(styleReachesModule(def)).toBe(true);
  });

  it('ignores anything but a literal true from a manifest', () => {
    registerPluginModule({ ...manifest, fillsCanvasOnAdd: 'yes' as unknown as boolean });
    expect(getModuleDefinition('plugin:big-widget' as ModuleType)!.fillsCanvasOnAdd).toBe(false);
  });
});
