import type { GlobalSettings, ScreenConfiguration, DisplayNode } from '@/types/config';
import { configRevision } from './config';
import { LEGACY_DISPLAY_ID } from './display-filter';
import { hubTimezone } from './household-day';
import { rewriteConfigModules, rewriteConfigScreens } from './config-modules';
import { moduleOffered, type ModuleManifest } from './module-manifest';
import { moduleManifest, moduleManifestState } from './module-manifest-file';

/**
 * Trim every display except `displayId` down to the identity the display
 * client actually reads from a sibling: `display-control` targets other
 * displays by id and labels them by name, and nothing on the wall reads
 * another display's screens.
 *
 * `screens: []` on a sibling therefore means "not sent", not "empty". Only
 * the requested display's node is complete, which is what
 * `filterConfigForDisplay` resolves against. Anything that needs a real
 * sibling node must read the unfiltered config.
 */
function scopeToDisplay(config: ScreenConfiguration, displayId: string): ScreenConfiguration {
  const displays = config.displays?.map<DisplayNode>((display) =>
    display.id === displayId ? display : { id: display.id, name: display.name, screens: [] },
  );
  return { ...config, displays };
}

/**
 * The settings without what only the hub and the editor need. A secret
 * calendar link works from anywhere and outlives a new password, and the
 * hub fetches calendars itself, so a wall is told that a calendar exists
 * (its id, name, color and switch) and never where it is.
 */
export function settingsForWall(settings: GlobalSettings): GlobalSettings {
  const calendar = settings?.calendar;
  if (!calendar?.icalSources?.length && !calendar?.icloudSources?.length) return settings;
  return {
    ...settings,
    calendar: {
      ...calendar,
      ...(calendar.icalSources
        ? { icalSources: calendar.icalSources.map(({ myEmail: _dropped, ...source }) => ({ ...source, url: '' })) }
        : {}),
      ...(calendar.icloudSources ? { icloudSources: calendar.icloudSources.map((source) => ({ ...source, url: '' })) } : {}),
    },
  };
}

/**
 * The config without the modules this hub does not offer, on every screen
 * pool. A wall given this never mounts one, warms it up or fetches its code,
 * since each module is its own `dynamic()` import.
 *
 * A screen the manifest leaves with nothing on it is switched off in the
 * copy, which takes it out of the rotation, the open buttons, the dock and
 * the rules in one go, the way a screen somebody switched off already is. A
 * screen that had no modules to begin with is left as it was.
 *
 * Only ever for a copy that is sent to a wall. The editor saves the whole
 * document back, so a filtered copy there would delete the cards for good.
 */
export function withoutUnofferedModules(config: ScreenConfiguration, manifest: ModuleManifest | null): ScreenConfiguration {
  if (!manifest) return config;
  const kept = rewriteConfigModules(config, (mod) => (moduleOffered(manifest, mod.type) ? mod : null));
  if (kept === config) return config;
  // Which screens lost their last module: compare each with the one it came from.
  const before = new Map<string, number>();
  rewriteConfigScreens(config, (screen, site, display) => {
    if (screen && Array.isArray(screen.modules)) before.set(`${site}:${display?.id ?? ''}:${screen.id}`, screen.modules.length);
    return screen;
  });
  return rewriteConfigScreens(kept, (screen, site, display) => {
    if (!screen || !Array.isArray(screen.modules) || screen.modules.length > 0) return screen;
    if (!before.get(`${site}:${display?.id ?? ''}:${screen.id}`)) return screen;
    return { ...screen, enabled: false };
  });
}

/** The config as this hub offers it: what a wall draws and the pages render. */
export function offeredConfig(config: ScreenConfiguration): ScreenConfiguration {
  return withoutUnofferedModules(config, moduleManifest());
}

/** The whole config as a caller that is not signed in may read it: every screen, no private addresses, no module this hub does not offer. */
export function configForWall(config: ScreenConfiguration): ScreenConfiguration {
  const offered = offeredConfig(config);
  const settings = settingsForWall(offered.settings);
  return settings === offered.settings ? offered : { ...offered, settings };
}

/**
 * What walls are sent, worked out once per cached config object. The cache
 * hands every poll the same object until config.json changes, so the
 * document's hash and each display's body are computed once per version
 * instead of once per poll. Safe only because that object is read-only.
 */
export interface WallAnswers {
  revision: string;
  bodies: Map<string, string>;
}
const wallAnswers = new WeakMap<ScreenConfiguration, WallAnswers>();

export function answersFor(config: ScreenConfiguration): WallAnswers {
  let answers = wallAnswers.get(config);
  if (!answers) {
    answers = { revision: configRevision(config), bodies: new Map() };
    wallAnswers.set(config, answers);
  }
  return answers;
}

export function wallBody(config: ScreenConfiguration, answers: WallAnswers, displayId: string): string {
  const kept = answers.bodies.get(displayId);
  if (kept !== undefined) return kept;
  // An unknown id leaves no matching node, so the client's filter returns null
  // and it self-heals to /display. That is the existing deleted-display path.
  const body = JSON.stringify(scopeToDisplay(configForWall(config), displayId));
  // Only ids the config knows are kept, so made-up ids cannot grow the map.
  if (displayId === LEGACY_DISPLAY_ID || config.displays?.some((display) => display.id === displayId)) {
    answers.bodies.set(displayId, body);
  }
  return body;
}

/**
 * A wall's URL names its display, so the document's revision, the hub's
 * zone (a header a wall reads besides the body) and the modules file say
 * what it would be sent. URI-encoding keeps the zone inside the characters an ETag allows.
 */
export function wallEtag(revision: string, zone: string): string {
  // The modules file changes neither, and a wall answered 304 would go on
  // drawing what the hub no longer offers. With no file the ETag is the one
  // it always was.
  const { hash } = moduleManifestState();
  return `"${revision}.${encodeURIComponent(zone)}${hash ? `.${hash}` : ''}"`;
}

/**
 * The ETag a wall's config poll would be answered with right now. The
 * heartbeat carries it, so a wall fetches its config only when this differs
 * from the ETag of the answer it last applied. Pass the cached config object.
 */
export function wallConfigEtag(config: ScreenConfiguration): string {
  return wallEtag(answersFor(config).revision, hubTimezone());
}
