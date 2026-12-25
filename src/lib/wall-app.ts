/**
 * The wall shown inside the Home Screens app on a tablet: how the page knows
 * it is there, and what it tells the app so the app can set the tablet's own
 * screen brightness. A page cannot reach a backlight; the app around it can.
 *
 * Everything the two sides have to agree on is named here once, and
 * `phone-contract.ts` writes it out for the apps from these values.
 */

/** The word the app's display web view adds to its user agent, followed by `/<number>`. */
export const WALL_APP_WORD = 'HomeScreensWall';

/**
 * The number the app's display web view says it is in `HomeScreensWall/<number>`,
 * or null for anything that does not say so. This word is the only thing that
 * tells the wall where it is: the kind of device is never read from the rest
 * of the user agent.
 */
function wallAppNumber(userAgent: string | null | undefined): number | null {
  const match = /(?:^|\s)HomeScreensWall\/(\d{1,9})(?=[\s.]|$)/.exec(userAgent ?? '');
  return match ? Number(match[1]) : null;
}

/** Whether this page is the wall inside the app's display web view. */
export function isWallApp(userAgent: string | null | undefined): boolean {
  return wallAppNumber(userAgent) !== null;
}

/**
 * Where the message goes. On iPhone and iPad it is a message handler by this
 * name (`window.webkit.messageHandlers.hsWall`), which takes the message as an
 * object. On Android it is an object by this name on `window`, whose
 * `postMessage` takes the message as JSON text.
 */
export const WALL_APP_BRIDGE = { ios: 'hsWall', android: 'HomeScreensWall' } as const;

export type WallAppState = 'active' | 'dimmed' | 'asleep';

/**
 * What the app is told. `brightness` is what the tablet's screen should be
 * set to, from 0 (its lowest) to 1 (as bright as the tablet was when the wall
 * opened), after whatever dimming the page has drawn by itself.
 */
export interface WallAppMessage {
  brightness: number;
  state: WallAppState;
}

/** The wall's light as the sleep overlay has it. */
export interface WallLight {
  displayState: WallAppState;
  /** How dark the page's own black layer would be on a wall with no app around it, 0 to 1. */
  dimOpacity: number;
  /**
   * The screensaver clock is drawn over the dimmed content (an idle or
   * scheduled dim with the clock screensaver). The black layer is then what
   * keeps the clock readable: the clock sits above it at full strength while
   * the content underneath is dimmed, which a backlight cannot do.
   */
  clockOverContent: boolean;
}

function fraction(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
}

/**
 * Whether the dimming belongs to the page whatever the app does: asleep is
 * always drawn black, and a dim with the clock over it needs its black layer.
 */
function pageKeepsTheDim(light: WallLight): boolean {
  return light.displayState === 'asleep' || (light.displayState === 'dimmed' && light.clockOverContent);
}

/**
 * The message for the wall's light right now.
 *
 *   - active: 1.
 *   - a brightness somebody chose (the phone, Display Control, the wall's
 *     keys): that brightness, since the page's black layer for it is only
 *     ever a stand-in for a backlight.
 *   - an idle or scheduled dim with nothing drawn over it (a blank
 *     screensaver, or a screen picked as the screensaver): the dim level.
 *   - an idle or scheduled dim with the clock over it: 1. The page draws
 *     that dim itself, so the tablet shows exactly what any other wall shows.
 *     Lowering the backlight as well would dim the content twice.
 *   - asleep: 0, and the page is black as well.
 */
export function wallAppMessage(light: WallLight): WallAppMessage {
  if (light.displayState === 'asleep') return { brightness: 0, state: 'asleep' };
  if (light.displayState === 'active') return { brightness: 1, state: 'active' };
  return { brightness: light.clockOverContent ? 1 : fraction(1 - light.dimOpacity), state: 'dimmed' };
}

/**
 * How dark the page's own black layer is. With no app, or an app that did not
 * take the last message, it is `dimOpacity`, as on every other wall. Once the
 * app has the message, a dim the backlight is doing is not drawn a second
 * time: half brightness would otherwise come out far darker on a tablet than
 * on any other wall. Asleep is black either way, so a tablet whose backlight
 * did not follow is a black page that glows a little, never a lit wall at night.
 */
export function pageDimOpacity(light: WallLight, appTookIt: boolean): number {
  if (!appTookIt || pageKeepsTheDim(light)) return light.dimOpacity;
  return 0;
}

interface Poster {
  postMessage: (message: unknown) => void;
}

function poster(read: () => unknown): Poster | null {
  try {
    const found = read() as Partial<Poster> | null | undefined;
    return found && typeof found.postMessage === 'function' ? (found as Poster) : null;
  } catch {
    return null;
  }
}

/**
 * Hands the message to the app through whichever bridge the page has, and
 * says whether one took it. No bridge, or one that throws, is false and
 * nothing else: the wall goes on drawing its own dimming. The message goes
 * one way, and the page listens for nothing from the app.
 */
export function postToWallApp(host: unknown, message: WallAppMessage): boolean {
  const page = host as {
    webkit?: { messageHandlers?: Record<string, unknown> };
  } & Record<string, unknown> | null | undefined;
  if (!page) return false;
  const body: WallAppMessage = { brightness: message.brightness, state: message.state };

  const ios = poster(() => page.webkit?.messageHandlers?.[WALL_APP_BRIDGE.ios]);
  if (ios) {
    try {
      ios.postMessage(body);
      return true;
    } catch {
      return false;
    }
  }

  const android = poster(() => page[WALL_APP_BRIDGE.android]);
  if (android) {
    try {
      android.postMessage(JSON.stringify(body));
      return true;
    } catch {
      return false;
    }
  }

  return false;
}
