import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import {
  SETTINGS_FIELD_INDEX,
  isSettingsFieldReachable,
  settingsFieldSearchText,
  normalizeSettingsSearch,
  type SettingsFieldVisibilityContext,
} from '@/lib/settings-search-index';
import { DEFAULT_PAGE_IDS, validPanelFor, type DefaultPageId } from '@/lib/settings-route';
import { WEATHER_PROVIDERS } from '@/components/editor/settings/weather/providers';
import { FORM_DEFAULTS } from '@/lib/settings-form';

/**
 * `SETTINGS_FIELD_INDEX` links a search result to a DOM element by matching
 * `fieldId` against a `data-field-id` attribute at runtime. Both sides are
 * free strings with no compile-time relationship, so a rename on either side
 * produces a search result that navigates, polls for three seconds, and gives
 * up with no feedback, the same dead end as an unreachable field, from a
 * different cause. Nothing caught that, and this list churned twice during the
 * settings reorganization.
 *
 * These scan the component sources rather than rendering every settings page:
 * the pages fetch their own data and gate large parts of their markup, so a
 * render-based check would need extensive mocking and would still only cover
 * whichever branch the mocks happened to select. The attribute is what the
 * runtime looks for, so the attribute is what gets asserted.
 */

const COMPONENTS_DIR = path.join(process.cwd(), 'src', 'components');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__') continue;
      out.push(...walk(full));
    } else if (full.endsWith('.tsx') || full.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** Every `fieldId={`prefix.${…}`}` template site found in the components. */
const templateAnchorSites: { file: string; prefix: string }[] = [];

/**
 * Every field id the components can produce.
 *
 * Three shapes exist:
 *   1. the attribute written literally,
 *   2. a `fieldId="..."` prop threaded into a wrapper that renders
 *      `data-field-id={fieldId}`,
 *   3. a template literal built from a data source (today only the weather
 *      provider cards).
 *
 * The template case is expanded from its REAL source list rather than matched
 * by prefix, so a typo'd or removed provider id still fails.
 */
const anchoredFieldIds: Set<string> = (() => {
  const ids = new Set<string>();
  for (const file of walk(COMPONENTS_DIR)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/data-field-id="([^"]+)"/g)) ids.add(m[1]);
    for (const m of src.matchAll(/\bfieldId="([^"]+)"/g)) ids.add(m[1]);
    for (const m of src.matchAll(/\bfieldId=\{`([^`$]*)\$\{/g)) {
      templateAnchorSites.push({ file: path.relative(process.cwd(), file), prefix: m[1] });
    }
  }
  for (const provider of WEATHER_PROVIDERS) {
    ids.add(`weather.provider.${provider.id}`);
  }
  return ids;
})();

/**
 * The other direction, for the Settings pages only (module panels carry
 * anchors too, and those belong in no settings index): an anchor on a
 * Settings page with no index row is a field search can never find. Some
 * are meant that way; each of those is named here with why, so a new anchor
 * has to be either indexed or argued for.
 */
const SETTINGS_DIR = path.join(COMPONENTS_DIR, 'editor', 'settings');

const UNINDEXED_SETTINGS_ANCHORS: Record<string, string> = {
  'data.autoBackup': 'the whole Automatic backups card, which the backup reminder links to; search lands on data.autoBackupEnabled inside it',
  'data.autoBackupEvery': 'only drawn once automatic backups are on; found through data.autoBackupEnabled',
  'data.autoBackupTime': 'only drawn once automatic backups are on; found through data.autoBackupEnabled',
  'data.autoBackupKeep': 'only drawn once automatic backups are on; found through data.autoBackupEnabled',
  'data.autoBackupPictures': 'only drawn once automatic backups are on and the library holds pictures',
  'data.autoBackupNow': 'only drawn once automatic backups are on; found through data.autoBackupEnabled',
  'data.autoBackupKeys': 'a part of the Automatic backups card, anchored for the saved flash',
  'data.autoBackupFolder': 'a part of the Automatic backups card, anchored for the saved flash',
  'data.autoBackupLink': 'a part of the Automatic backups card, anchored for the saved flash',
  'data.autoBackupCopies': 'a part of the Automatic backups card, anchored for the saved flash',
  'remoteAccess.backupStorage': 'only drawn for a linked home with a subscription; anchored for the way back from Backups & data',
  'data.plusBackups': 'only drawn for a home with Home Screens Plus; a search result must not show the name to a home without it',
  'data.plusBackupsGet': 'only drawn for a home with Home Screens Plus; found through data.fullBackupRestore beside it',
  'system.autoUpdateTime': 'only drawn once automatic updates are on; found through system.autoUpdate',
  'security.advancedNetwork': 'a fold around the address list, only drawn with a password set; its switches are indexed themselves',
};

