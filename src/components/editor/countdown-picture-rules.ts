import type { CountdownEvent, ModuleInstance } from '@/types/config';
import { isPinnedModule } from '@/lib/pinned-modules';

/** Days before the event that Only near the event starts at when it is switched on. */
export const DEFAULT_PICTURE_DAYS_BEFORE = 14;

/**
 * Whether this countdown's picture may fill the screen. One shown on every
 * screen is drawn above whichever screen is up, and that screen keeps its
 * own background, so the picture stays behind the countdown. The wall, the
 * editor canvas and the panel all ask this, so they cannot disagree.
 */
export function pictureCanFillScreen(mod: Pick<ModuleInstance, 'showOnEveryScreen' | 'backgroundProvider'>): boolean {
  return !isPinnedModule(mod);
}

/**
 * The event with its picture where it really goes: behind the countdown when
 * it cannot fill the screen. The saved switch is left alone, so the picture
 * fills the screen again once the countdown is back on one screen.
 */
export function placedPicture<E extends CountdownEvent>(event: E, canFillScreen: boolean): E {
  return canFillScreen || event.backgroundFullscreen === false ? event : { ...event, backgroundFullscreen: false };
}

/**
 * What choosing a picture writes. A first picture on a yearly event starts
 * behind the countdown; a one-off event's fills the screen, which is what an
 * absent switch already means. Replacing a picture leaves the placement alone.
 */
export function pictureChosen(event: CountdownEvent, url: string): Partial<CountdownEvent> {
  return {
    backgroundImage: url,
    ...(event.recurring === 'yearly' && !event.backgroundImage ? { backgroundFullscreen: false } : {}),
  };
}

/** What removing the picture clears: the picture and everything set for it. */
export function pictureRemoved(): Partial<CountdownEvent> {
  return {
    backgroundImage: undefined,
    backgroundFullscreen: undefined,
    backgroundFullscreenFromDays: undefined,
    backgroundDim: undefined,
    backgroundScale: undefined,
    backgroundPositionX: undefined,
    backgroundPositionY: undefined,
  };
}

/**
 * The event after Repeat yearly is turned on or off. The picture stays where
 * it is either way: a stored false cannot say whether it was the yearly
 * default or a choice someone made, so nothing here guesses. The panel warns
 * about a yearly picture that fills the screen instead (`fillsAllYear`).
 */
export function withYearly(event: CountdownEvent, yearly: boolean): CountdownEvent {
  const { recurring: _, ...rest } = event;
  return yearly ? { ...rest, recurring: 'yearly' } : rest;
}

/** Whether a yearly event's picture would hold the whole screen with no window to end it. */
export function fillsAllYear(event: CountdownEvent): boolean {
  return event.recurring === 'yearly'
    && !!event.backgroundImage
    && event.backgroundFullscreen !== false
    && pictureWindowDays(event) === undefined;
}

/** A re-picked holiday keeps the picture settings of the holiday of the same name. */
export function carryHolidayPicture(fresh: CountdownEvent, previous: CountdownEvent | undefined): CountdownEvent {
  if (!previous?.backgroundImage) return fresh;
  return {
    ...fresh,
    backgroundImage: previous.backgroundImage,
    backgroundFullscreen: previous.backgroundFullscreen,
    backgroundFullscreenFromDays: previous.backgroundFullscreenFromDays,
    backgroundDim: previous.backgroundDim,
    backgroundScale: previous.backgroundScale,
    backgroundPositionX: previous.backgroundPositionX,
    backgroundPositionY: previous.backgroundPositionY,
  };
}

/**
 * The event's window in whole days, or undefined when it has none. The wall
 * ignores anything below one day, so the panel must read it the same way.
 */
export function pictureWindowDays(event: CountdownEvent): number | undefined {
  const days = event.backgroundFullscreenFromDays;
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 1) return undefined;
  return Math.floor(days);
}

/** A value typed in the days box as the panel stores it: whole days from 1 to 365, or undefined to leave the box as it was. */
export function daysBeforeFromInput(text: string): number | undefined {
  const days = Number(text);
  if (!Number.isFinite(days) || days < 1) return undefined;
  return Math.min(365, Math.floor(days));
}

/** Whether the dimming, size and position sliders can change anything for this event right now. */
export function slidersMatter(event: CountdownEvent): boolean {
  return event.backgroundFullscreen === false || pictureWindowDays(event) !== undefined;
}
