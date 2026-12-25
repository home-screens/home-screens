import { describe, expect, it, vi } from 'vitest';
import { isPhoneApp } from '../phone-app';
import {
  WALL_APP_BRIDGE, isWallApp, pageDimOpacity, postToWallApp, wallAppMessage,
  type WallLight,
} from '../wall-app';

const IPAD = 'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';

const ACTIVE: WallLight = { displayState: 'active', dimOpacity: 0, clockOverContent: false };
const IDLE_DIM_CLOCK: WallLight = { displayState: 'dimmed', dimOpacity: 0.8, clockOverContent: true };
const SCHEDULED_DIM_BLANK: WallLight = { displayState: 'dimmed', dimOpacity: 0.8, clockOverContent: false };
const SCREENSAVER_SCREEN: WallLight = { displayState: 'dimmed', dimOpacity: 0.75, clockOverContent: false };
const CHOSEN_60: WallLight = { displayState: 'dimmed', dimOpacity: 1 - 60 / 100, clockOverContent: false };
const ASLEEP: WallLight = { displayState: 'asleep', dimOpacity: 1, clockOverContent: false };

describe('isWallApp', () => {
  it('is true for the word and a number', () => {
    expect(isWallApp(`${IPAD} HomeScreensWall/1`)).toBe(true);
    expect(isWallApp('HomeScreensWall/12 (build 40)')).toBe(true);
    expect(isWallApp(`${IPAD} HomeScreensWall/3.4.1`)).toBe(true);
  });

  it('is false with no word, and never guesses from the kind of device', () => {
    expect(isWallApp(IPAD)).toBe(false);
    expect(isWallApp('')).toBe(false);
    expect(isWallApp(null)).toBe(false);
    expect(isWallApp(undefined)).toBe(false);
  });

  it('is false for a number that is not one', () => {
    expect(isWallApp(`${IPAD} HomeScreensWall/`)).toBe(false);
    expect(isWallApp(`${IPAD} HomeScreensWall/x`)).toBe(false);
    expect(isWallApp(`${IPAD} HomeScreensWall/-1`)).toBe(false);
    expect(isWallApp(`${IPAD} HomeScreensWall/1a`)).toBe(false);
    expect(isWallApp(`${IPAD} HomeScreensWall/1234567890`)).toBe(false);
    expect(isWallApp(`${IPAD} HomeScreensWall`)).toBe(false);
  });

  it('is false for the word inside another word', () => {
    expect(isWallApp(`${IPAD} NotHomeScreensWall/1`)).toBe(false);
    expect(isWallApp(`${IPAD} HomeScreensWallpaper/1`)).toBe(false);
  });

  it('reads its own word when the app word is there too, and neither stands in for the other', () => {
    const both = `${IPAD} HomeScreensApp/7 HomeScreensWall/2`;
    expect(isWallApp(both)).toBe(true);
    expect(isWallApp(`${IPAD} HomeScreensWall/2 HomeScreensApp/7`)).toBe(true);
    expect(isPhoneApp(both)).toBe(true);
    expect(isWallApp(`${IPAD} HomeScreensApp/7`)).toBe(false);
    expect(isPhoneApp(`${IPAD} HomeScreensWall/2`)).toBe(false);
  });
});

describe('wallAppMessage', () => {
  it('is full brightness while active', () => {
    expect(wallAppMessage(ACTIVE)).toEqual({ brightness: 1, state: 'active' });
  });

  it('leaves an idle dim under the clock to the page', () => {
    expect(wallAppMessage(IDLE_DIM_CLOCK)).toEqual({ brightness: 1, state: 'dimmed' });
  });

  it('is the dim level for a scheduled dim with nothing drawn over it', () => {
    expect(wallAppMessage(SCHEDULED_DIM_BLANK)).toEqual({ brightness: 0.2, state: 'dimmed' });
    expect(wallAppMessage(SCREENSAVER_SCREEN)).toEqual({ brightness: 0.25, state: 'dimmed' });
  });

  it('is the brightness somebody chose, in hundredths', () => {
    expect(wallAppMessage(CHOSEN_60)).toEqual({ brightness: 0.6, state: 'dimmed' });
    expect(wallAppMessage({ displayState: 'dimmed', dimOpacity: 1 - 1 / 100, clockOverContent: false }).brightness).toBe(0.01);
    expect(wallAppMessage({ displayState: 'dimmed', dimOpacity: 1 - 99 / 100, clockOverContent: false }).brightness).toBe(0.99);
  });

  it('is the lowest while asleep', () => {
    expect(wallAppMessage(ASLEEP)).toEqual({ brightness: 0, state: 'asleep' });
  });

  it('stays between 0 and 1 whatever it is handed', () => {
    expect(wallAppMessage({ displayState: 'dimmed', dimOpacity: 1.4, clockOverContent: false }).brightness).toBe(0);
    expect(wallAppMessage({ displayState: 'dimmed', dimOpacity: -0.3, clockOverContent: false }).brightness).toBe(1);
    expect(wallAppMessage({ displayState: 'dimmed', dimOpacity: Number.NaN, clockOverContent: false }).brightness).toBe(1);
  });
});

