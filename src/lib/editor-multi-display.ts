import type {
  ScreenConfiguration,
  ModuleInstance,
  Screen,
  Profile,
  DisplayNode,
  DisplayRule,
} from '@/types/config';
import { DEFAULT_DISPLAY_WIDTH, DEFAULT_DISPLAY_HEIGHT } from '@/lib/constants';
import {
  MAIN_DISPLAY_ID,
  orientDimensions,
  getDisplayScreens,
  isMainDisplay,
} from '@/lib/display-filter';
import { fillCanvas } from '@/lib/module-utils';

/**
 * Returns the screens the editor is currently operating on. In
 * single-display mode (no `selectedDisplayId`) this is `config.screens`.
 * In multi-display mode it delegates to `getDisplayScreens` (the same
 * helper `filterConfigForDisplay` uses server-side) so the editor's
 * active view and the rotator's rendered view can never disagree about
 * what "this display's screens" means.
 */
export function getActiveScreens(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
): Screen[] {
  if (!selectedDisplayId) return config.screens;
  const display = config.displays?.find((d) => d.id === selectedDisplayId);
  if (!display) return config.screens;
  return getDisplayScreens(display);
}

/**
 * The name of the display being edited, when the home has others: a change to
 * "every screen" says whose screens it means. Undefined with a single display.
 */
export function editedDisplayName(
  config: ScreenConfiguration | null,
  selectedDisplayId: string | null,
): string | undefined {
  const displays = config?.displays ?? [];
  return displays.length > 1 ? displays.find((d) => d.id === selectedDisplayId)?.name : undefined;
}

/**
 * Returns a new `ScreenConfiguration` with the active screens replaced.
 * Sibling displays and the single-display pool are untouched.
 */
export function withActiveScreens(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  screens: Screen[],
): ScreenConfiguration {
  if (!selectedDisplayId) return { ...config, screens };
  const displays = config.displays;
  if (!displays) return { ...config, screens };
  const idx = displays.findIndex((d) => d.id === selectedDisplayId);
  if (idx === -1) return { ...config, screens };
  const nextDisplays = [...displays];
  nextDisplays[idx] = { ...nextDisplays[idx], screens };
  return { ...config, displays: nextDisplays };
}

/**
 * Returns the effective canvas dimensions for the editor. Per-display
 * dimensions win over global; this is what every editor component should
 * consume instead of reading `config.settings.displayWidth` directly.
 *
 * A rotation (`displayTransform`) DECLARED by the same scope as the
 * dimensions is authoritative for orientation: the canvas long edge goes
 * along the landscape axis when transform is `normal`/`180`, and along the
 * portrait axis when transform is `90`/`270`, so "1440 × 2560 + Normal
 * (landscape)" produces a 2560 × 1440 landscape canvas rather than a
 * portrait one whose shape contradicts its rotation label. A display with
 * its own dimensions but only an INHERITED transform keeps them as typed:
 * the global transform describes the hub's panel, not this one. Mirrors
 * `filterConfigForDisplay` exactly: the editor canvas and the live display
 * must never disagree.
 */
export function getActiveDimensions(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
): { width: number; height: number } {
  let rawWidth: number;
  let rawHeight: number;
  let transform: 'normal' | '90' | '180' | '270' | undefined;
  let transformGoverns = true;

  const display = selectedDisplayId
    ? config.displays?.find((d) => d.id === selectedDisplayId)
    : undefined;
  if (display) {
    rawWidth = display.displayWidth ?? config.settings.displayWidth ?? DEFAULT_DISPLAY_WIDTH;
    rawHeight = display.displayHeight ?? config.settings.displayHeight ?? DEFAULT_DISPLAY_HEIGHT;
    transform = display.displayTransform ?? config.settings.displayTransform;
    const ownsTransform =
      display.displayTransform != null || display.settings?.displayTransform != null;
    const ownsDimensions = display.displayWidth != null || display.displayHeight != null;
    transformGoverns = ownsTransform || !ownsDimensions;
  } else {
    rawWidth = config.settings.displayWidth || DEFAULT_DISPLAY_WIDTH;
    rawHeight = config.settings.displayHeight || DEFAULT_DISPLAY_HEIGHT;
    transform = config.settings.displayTransform;
  }

  return transformGoverns
    ? orientDimensions(rawWidth, rawHeight, transform)
    : { width: rawWidth, height: rawHeight };
}

