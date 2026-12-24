import type { ModuleInstance, Screen } from '@/types/config';
import { resolveGoBackAfterMs, showsOnlyWhenOpened } from '@/lib/on-demand-screen';

/**
 * The rules for which screen the wall shows next, as pure functions over the
 * lists the rotator already holds. The rotator performs what these decide;
 * nothing here touches state, timers or the page.
 *
 * The lists, in the rotator's words:
 *   - `screens`: the rotation, in order (what the dots show).
 *   - `openableScreens`: every screen something may show right now: the
 *     switched-on ones, less any that show only when opened whose schedule or
 *     conditions say not now.
 *   - `enabledScreens`: every switched-on screen.
 */

/**
 * Where the display lands when the rotation set changes: on the screen it was
 * showing, if the new set still has it (its index may have moved); otherwise
 * on the first screen that followed it in the old order and is still present;
 * otherwise the first screen.
 */
export function placeAfterSetChange(previous: Screen[], previousIndex: number, next: Screen[]): number {
  if (next.length === 0) return 0;
  const shown = previous[previousIndex];
  if (!shown) return 0;
  const kept = next.findIndex((s) => s.id === shown.id);
  if (kept !== -1) return kept;
  for (let i = previousIndex + 1; i < previous.length; i++) {
    const follower = next.findIndex((s) => s.id === previous[i].id);
    if (follower !== -1) return follower;
  }
  return 0;
}

export interface ShowScreenFacts {
  screens: readonly Screen[];
  openableScreens: readonly Screen[];
  /** The screen that shows only when opened and is up now, if any. */
  openedScreenId: string | null;
  /**
   * The screen the display would be leaving: the one in front of the family
   * (a takeover or a pin counts), or while it rests on its screensaver's
   * screen the one it was on before.
   */
  leftScreenId: string | null;
}

export type ShowScreenPlan =
  /** In the rotation: jump to it. */
  | { kind: 'goto'; index: number }
  /** Already open and asked for again: keep it, and start its quiet time again. */
  | { kind: 'restart-opened' }
  /**
   * A screen that shows only when opened: bring it up, and remember the
   * screen the display left (`returnTo`, null when it was already in front)
   * and how long it stays untouched before going back.
   */
  | { kind: 'open'; screenId: string; returnTo: string | null; goBackAfterMs: number }
  /** Switched on but not rotating right now (off its schedule, off-profile): hold it for a dwell. */
  | { kind: 'pin'; screenId: string }
  /** Nothing may show it right now (switched off, not a screen, shut by its schedule). */
  | { kind: 'ignore' };

/** What asking for a screen by id does (a dock tile, an open button, the phone, a voice command). */
export function planShowScreen(facts: ShowScreenFacts, screenId: string): ShowScreenPlan {
  const index = facts.screens.findIndex((s) => s.id === screenId);
  if (index !== -1) return { kind: 'goto', index };
  const target = facts.openableScreens.find((s) => s.id === screenId);
  if (!target) return { kind: 'ignore' };
  if (!showsOnlyWhenOpened(target)) return { kind: 'pin', screenId };
  if (facts.openedScreenId === screenId) return { kind: 'restart-opened' };
  const from = facts.leftScreenId;
  return {
    kind: 'open',
    screenId,
    returnTo: from === screenId ? null : from,
    goBackAfterMs: resolveGoBackAfterMs(target),
  };
}

export interface ReturnFromOpenedFacts {
  screens: readonly Screen[];
  enabledScreens: readonly Screen[];
  /** The screen the display left to show the opened one. */
  returnTo: string | null;
}

export type ReturnFromOpenedPlan =
  /** The screen it left still rotates: go back to it. */
  | { kind: 'goto'; index: number }
  /** The screen it left is switched on but out of the rotation: hold it for a dwell. */
  | { kind: 'pin'; screenId: string }
  /** Nowhere to go back to: the rotation carries on where it stood. */
  | { kind: 'resume' };

/**
 * Where the display goes when an opened screen's quiet time runs out or its
 * back chip is tapped.
 */
export function planReturnFromOpened(facts: ReturnFromOpenedFacts): ReturnFromOpenedPlan {
  const { returnTo } = facts;
  if (!returnTo) return { kind: 'resume' };
  const index = facts.screens.findIndex((s) => s.id === returnTo);
  if (index !== -1) return { kind: 'goto', index };
  if (facts.enabledScreens.some((s) => s.id === returnTo && !showsOnlyWhenOpened(s))) {
    return { kind: 'pin', screenId: returnTo };
  }
  return { kind: 'resume' };
}

