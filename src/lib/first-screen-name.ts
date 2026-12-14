import type { Screen, ScreenConfiguration } from '@/types/config';

/** The id a new hub's first screen has (`DEFAULT_CONFIG` in `config.ts`). */
export const FIRST_SCREEN_ID = 'default';

/**
 * The name a new hub gives its first screen. It is written before anyone has
 * picked a language, so it is the en-US `screenTabs.newScreenName` for 1.
 */
export const FIRST_SCREEN_NAME = 'Screen 1';

/** The editor key that names a new screen, read with `{ number }`. */
export const NEW_SCREEN_NAME_KEY = 'screenTabs.newScreenName';

/**
 * The config with the hub's first screen named in a new language, while it
 * still has the name the hub gave it: "Screen 1" as a new hub writes it, or
 * the language being left's own name for it ("Bildschirm 1" when German is
 * left). A screen someone renamed, and every screen but the first one a hub
 * makes, keep their names. Nothing is renamed on an update: only a change of
 * language in the editor comes through here.
 *
 * Returns the same object when nothing changes.
 */
export function renameUntouchedFirstScreen(
  config: ScreenConfiguration,
  previousName: string,
  nextName: string,
): ScreenConfiguration {
  const name = nextName.trim();
  if (!name) return config;
  const untouched = new Set([FIRST_SCREEN_NAME, previousName]);
  const rename = (screens: Screen[]): Screen[] => {
    if (!screens.some((s) => s.id === FIRST_SCREEN_ID && untouched.has(s.name) && s.name !== name)) return screens;
    return screens.map((s) => (s.id === FIRST_SCREEN_ID && untouched.has(s.name) ? { ...s, name } : s));
  };
  const screens = rename(config.screens);
  // With displays, the first screen lives in the main display's list.
  const displays = config.displays?.map((d) => {
    const own = rename(d.screens);
    return own === d.screens ? d : { ...d, screens: own };
  });
  const displaysChanged = displays !== undefined && displays.some((d, i) => d !== config.displays?.[i]);
  if (screens === config.screens && !displaysChanged) return config;
  return { ...config, screens, ...(displaysChanged ? { displays } : {}) };
}