/**
 * The canvas `displayId` would have with `patch` written onto its node: what
 * a resize or rotation on the display's own settings page leaves the editor
 * laying modules out against, by the same ownership rules as
 * `getActiveDimensions`.
 */
export function getPatchedDisplayDimensions(
  config: ScreenConfiguration,
  displayId: string,
  patch: Pick<DisplayNode, 'displayWidth' | 'displayHeight' | 'displayTransform'>,
): { width: number; height: number } {
  return getActiveDimensions(
    {
      ...config,
      displays: config.displays?.map((d) => (d.id === displayId ? { ...d, ...patch } : d)),
    },
    displayId,
  );
}

/**
 * `after`, with the full-screen modules of every canvas whose size differs
 * from `before` made to fill the new one. They have no size fields and no
 * handle, so one left at the old size could not be put right by hand. A
 * change to the shared size reaches every display that has none of its own.
 */
export function resizeFullScreenModules(before: ScreenConfiguration, after: ScreenConfiguration): ScreenConfiguration {
  let next = after;
  for (const id of [null, ...(after.displays ?? []).map((d) => d.id)]) {
    const from = getActiveDimensions(before, id);
    const to = getActiveDimensions(after, id);
    if (from.width === to.width && from.height === to.height) continue;
    const screens = getActiveScreens(next, id);
    const resized = screens.map((s) => {
      const modules = s.modules.map((m) => fillCanvas(m, to));
      return modules.some((m, i) => m !== s.modules[i]) ? { ...s, modules } : s;
    });
    if (resized.some((s, i) => s !== screens[i])) next = withActiveScreens(next, id, resized);
  }
  return next;
}

/**
 * The full-screen theme the selected display paints with where a module sets
 * none: the display's own override, else the shared default. Undefined when
 * neither is set, so each module keeps its own last resort (Midnight for
 * photos, Linen for the rest). Mirrors the settings merge in
 * `filterConfigForDisplay`, so the canvas preview and the editor's theme
 * swatches show what that display's wall paints.
 */
export function getActiveFullscreenTheme(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
): string | undefined {
  const display = selectedDisplayId
    ? config.displays?.find((d) => d.id === selectedDisplayId)
    : undefined;
  return display?.settings?.fullscreenTheme ?? config.settings.fullscreenTheme;
}

/**
 * Decide where a profile mutation should land.
 *
 * - `{ kind: 'display', idx, display }` means the selected display owns its
 *   profile list and the mutation should target `display.profiles`.
 * - `{ kind: 'global' }` means the mutation targets `config.profiles` and
 *   `config.settings.activeProfile`. This is the case for single-
 *   display installs, for multi-display installs with a shared profile
 *   pool, and for any display whose `profiles` field is unset.
 *
 * Extracted so the five profile actions (addProfile, removeProfile,
 * updateProfile, reorderProfiles, setActiveProfile) can't drift.
 */
export type ProfileTarget =
  | { kind: 'display'; idx: number; display: DisplayNode }
  | { kind: 'global' };

export function resolveProfileTarget(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
): ProfileTarget {
  if (!selectedDisplayId || !config.displays) return { kind: 'global' };
  const idx = config.displays.findIndex((d) => d.id === selectedDisplayId);
  if (idx === -1) return { kind: 'global' };
  const display = config.displays[idx];
  if (!display.profiles) return { kind: 'global' };
  return { kind: 'display', idx, display };
}

/**
 * Apply a transform to the profile list the editor is currently targeting and
 * return a new config with it written back. Resolves the display-vs-global
 * branch once via `resolveProfileTarget` so the profile actions (addProfile,
 * removeProfile, updateProfile, reorderProfiles) don't each hand-write the
 * immutable splice and the `config.displays!` non-null assertion.
 *
 * `opts.clearActiveProfile` clears any `activeProfile` that points at the given
 * id: on the owning display, or (in global mode) on `config.settings` plus every
 * sibling display that still references it, so a removed profile can't be left
 * dangling for the config validator.
 */
