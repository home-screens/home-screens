/**
 * The oldest Chromium the wall is built to draw properly (a 2022 Samsung TV).
 * `old-browser-polyfills.ts` and the build target in package.json aim at the
 * same number; `npm run test:e2e:old-browser` runs the wall in it.
 */
export const WALL_MIN_CHROMIUM = 85;

/**
 * Whether a wall's reported Chromium version is older than the wall is built
 * for. A wall that is not Chromium (Firefox, Safari) reports no version and
 * is never called old: the floor says nothing about those browsers.
 */
export function isWallBrowserTooOld(chromiumVersion: string | null | undefined): boolean {
  if (!chromiumVersion) return false;
  const major = Number.parseInt(chromiumVersion, 10);
  return Number.isFinite(major) && major > 0 && major < WALL_MIN_CHROMIUM;
}

/**
 * The Chromium a Samsung TV's web engine is built on, for the model years
 * whose browser names only its Tizen version (`Version/5.0`), from Samsung's
 * Web Engine Specifications. Tizen 2.4 and older are WebKit, not Chromium.
 */
const TIZEN_CHROMIUM: Readonly<Record<string, string>> = { '3.0': '47', '4.0': '56', '5.0': '63' };

/**
 * The Chromium version a browser's user agent gives, or null when it is not
 * Chromium. Most say `Chrome/<version>`. A Samsung TV's own web engine does
 * not: from 2020 (Tizen 5.5) it puts the bare version before its Tizen
 * version (`85.0.4183.93/6.5 TV Safari`), and up to 2019 only the Tizen
 * version, which `TIZEN_CHROMIUM` turns into the Chromium major.
 */
export function chromiumVersionFromUserAgent(userAgent: string): string | null {
  const chrome = /Chrome\/([0-9.]+)/.exec(userAgent);
  if (chrome) return chrome[1];
  const tizen = /\bTizen ([0-9]+\.[0-9]+)/.exec(userAgent);
  if (!tizen) return null;
  const bare = /\(KHTML, like Gecko\) ([0-9]+(?:\.[0-9]+)+)\/[0-9.]+ TV Safari\//.exec(userAgent);
  if (bare) return bare[1];
  return TIZEN_CHROMIUM[tizen[1]] ?? null;
}
