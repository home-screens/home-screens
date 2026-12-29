import type { ScreenConfiguration } from '@/types/config';
import { hubLabel, MAX_LABEL_LENGTH, tidyLabel } from './remote-access-view';

/** The most letters a hub's name has, for the boxes it is typed in. */
export const MAX_HUB_NAME_LENGTH = MAX_LABEL_LENGTH;

/** As much of the saved settings as a name is read from. */
export type Named = { displays?: ScreenConfiguration['displays']; settings?: Pick<ScreenConfiguration['settings'], 'homeName'> };

/**
 * What this Home Screens is called: the name the family gave it, or else its
 * main display's name, or else the computer's name on the network. Phones,
 * the password screen, notifications and the website all say this one.
 */
export function homeNameOf(config: Named, hostName: string): string {
  return tidyLabel(config.settings?.homeName) || hubLabel(config.displays, hostName);
}

/**
 * A save that adds the home's first display, with the name the home had
 * until now written down. The first display brings a main display called
 * "Main display" with it, and a home with no name of its own is called by
 * its main display: without this, adding a display renamed the whole home on
 * every phone, and two homes in one family both became "Main display".
 * Answers `after` itself when there is nothing to write.
 */
export function keepHomeName<T extends ScreenConfiguration>(before: Named | null, after: T, hostName: string): T {
  if (!before || before.displays?.length || !after.displays?.length) return after;
  if (tidyLabel(after.settings?.homeName)) return after;
  return { ...after, settings: { ...after.settings, homeName: homeNameOf(before, hostName) } };
}

/**
 * The settings with the home called `name` from now on. A name with nothing
 * left in it, or the very name the home would have without one, takes the
 * family's own name away, so the home goes by its main display again.
 */
export function withHomeName<T extends ScreenConfiguration>(config: T, name: unknown, hostName: string): T {
  const { homeName: _was, ...settings } = config.settings;
  const tidy = tidyLabel(name);
  const unnamed = { ...config, settings } as T;
  if (!tidy || tidy === homeNameOf(unnamed, hostName)) return config.settings.homeName === undefined ? config : unnamed;
  return tidy === config.settings.homeName ? config : { ...config, settings: { ...settings, homeName: tidy } };
}