export interface NearbyScreenFacts {
  /** The rotation, in order. */
  screens: Screen[];
  /** The rotation's place. */
  index: number;
  /** The screen the wall is drawing. */
  shown: Screen | null;
  openableScreens: Screen[];
  /** The modules shown on every screen that show right now: their open buttons are on every screen. */
  pinnedModules: Pick<ModuleInstance, 'openButtonScreen'>[];
}

/**
 * The screens one tap or one tick away from the one the wall is drawing: the
 * next and the previous in the rotation, and every screen an open button on
 * it, or on a module shown on every screen, opens. The wall loads their
 * modules' code while this one shows (useWarmScreenCode), so a move to one of
 * them rarely waits for it. Not every screen: on a Pi the first load is the
 * slowest moment of the day, and most screens are many moves away.
 */
export function screensNearby(facts: NearbyScreenFacts): Screen[] {
  const { screens, index, shown, openableScreens, pinnedModules } = facts;
  const near: Screen[] = [];
  const add = (screen: Screen | undefined) => {
    if (screen && screen.id !== shown?.id && !near.some((s) => s.id === screen.id)) near.push(screen);
  };
  if (screens.length > 1) {
    add(screens[(index + 1) % screens.length]);
    add(screens[(index - 1 + screens.length) % screens.length]);
  }
  for (const mod of [...(shown?.modules ?? []), ...pinnedModules]) {
    if (mod.openButtonScreen) add(openableScreens.find((s) => s.id === mod.openButtonScreen));
  }
  return near;
}

export interface RotationFacts {
  /** How many screens are in the rotation. */
  screenCount: number;
  displayState: string;
  /** Someone paused the rotation from the dots. */
  paused: boolean;
  /** An overlay is up, or a control was tapped a moment ago. */
  rotationHeld: boolean;
  /** A display rule is showing its screen. */
  takeover: boolean;
  /** A screen that shows only when opened is up. */
  opened: boolean;
  /** The display is dimmed and resting on its screensaver screen. */
  resting: boolean;
  /** An editor preview window. */
  preview: boolean;
}

export type RotationBlock =
  | 'single-screen'
  | 'asleep'
  | 'paused'
  | 'held'
  | 'takeover'
  | 'opened'
  | 'resting'
  | 'preview';

/**
 * Why the wall is not moving to its next screen by itself, or null when it
 * is. Every cause looks the same from across the room, so start here when
 * debugging "it stopped rotating":
 *   - `single-screen`: only one screen resolves for the active profile and
 *     schedule (or none), so there is nothing to rotate to
 *   - `asleep`: the sleep schedule, or a remote or rule sleep
 *   - `paused`: someone double-tapped the active pagination dot
 *     (auto-resumes after settings.pauseTimeoutSeconds, 0 = never)
 *   - `held`: an overlay such as an open recipe is being read (the overlay's
 *     own auto-dismiss timers bound this), or a control was tapped in the
 *     last few seconds (TAP_ROTATION_HOLD_MS)
 *   - `takeover`: a display rule is pinning a screen. The rotation's own
 *     place is untouched, so it resumes exactly where it was on release
 *   - `opened`: a screen that shows only when opened is up; its own quiet
 *     time (useOpenedScreen) takes the display back, not the rotation
 *   - `resting`: the display dimmed by itself and is showing the screen
 *     picked as its screensaver; a touch wakes it on the screen it left
 *   - `preview`: an editor preview window (?preview=1); held on purpose
 * Several can hold at once; the first in this order is the one named.
 *
 * Unsticking paths: dot taps, remote and voice commands, and (unless
 * swipeEnabled is off, the display is dimmed or asleep, or an overlay is
 * open) a horizontal flick anywhere on the touchscreen. `paused`, `held` and
 * `takeover` all yield to any of them; an open overlay leaves with its screen.
 */
export function rotationBlockedBy(facts: RotationFacts): RotationBlock | null {
  if (facts.screenCount <= 1) return 'single-screen';
  if (facts.displayState === 'asleep') return 'asleep';
  if (facts.paused) return 'paused';
  if (facts.rotationHeld) return 'held';
  if (facts.takeover) return 'takeover';
  if (facts.opened) return 'opened';
  if (facts.resting) return 'resting';
  if (facts.preview) return 'preview';
  return null;
}