const settingsAnchorIds: Set<string> = (() => {
  const ids = new Set<string>();
  for (const file of walk(SETTINGS_DIR)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/data-field-id="([^"]+)"/g)) ids.add(m[1]);
    for (const m of src.matchAll(/\bfieldId="([^"]+)"/g)) ids.add(m[1]);
  }
  // The two hooks that look an anchor up build a selector around the same
  // attribute; that is a lookup, not an anchor.
  for (const id of ids) if (id.includes('${')) ids.delete(id);
  return ids;
})();

describe('anchors on the Settings pages', () => {
  const indexed = new Set(SETTINGS_FIELD_INDEX.map((f) => f.fieldId));

  it('are each in the search index or exempt with a reason', () => {
    const unaccounted = [...settingsAnchorIds].filter(
      (id) => !indexed.has(id) && !(id in UNINDEXED_SETTINGS_ANCHORS),
    );
    expect(unaccounted).toEqual([]);
  });

  it('exempts nothing that is indexed or gone', () => {
    const stale = Object.keys(UNINDEXED_SETTINGS_ANCHORS).filter(
      (id) => indexed.has(id) || !settingsAnchorIds.has(id),
    );
    expect(stale).toEqual([]);
  });
});

describe('SETTINGS_FIELD_INDEX anchors', () => {
  it('finds at least as many anchors in the components as the index declares', () => {
    // Guards the scan itself: a refactor that changed how the attribute is
    // written would otherwise make every assertion below vacuously pass by
    // finding nothing at all.
    expect(anchoredFieldIds.size).toBeGreaterThanOrEqual(SETTINGS_FIELD_INDEX.length);
  });

  it.each(SETTINGS_FIELD_INDEX.map((f) => [f.fieldId, f] as const))(
    '%s resolves to a data-field-id anchor in a component',
    (fieldId) => {
      expect(anchoredFieldIds.has(fieldId)).toBe(true);
    },
  );

  it('has exactly the template-built anchor sites this test knows how to expand', () => {
    // The scan can only expand a template whose source list it imports. A new
    // dynamic anchor site would otherwise be invisible to the check above, so
    // fail loudly here and force whoever adds one to teach the test about it.
    expect(templateAnchorSites.map((s) => s.prefix).sort()).toEqual(['weather.provider.']);
  });

  it('declares a live page id for every entry', () => {
    const livePages = new Set<string>(DEFAULT_PAGE_IDS);
    for (const entry of SETTINGS_FIELD_INDEX) {
      expect(livePages.has(entry.pageId)).toBe(true);
    }
  });

  it('declares a panel that its page actually renders, or none at all', () => {
    for (const entry of SETTINGS_FIELD_INDEX) {
      if (!entry.panel) continue;
      // A panel the destination page does not own would be dropped by the
      // route canonicalizer, landing the search result on the default tab.
      expect(validPanelFor(entry.pageId as DefaultPageId, entry.panel)).toBe(entry.panel);
    }
  });

  it('has no duplicate field ids', () => {
    const seen = new Set<string>();
    for (const entry of SETTINGS_FIELD_INDEX) {
      expect(seen.has(entry.fieldId), `duplicate ${entry.fieldId}`).toBe(false);
      seen.add(entry.fieldId);
    }
  });
});

