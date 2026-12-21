import type { Screen, ScreenConfiguration, ScreensaverMode, ScreensaverSettings } from '@/types/config';

/**
 * One of the display's own screens as its screensaver: the rules the wall,
 * the editor's Sleep settings and the screen tabs all read.
 */

/**
 * The screen a display rests on while it dims by itself, or null when its
 * screensaver is the clock or blank, or names a screen this display does not
 * have (deleted, or picked on another display).
 *
 * A switched-off screen counts, on purpose: the screensaver is the one thing
 * that looks past a screen's off switch. Switching a screen off hides it
 * from the rotation, every button, the rules and the phone, which makes a
 * screen that shows as the screensaver and nowhere else. So this is asked
 * with the display's whole screen list, never the switched-on ones alone.
 */
export function screensaverScreen<S extends Pick<Screen, 'id'>>(
  screensaver: ScreensaverSettings | undefined,
  screens: readonly S[],
): S | null {
  if (screensaver?.mode !== 'screen' || !screensaver.screenId) return null;
  return screens.find((s) => s.id === screensaver.screenId) ?? null;
}

/**
 * What a dimmed display really shows: the saved choice, with the clock
 * standing in for a screen that cannot be found, so a wall never rests on
 * nothing. Absent means the clock.
 */
export function screensaverModeShown(
  screensaver: ScreensaverSettings | undefined,
  screens: readonly Pick<Screen, 'id'>[],
): ScreensaverMode {
  const mode = screensaver?.mode ?? 'clock';
  if (mode !== 'screen') return mode;
  return screensaverScreen(screensaver, screens) ? 'screen' : 'clock';
}

/**
 * The screensaver choice a display runs with: its own when it overrides the
 * sleep block, else the shared one. `displayId` null is a home with one display.
 */
export function screensaverOfDisplay(config: Pick<ScreenConfiguration, 'settings' | 'displays'>, displayId: string | null | undefined): ScreensaverSettings | undefined {
  const display = displayId ? config.displays?.find((d) => d.id === displayId) : undefined;
  return display?.settings?.screensaver ?? config.settings?.screensaver;
}

/** True when `screenId` is the screen `screensaver` names. */
export function isScreensaverScreen(screensaver: ScreensaverSettings | undefined, screenId: string): boolean {
  return screensaver?.mode === 'screen' && screensaver.screenId === screenId;
}

/** The dimmest and brightest "Brightness while dimmed" the editor offers. */
export const DIM_BRIGHTNESS_MIN = 5;
/** Up to here for a clock or a blank screen, which are there to rest the panel. */
const DIM_BRIGHTNESS_MAX = 80;
/** A screen of pictures is meant to be looked at, so it may stay at full brightness. */
const DIM_BRIGHTNESS_MAX_SCREEN = 100;

/** The brightest "Brightness while dimmed" offered for a screensaver `mode`. */
export function dimBrightnessMax(mode: ScreensaverMode | string): number {
  return mode === 'screen' ? DIM_BRIGHTNESS_MAX_SCREEN : DIM_BRIGHTNESS_MAX;
}
