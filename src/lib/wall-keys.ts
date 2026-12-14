/**
 * The keys a wall answers to, for a display with a small keyboard, a
 * three-button pad or a remote in place of a touchscreen.
 *
 * One fixed table, on purpose: a programmable pad can be set to send any of
 * these, and the docs (`website/content/docs/profiles.md`, "Keys on a keyboard
 * or remote") list them. Change the table and that page together.
 */

export type WallKeyAction =
  | 'next-screen'
  | 'prev-screen'
  | 'brightness-up'
  | 'brightness-down'
  | 'sleep'
  /**
   * Escape, or the browser's own Back key: goes back from an opened screen.
   * Back never leaves the wall's page.
   */
  | 'back';

/** What a keydown carries that the table reads. A `KeyboardEvent` fits. */
export interface WallKeyPress {
  key: string;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  /** True for the repeats a held key sends. */
  repeat?: boolean;
  target?: unknown;
}

const KEY_ACTIONS: Record<string, WallKeyAction> = {
  ArrowRight: 'next-screen',
  PageDown: 'next-screen',
  ArrowLeft: 'prev-screen',
  PageUp: 'prev-screen',
  ArrowUp: 'brightness-up',
  '+': 'brightness-up',
  '=': 'brightness-up',
  BrightnessUp: 'brightness-up',
  ArrowDown: 'brightness-down',
  '-': 'brightness-down',
  BrightnessDown: 'brightness-down',
  s: 'sleep',
  S: 'sleep',
  Escape: 'back',
  BrowserBack: 'back',
};

/** How far one press of a brightness key moves it, and the dimmest a key can make the wall. */
const WALL_KEY_BRIGHTNESS_STEP = 10;
const WALL_KEY_BRIGHTNESS_FLOOR = 10;

/**
 * Whether the key was typed into something that wants it: a text box, a
 * slider (arrows move it), a drop-down.
 */
function typedIntoAField(target: unknown): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') !== null;
}

/**
 * The action a key press asks for, or null when the wall leaves the key
 * alone: a key outside the table, one pressed with Ctrl, Alt or the
 * Command/Windows key (those belong to the browser), one typed into a field,
 * or the repeat of a held key for anything but brightness (a held arrow
 * should not race through the screens).
 */
export function wallKeyAction(press: WallKeyPress): WallKeyAction | null {
  if (press.ctrlKey || press.altKey || press.metaKey) return null;
  if (!Object.prototype.hasOwnProperty.call(KEY_ACTIONS, press.key)) return null;
  const action = KEY_ACTIONS[press.key];
  if (typedIntoAField(press.target)) return null;
  if (press.repeat && action !== 'brightness-up' && action !== 'brightness-down') return null;
  return action;
}

/** The brightness (10-100) one press of a brightness key leads to from `current` (1-100). */
export function steppedWallBrightness(current: number, action: 'brightness-up' | 'brightness-down'): number {
  const delta = action === 'brightness-up' ? WALL_KEY_BRIGHTNESS_STEP : -WALL_KEY_BRIGHTNESS_STEP;
  // Land on the tens, so 35 (set from a phone) steps to 40 or 30, not 45 or 25.
  const snapped = action === 'brightness-up'
    ? Math.floor(current / WALL_KEY_BRIGHTNESS_STEP) * WALL_KEY_BRIGHTNESS_STEP
    : Math.ceil(current / WALL_KEY_BRIGHTNESS_STEP) * WALL_KEY_BRIGHTNESS_STEP;
  return Math.max(WALL_KEY_BRIGHTNESS_FLOOR, Math.min(100, snapped + delta));
}