describe('conditionally-rendered field gating', () => {
  const DEFAULT_INSTALL: SettingsFieldVisibilityContext = {
    advancedMode: false,
    isMultiDisplay: false,
    profileCount: 0,
    transitionEffect: 'fade',
    dotDefaultsInUse: true,
    rotationOn: true,
    selfUpdate: true,
    restartDevice: true, systemUpdates: true,
    systemSettings: true,
    hubScreen: true,
    remoteAccess: false,
    offer: null,
  };

  it('offers the rotation switch always and the interval only while rotation is on', () => {
    const toggle = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'display.rotateAutomatically')!;
    const interval = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'display.rotationInterval')!;
    expect(isSettingsFieldReachable(toggle, DEFAULT_INSTALL)).toBe(true);
    expect(isSettingsFieldReachable(toggle, { ...DEFAULT_INSTALL, rotationOn: false })).toBe(true);
    expect(isSettingsFieldReachable(interval, DEFAULT_INSTALL)).toBe(true);
    // AppearanceCard unmounts the slider row when the switch is off, so a hit
    // there would lead nowhere.
    expect(isSettingsFieldReachable(interval, { ...DEFAULT_INSTALL, rotationOn: false })).toBe(false);
  });

  it('keeps the update choice reachable without advanced mode', () => {
    // Which builds to be offered is a user decision, not a developer control,
    // so it never hid behind "Show advanced options" once it grew three options.
    const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'system.updateChannel')!;
    expect(entry).toBeDefined();
    expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(true);
  });

  it('hides canvas geometry fields on a multi-display install', () => {
    // In multi-display mode each DisplayNode owns its own geometry, so the
    // global fields are not rendered on the Screen page at all.
    for (const fieldId of ['display.canvasOrientation', 'display.canvasResolution', 'display.canvasFlip']) {
      const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === fieldId)!;
      expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(true);
      expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, isMultiDisplay: true })).toBe(false);
    }
  });

  it('hides the active-profile picker until a profile exists', () => {
    const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'profiles.activeProfile')!;
    expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(false);
    expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, profileCount: 2 })).toBe(true);
  });

  it('hides transition duration when no transition is selected', () => {
    const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'display.transitionDuration')!;
    expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(true);
    expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, transitionEffect: 'none' })).toBe(false);
  });

  it('keeps transition duration reachable when the setting is unset', () => {
    // `transitionEffect` is optional in GlobalSettings, and the page resolves an
    // unset value through FORM_DEFAULTS ('fade'), so the field DOES render.
    // A caller defaulting it to 'none' instead would hide a visible field from
    // search, which is the same dead end this gating exists to prevent, only
    // inverted and harder to notice.
    const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'display.transitionDuration')!;
    const asPageResolvesIt = FORM_DEFAULTS.display.transitionEffect;
    expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, transitionEffect: asPageResolvesIt })).toBe(true);
  });

  it('resolves an unset transitionEffect to something that renders the field', () => {
    // Pins the shared assumption itself: if FORM_DEFAULTS ever changed to
    // 'none', the gate above would start hiding a field the page still shows.
    expect(FORM_DEFAULTS.display.transitionEffect).not.toBe('none');
  });

  it('hides the pause and progress-line defaults while no wall draws the dots', () => {
    // Both live on the dots, so the Screen page stops rendering them.
    for (const fieldId of ['display.pauseEnabled', 'display.showRotationProgress']) {
      const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === fieldId)!;
      expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(true);
      expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, dotDefaultsInUse: false })).toBe(false);
    }
    const dots = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'display.showPaginationDots')!;
    expect(isSettingsFieldReachable(dots, { ...DEFAULT_INSTALL, dotDefaultsInUse: false })).toBe(true);
  });

  it('finds automatic updates only where the page shows them, with advanced options on', () => {
    const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'system.autoUpdate')!;
    expect(entry).toBeDefined();
    expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(false);
    expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, advancedMode: true })).toBe(true);
  });

  it('resolves unset screen dots to shown, as the page does', () => {
    expect(FORM_DEFAULTS.display.showPaginationDots).toBe(true);
  });

  it('leaves unconditional fields reachable in every context', () => {
    const entry = SETTINGS_FIELD_INDEX.find((f) => f.fieldId === 'location.timezone')!;
    expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL)).toBe(true);
    expect(
      isSettingsFieldReachable(entry, {
        advancedMode: true, isMultiDisplay: true, profileCount: 5, transitionEffect: 'none', dotDefaultsInUse: false, rotationOn: false,
        selfUpdate: false, restartDevice: false, systemUpdates: false, systemSettings: false, hubScreen: false, remoteAccess: false, offer: null,
      }),
    ).toBe(true);
  });

  it('offers nothing on the Remote access page unless the hub offers remote access', () => {
    const onPage = SETTINGS_FIELD_INDEX.filter((f) => f.pageId === 'remoteAccess');
    expect(onPage.length).toBeGreaterThan(0);
    for (const entry of onPage) {
      expect(isSettingsFieldReachable(entry, DEFAULT_INSTALL), entry.fieldId).toBe(false);
      expect(isSettingsFieldReachable(entry, { ...DEFAULT_INSTALL, remoteAccess: true }), entry.fieldId).toBe(true);
    }
  });

  it('leaves out what a Docker hub cannot do to its own computer', () => {
    const DOCKER = { ...DEFAULT_INSTALL, advancedMode: true, selfUpdate: false, restartDevice: false, systemUpdates: false, systemSettings: false, hubScreen: false };
    const reachable = (fieldId: string, ctx: SettingsFieldVisibilityContext) =>
      isSettingsFieldReachable(SETTINGS_FIELD_INDEX.find((f) => f.fieldId === fieldId)!, ctx);
    const hidden = [
      'system.updateChannel', 'system.autoUpdate', 'system.rollback', 'system.rebootSystem',
      'network.hostname', 'network.hiddenNetworkConnect', 'display.canvasFlip', 'display.touchAlignment',
    ];
    for (const fieldId of hidden) {
      expect(reachable(fieldId, { ...DEFAULT_INSTALL, advancedMode: true }), fieldId).toBe(true);
      expect(reachable(fieldId, DOCKER), fieldId).toBe(false);
    }
    // Restarting Home Screens still works there, and so does checking for updates.
    expect(reachable('system.restartService', DOCKER)).toBe(true);
    expect(reachable('system.checkForUpdates', DOCKER)).toBe(true);
  });
});