export function withProfiles(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  mutate: (profiles: Profile[]) => Profile[],
  opts?: { clearActiveProfile?: string },
): ScreenConfiguration {
  const target = resolveProfileTarget(config, selectedDisplayId);
  const clearId = opts?.clearActiveProfile;

  if (target.kind === 'display') {
    const nextDisplays = [...config.displays!];
    nextDisplays[target.idx] = {
      ...target.display,
      profiles: mutate(target.display.profiles ?? []),
      ...(clearId != null && target.display.activeProfile === clearId
        ? { activeProfile: undefined }
        : {}),
    };
    return { ...config, displays: nextDisplays };
  }

  const profiles = mutate(config.profiles ?? []);
  if (clearId == null) return { ...config, profiles };

  const settings = config.settings.activeProfile === clearId
    ? { ...config.settings, activeProfile: undefined }
    : config.settings;
  const displays = config.displays?.map((d) =>
    d.activeProfile === clearId ? { ...d, activeProfile: undefined } : d,
  );
  return { ...config, profiles, settings, displays };
}

/**
 * Set the active profile on whichever container the editor is targeting: the
 * owning display's `activeProfile`, or `config.settings.activeProfile` for the
 * single-display or shared-pool case. Companion to `withProfiles` for the one action
 * (setActiveProfile) that changes the selection without touching the list.
 */
export function withActiveProfile(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  activeProfile: string | undefined,
): ScreenConfiguration {
  const target = resolveProfileTarget(config, selectedDisplayId);
  if (target.kind === 'display') {
    const nextDisplays = [...config.displays!];
    nextDisplays[target.idx] = { ...target.display, activeProfile };
    return { ...config, displays: nextDisplays };
  }
  return { ...config, settings: { ...config.settings, activeProfile } };
}

/**
 * Returns the rules the editor is currently operating on. Rules follow the
 * screens ownership pattern exactly: a selected display owns `display.rules`,
 * single-display mode uses `config.rules`, with no shared pool or
 * fallback in between (unlike profiles, there is no owned-vs-pool split).
 */
export function getActiveRules(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
): DisplayRule[] {
  if (!selectedDisplayId) return config.rules ?? [];
  const display = config.displays?.find((d) => d.id === selectedDisplayId);
  if (!display) return config.rules ?? [];
  return display.rules ?? [];
}

/**
 * Apply a transform to the rule list the editor is currently targeting and
 * return a new config with it written back. Mirrors `withActiveScreens`:
 * sibling displays and the single-display list are untouched.
 */
export function withRules(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  mutate: (rules: DisplayRule[]) => DisplayRule[],
): ScreenConfiguration {
  if (selectedDisplayId && config.displays) {
    const idx = config.displays.findIndex((d) => d.id === selectedDisplayId);
    if (idx !== -1) {
      const nextDisplays = [...config.displays];
      nextDisplays[idx] = { ...nextDisplays[idx], rules: mutate(nextDisplays[idx].rules ?? []) };
      return { ...config, displays: nextDisplays };
    }
  }
  return { ...config, rules: mutate(config.rules ?? []) };
}

export function updateModuleInConfig(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  screenId: string,
  moduleId: string,
  updater: (mod: ModuleInstance) => ModuleInstance,
): ScreenConfiguration {
  return updateScreenModulesInConfig(config, selectedDisplayId, screenId, (modules) =>
    modules.map((m) => (m.id === moduleId ? updater(m) : m)),
  );
}

/**
 * Apply a transform to one screen's whole module list and return a new config
 * with it written back. Whole-list sibling of `updateModuleInConfig` for
 * actions that add, remove, or restack modules, so the active-display screen
 * resolution lives in exactly one place.
 */
export function updateScreenModulesInConfig(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  screenId: string,
  updater: (modules: ModuleInstance[]) => ModuleInstance[],
): ScreenConfiguration {
  const screens = getActiveScreens(config, selectedDisplayId).map((s) =>
    s.id === screenId ? { ...s, modules: updater(s.modules) } : s,
  );
  return withActiveScreens(config, selectedDisplayId, screens);
}

