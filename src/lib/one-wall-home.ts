import type { DisplayNode, DisplayNodeSettings, GlobalSettings, ScreenConfiguration } from '@/types/config';
import { filterConfigForDisplay, isMainDisplay, isScreenEmpty } from '@/lib/display-filter';
import { buildBootstrapMain } from '@/lib/editor-multi-display';
import { DISPLAY_NODE_SETTINGS_KEYS } from '@/lib/display-override-fields';
import { stableStringify } from '@/lib/stable-stringify';

/**
 * Whether the editor speaks to this home as a home with one wall: it has no
 * displays of its own yet. Settings then has no Defaults / Per display split,
 * the Screen page is "Settings > Screen" with the wall's size on it, and the
 * toolbar's "Saved" says the wall picks the change up.
 *
 * A list holding only the main display (a second display added and deleted
 * again) is not that home. Main display still owns its own screens, size and
 * whatever it overrides, and its own page under Per display is the only
 * place to change them, so every page keeps naming it and the split stays,
 * the same for one display as for five. Every place that words a page for
 * one wall or several asks this, so no two of them can disagree.
 */
export function isOneWallHome(displays: readonly DisplayNode[] | null | undefined): boolean {
  return !displays || displays.length === 0;
}

/**
 * Whether this home can go back to being a home with one wall: its list
 * holds the main display and nothing else. While another display exists it
 * has screens of its own that going back would throw away, so each is
 * deleted first, with its own question.
 */
export function canGoBackToOneWall(displays: readonly DisplayNode[] | null | undefined): boolean {
  return !!displays && displays.length === 1 && isMainDisplay(displays[0].id);
}

/**
 * Whether the main display runs on a setting of its own that differs from
 * the shared one, so going back changes what the shared pages say. Its
 * screens, size and rotation are not counted: those always come along.
 */
export function mainDisplayHasOwnSettings(config: ScreenConfiguration): boolean {
  if (!canGoBackToOneWall(config.displays)) return false;
  const own = config.displays![0].settings;
  if (!own) return false;
  const shared: DisplayNodeSettings = config.settings;
  return DISPLAY_NODE_SETTINGS_KEYS.some((key) =>
    key !== 'displayWidth' && key !== 'displayHeight' && key !== 'displayTransform'
    && key in own && stableStringify(own[key]) !== stableStringify(shared[key]));
}

/**
 * What going back does to the home's screens, for the question before it.
 *
 * - `main`: the main display's screens stay. `older` counts the ones the home
 *   had before it had displays, when none of them is among the main display's:
 *   nothing shows them any more, and going back drops them. The usual home has
 *   none, since its main display began with those very screens.
 * - `home`: the main display has no screens, and the ones the home had before
 *   come back.
 */
export function screensAfterGoingBack(config: ScreenConfiguration): { from: 'main' | 'home'; count: number; older: number } {
  const main = config.displays?.[0]?.screens ?? [];
  if (main.length === 0 && config.screens.length > 0) return { from: 'home', count: config.screens.length, older: 0 };
  const kept = new Set(main.map((s) => s.id));
  const older = config.screens.some((s) => kept.has(s.id)) ? [] : config.screens.filter((s) => !isScreenEmpty(s));
  return { from: 'main', count: main.length, older: older.length };
}

/**
 * The main display going back turns into the home. One with no screens would
 * leave a home without any, so the home's own come back in its place, with the
 * profiles, rules, size and rotation that belong to them. What it had set for
 * itself otherwise stays.
 */
function mainToKeep(config: ScreenConfiguration): DisplayNode {
  const main = config.displays![0];
  if (screensAfterGoingBack(config).from === 'main') return main;
  const before = buildBootstrapMain(config, main.name);
  const { displayWidth: _w, displayHeight: _h, displayTransform: _t, ...own } = main.settings ?? {};
  return {
    ...before,
    settings: own,
    ...(main.touchMatrix ? { touchMatrix: main.touchMatrix } : {}),
    ...(main.newCardsTouchOff !== undefined ? { newCardsTouchOff: main.newCardsTouchOff } : {}),
  };
}

/**
 * The config of a home with one wall that shows what the main display shows
 * now: the reverse of the step that made a main display when the first
 * display was added. The main display's screens, profiles and rules become
 * the home's, and what it runs on (the shared settings with its own on top,
 * read through the same `filterConfigForDisplay` its wall uses) becomes the
 * settings. A main display with no screens gives the home back the ones it
 * had before (`mainToKeep`). Returns the config unchanged when the home cannot
 * go back.
 */
export function backToOneWall(config: ScreenConfiguration): ScreenConfiguration {
  if (!canGoBackToOneWall(config.displays)) return config;
  const main = mainToKeep(config);
  const view = filterConfigForDisplay({ ...config, displays: [main] }, main.id);
  if (!view) return config;

  const settings: GlobalSettings = { ...view.settings };
  // With a displays list the hub's touch line-up is the main display's, set
  // or not, and the shared one is no longer read (`resolveHubPanel`).
  if (main.touchMatrix) settings.touchMatrix = main.touchMatrix;
  else delete settings.touchMatrix;
  if (main.newCardsTouchOff !== undefined) settings.newCardsTouchOff = main.newCardsTouchOff;
  if (settings.activeProfile === undefined) delete settings.activeProfile;

  const next: ScreenConfiguration = { ...config, settings, screens: view.screens };
  delete next.displays;
  if (view.profiles) next.profiles = view.profiles;
  else delete next.profiles;
  if (view.rules && view.rules.length > 0) next.rules = view.rules;
  else delete next.rules;
  return next;
}