/**
 * Search compared the field's label and nothing else, so the words printed on
 * the control itself found nothing: "24 hour" is written on the time-format
 * option, "metric" on the units option, and both returned "No settings found"
 * while the setting sat one click away.
 */
describe('what the search text covers', () => {
  const dict = JSON.parse(
    readFileSync(path.join(process.cwd(), 'src', 'translations', 'en-US', 'editor.json'), 'utf-8'),
  ) as Record<string, unknown>;

  /** The real translator: resolves a dotted key against the en-US dictionary. */
  const t = (key: string): string => {
    let cur: unknown = dict;
    for (const part of key.split('.')) {
      if (typeof cur !== 'object' || cur === null) return key;
      cur = (cur as Record<string, unknown>)[part];
    }
    return typeof cur === 'string' ? cur : key;
  };

  const find = (query: string) =>
    SETTINGS_FIELD_INDEX.filter((f) =>
      settingsFieldSearchText(f, t).includes(normalizeSettingsSearch(query)),
    ).map((f) => f.fieldId);

  it.each([
    ['24 hour', 'location.timeFormat'],
    ['24-hour', 'location.timeFormat'],
    ['clock', 'location.timeFormat'],
    ['metric', 'weather.units'],
    ['celsius', 'weather.units'],
    ['fahrenheit', 'weather.units'],
    ['time zone', 'location.timezone'],
    ['timezone', 'location.timezone'],
    ['Time Zone', 'location.timezone'],
    ['clock', 'location.timezone'],
    ['calendar color', 'calendar.calendarOverrides'],
    ['calendar colour', 'calendar.calendarOverrides'],
    ['rename calendar', 'calendar.calendarOverrides'],
    ['landscape', 'display.canvasOrientation'],
    ['sideways', 'display.canvasOrientation'],
    ['how long', 'display.rotationInterval'],
    ['turn off at night', 'sleep.sleepScheduleEnabled'],
    ['photos', 'media.library'],
    ['wallpaper', 'media.library'],
    ['weekend', 'profiles.list'],
  ])('finds %s', (query, fieldId) => {
    expect(find(query)).toContain(fieldId);
  });

  it('still matches on the label alone', () => {
    expect(find('password')).toContain('security.changePassword');
    expect(find('rotation')).toContain('display.rotationInterval');
  });

  it('resolves every keyword key it carries', () => {
    // A mistyped key would otherwise make the key itself searchable, so
    // "settings" would match half the index.
    const unresolved: string[] = [];
    for (const entry of SETTINGS_FIELD_INDEX) {
      for (const key of entry.keywordKeys ?? []) {
        if (t(key) === key) unresolved.push(`${entry.fieldId}: ${key}`);
      }
    }
    expect(unresolved).toEqual([]);
  });
});
