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