/**
 * Promote the pre-multi-display global screens/profiles/dimensions into the
 * `main` display so the hub kiosk keeps rendering what it rendered before the
 * user turned multi-display on. The shared profile pool is deep-cloned; in multi-display mode
 * profiles are per-display.
 */
export function buildBootstrapMain(config: ScreenConfiguration, name = 'Main Display'): DisplayNode {
  return {
    id: MAIN_DISPLAY_ID,
    name,
    screens: structuredClone(config.screens),
    profiles: structuredClone(config.profiles ?? []),
    // structuredClone preserves screen ids, so the copied rules keep targeting
    // valid screens. The single-display config.rules is left in place (mirrors config.screens).
    ...(config.rules && config.rules.length > 0
      ? { rules: structuredClone(config.rules) }
      : {}),
    ...(config.settings.activeProfile
      ? { activeProfile: config.settings.activeProfile }
      : {}),
    displayWidth: config.settings.displayWidth,
    displayHeight: config.settings.displayHeight,
    ...(config.settings.displayTransform
      ? { displayTransform: config.settings.displayTransform }
      : {}),
    ...(config.settings.touchMatrix ? { touchMatrix: config.settings.touchMatrix } : {}),
  };
}

/**
 * Whether a display added under `id` is the wall the home already has. The
 * main display is that wall, so until the list holds one, the display that
 * takes the name takes over the home's screens, size and settings.
 */
export function takesOverHome(config: ScreenConfiguration | null | undefined, id: string): boolean {
  return isMainDisplay(id) && !(config?.displays ?? []).some((d) => isMainDisplay(d.id));
}

/**
 * Assemble the DisplayNode for a brand-new display that is not the home's own
 * wall: an empty screens list (a fresh display designed at its own
 * resolution) unless it brings screens, and an empty profiles list.
 */
export function buildNewDisplay(
  display: { id: string; name: string } & Partial<Omit<DisplayNode, 'id' | 'name' | 'screens'>> & { screens?: Screen[] },
): DisplayNode {
  return {
    id: display.id,
    name: display.name,
    screens: display.screens ?? [],
    profiles: [],
    ...(display.displayWidth != null ? { displayWidth: display.displayWidth } : {}),
    ...(display.displayHeight != null ? { displayHeight: display.displayHeight } : {}),
    ...(display.displayTransform ? { displayTransform: display.displayTransform } : {}),
    ...(display.touchMatrix ? { touchMatrix: display.touchMatrix } : {}),
    ...(display.activeProfile ? { activeProfile: display.activeProfile } : {}),
    ...(display.settings ? { settings: display.settings } : {}),
  };
}

/**
 * Apply a change to one screen of the active display and return a new config
 * with it written back. The screen-level sibling of `updateModuleInConfig`.
 */
export function updateScreenInConfig(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
  screenId: string,
  updater: (screen: Screen) => Screen,
): ScreenConfiguration {
  return withActiveScreens(
    config,
    selectedDisplayId,
    getActiveScreens(config, selectedDisplayId).map((s) => (s.id === screenId ? updater(s) : s)),
  );
}

/**
 * The active display as if it were the whole hub: its screens as
 * `config.screens`, its own profiles when it owns a list, and its canvas as
 * the global size. Layout export and import work against this, so their
 * rules (scaling and clamping modules, which profiles a layout carries or
 * merges into) need to know nothing about displays.
 *
 * A display that owns its profile list brings THOSE profiles, not the
 * root pool: the root pool cannot reference this display's screen
 * ids, so an export would ship without profiles and an import in add mode
 * would merge into a list the display never reads.
 */
export function activeDisplayView(
  config: ScreenConfiguration,
  selectedDisplayId: string | null,
): ScreenConfiguration {
  const dims = getActiveDimensions(config, selectedDisplayId);
  const profileTarget = resolveProfileTarget(config, selectedDisplayId);
  return {
    ...config,
    screens: getActiveScreens(config, selectedDisplayId),
    ...(profileTarget.kind === 'display' ? { profiles: profileTarget.display.profiles } : {}),
    settings: {
      ...config.settings,
      displayWidth: dims.width,
      displayHeight: dims.height,
    },
  };
}