describe('pageDimOpacity', () => {
  it('is what every other wall draws when no app took the message', () => {
    for (const light of [ACTIVE, IDLE_DIM_CLOCK, SCHEDULED_DIM_BLANK, SCREENSAVER_SCREEN, CHOSEN_60, ASLEEP]) {
      expect(pageDimOpacity(light, false)).toBe(light.dimOpacity);
    }
  });

  it('leaves a dim the backlight carries to the backlight', () => {
    expect(pageDimOpacity(CHOSEN_60, true)).toBe(0);
    expect(pageDimOpacity(SCHEDULED_DIM_BLANK, true)).toBe(0);
    expect(pageDimOpacity(SCREENSAVER_SCREEN, true)).toBe(0);
  });

  it('still draws black for asleep, and the dim under the clock', () => {
    expect(pageDimOpacity(ASLEEP, true)).toBe(1);
    expect(pageDimOpacity(IDLE_DIM_CLOCK, true)).toBe(0.8);
  });

  it('never dims twice: the page and the backlight together come to the level asked for', () => {
    for (const light of [ACTIVE, IDLE_DIM_CLOCK, SCHEDULED_DIM_BLANK, SCREENSAVER_SCREEN, CHOSEN_60]) {
      const together = wallAppMessage(light).brightness * (1 - pageDimOpacity(light, true));
      expect(together).toBeCloseTo(1 - light.dimOpacity, 5);
    }
  });
});

describe('postToWallApp', () => {
  const message = { brightness: 0.6, state: 'dimmed' as const };

  it('hands the message to the iPhone and iPad bridge as an object', () => {
    const postMessage = vi.fn();
    const page = { webkit: { messageHandlers: { [WALL_APP_BRIDGE.ios]: { postMessage } } } };
    expect(postToWallApp(page, message)).toBe(true);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledWith({ brightness: 0.6, state: 'dimmed' });
  });

  it('hands the message to the Android bridge as JSON text', () => {
    const postMessage = vi.fn();
    expect(postToWallApp({ [WALL_APP_BRIDGE.android]: { postMessage } }, message)).toBe(true);
    expect(postMessage).toHaveBeenCalledWith('{"brightness":0.6,"state":"dimmed"}');
  });

  it('uses the names the contract gives', () => {
    expect(WALL_APP_BRIDGE).toEqual({ ios: 'hsWall', android: 'HomeScreensWall' });
  });

  it('is false with no bridge', () => {
    expect(postToWallApp({}, message)).toBe(false);
    expect(postToWallApp(null, message)).toBe(false);
    expect(postToWallApp(undefined, message)).toBe(false);
    expect(postToWallApp({ webkit: {} }, message)).toBe(false);
    expect(postToWallApp({ webkit: { messageHandlers: {} } }, message)).toBe(false);
    expect(postToWallApp({ webkit: { messageHandlers: { someOtherHandler: { postMessage: vi.fn() } } } }, message)).toBe(false);
    expect(postToWallApp({ [WALL_APP_BRIDGE.android]: 'not a bridge' }, message)).toBe(false);
  });

  it('is false, and throws nothing, when the bridge throws', () => {
    const boom = () => { throw new Error('gone'); };
    expect(postToWallApp({ webkit: { messageHandlers: { [WALL_APP_BRIDGE.ios]: { postMessage: boom } } } }, message)).toBe(false);
    expect(postToWallApp({ [WALL_APP_BRIDGE.android]: { postMessage: boom } }, message)).toBe(false);
    const page = {};
    Object.defineProperty(page, 'webkit', { get: boom });
    Object.defineProperty(page, WALL_APP_BRIDGE.android, { get: boom });
    expect(postToWallApp(page, message)).toBe(false);
  });
});
