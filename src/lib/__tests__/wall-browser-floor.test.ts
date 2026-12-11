import { describe, expect, it } from 'vitest';
import { chromiumVersionFromUserAgent, isWallBrowserTooOld, WALL_MIN_CHROMIUM } from '../wall-browser-floor';

describe('isWallBrowserTooOld', () => {
  it('calls a browser under the floor old', () => {
    expect(isWallBrowserTooOld('79.0.3945.79')).toBe(true);
    expect(isWallBrowserTooOld(`${WALL_MIN_CHROMIUM - 1}.0.0.0`)).toBe(true);
  });

  it('leaves the floor itself and anything newer alone', () => {
    expect(isWallBrowserTooOld(`${WALL_MIN_CHROMIUM}.0.4183.0`)).toBe(false);
    expect(isWallBrowserTooOld('153.0.0.0')).toBe(false);
  });

  it('says nothing about a wall that is not Chromium or sent no version', () => {
    expect(isWallBrowserTooOld(null)).toBe(false);
    expect(isWallBrowserTooOld(undefined)).toBe(false);
    expect(isWallBrowserTooOld('')).toBe(false);
    expect(isWallBrowserTooOld('unknown')).toBe(false);
  });
});

describe('chromiumVersionFromUserAgent', () => {
  // Samsung's own strings, from its "Retrieving Platform Information" guide.
  const samsungTv = (tizen: string, engine: string) =>
    `Mozilla/5.0 (SMART-TV; LINUX; Tizen ${tizen}) AppleWebKit/537.36 (KHTML, like Gecko) ${engine} TV Safari/537.36`;

  it('reads the Chrome token most browsers send', () => {
    expect(chromiumVersionFromUserAgent('Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')).toBe('131.0.0.0');
    expect(chromiumVersionFromUserAgent('Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager')).toBe('79.0.3945.79');
  });

  it('reads a Samsung TV that names its Chromium without the Chrome token', () => {
    expect(chromiumVersionFromUserAgent(samsungTv('6.5', '85.0.4183.93/6.5'))).toBe('85.0.4183.93');
    expect(chromiumVersionFromUserAgent(samsungTv('5.5', '69.0.3497.106.1/5.5'))).toBe('69.0.3497.106.1');
    expect(chromiumVersionFromUserAgent(samsungTv('9.0', '120.0.6099.5/9.0'))).toBe('120.0.6099.5');
    expect(isWallBrowserTooOld(chromiumVersionFromUserAgent(samsungTv('6.0', '76.0.3809.146/6.0')))).toBe(true);
    expect(isWallBrowserTooOld(chromiumVersionFromUserAgent(samsungTv('6.5', '85.0.4183.93/6.5')))).toBe(false);
  });

  it('works out the Chromium of an older Samsung TV that names only its Tizen version', () => {
    expect(chromiumVersionFromUserAgent(samsungTv('5.0', 'Version/5.0'))).toBe('63');
    expect(chromiumVersionFromUserAgent(samsungTv('4.0', 'Version/4.0'))).toBe('56');
    expect(isWallBrowserTooOld(chromiumVersionFromUserAgent(samsungTv('4.0', 'Version/4.0')))).toBe(true);
  });

  it('prefers the Chrome token of the Samsung browser app', () => {
    expect(chromiumVersionFromUserAgent('Mozilla/5.0 (SMART-TV; Linux; Tizen 5.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/2.2 Chrome/63.0.3239.84 TV Safari/537.36')).toBe('63.0.3239.84');
  });

  it('gives no version for a browser that is not Chromium', () => {
    expect(chromiumVersionFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0')).toBeNull();
    expect(chromiumVersionFromUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBeNull();
    expect(chromiumVersionFromUserAgent('Mozilla/5.0 (SMART-TV; Linux; Tizen 2.4.0) AppleWebkit/538.1 (KHTML, like Gecko) Version/2.4.0 TV Safari/538.1')).toBeNull();
    expect(chromiumVersionFromUserAgent('')).toBeNull();
  });
});
