import { test, expect } from '../fixtures';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { putConfig } from '../helpers/api';
import { stubModuleData } from '../helpers/stubs';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';

/**
 * What the wall needs from the build to run in a smart TV's own browser
 * (Chromium 85 and up, see "Older wall browsers" in
 * src/components/modules/CLAUDE.md). Each probe passes in today's browser as
 * well, so this runs with the rest of the display project; the point of it is
 * the `old-browser` project (`npm run test:e2e:old-browser`), which runs this
 * file and every module view in a real Chromium 85.
 *
 * The probes put a plain element on the wall page and read what the browser
 * made of it. A missing build step shows as a style that never applied.
 */
test('the wall page gives an old browser its styles, colours, shapes and functions', async ({ page, request }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await stubModuleData(page);
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [buildModuleInstance('clock')])],
    settings: matrixSettings(),
  }));
  await page.goto('/display');
  await expect(page.locator('[data-module-type="clock"]').first()).toBeVisible();

  await page.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'floor-probe';
    host.className = 'relative';
    host.style.cssText = 'width:400px;height:200px;color:rgb(10, 20, 30)';
    host.innerHTML = [
      // Tailwind lives in cascade layers, spacing steps hold a var(), and
      // filters and fixed-width digits are built from empty var() fallbacks.
      '<div id="probe-class" class="absolute inset-x-4 px-2 py-2 tabular-nums brightness-75"></div>',
      // An inline mix as mixSafe writes it.
      '<div id="probe-mix" style="background: var(--hsm-probe1, color-mix(in srgb, rgb(255, 0, 0) 50%, transparent))"></div>',
      // A box as aspectBox writes it.
      '<div id="probe-ratio" style="width: 120px; aspect-ratio: 4 / 3; --hsr: 1.3333"></div>',
    ].join('');
    document.body.appendChild(host);
  });

  // Both fallbacks look again a moment after the page changes.
  await expect.poll(() => page.evaluate(() => document.getElementById('probe-ratio')!.offsetHeight)).toBe(90);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.getElementById('probe-mix')!).backgroundColor.replace(/\s/g, '')))
    .toMatch(/^(rgba\(255,0,0,0\.5\d*\)|color\(srgb100\/0\.5\))$/);

  const seen = await page.evaluate(() => {
    const style = getComputedStyle(document.getElementById('probe-class')!);
    return {
      position: style.position,
      left: style.left,
      right: style.right,
      paddingLeft: style.paddingLeft,
      paddingTop: style.paddingTop,
      digits: style.fontVariantNumeric,
      filter: style.filter,
      functions: [
        typeof [].findLastIndex, typeof [].at, typeof [].toSorted, typeof Object.hasOwn,
        typeof structuredClone, typeof AbortSignal.timeout, typeof AbortSignal.any,
      ].join(' '),
    };
  });
  expect(seen).toEqual({
    position: 'absolute',
    left: '16px',
    right: '16px',
    paddingLeft: '8px',
    paddingTop: '8px',
    digits: 'tabular-nums',
    filter: 'brightness(0.75)',
    functions: 'function function function function function function function',
  });
  expect(pageErrors).toEqual([]);
});
