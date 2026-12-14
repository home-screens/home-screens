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

/**
 * The build flattens Tailwind's layers for these browsers, so every rule it
 * processed carries its layer's weight. A class rule it never saw (a module's
 * own `<style>` block, like the full-screen calendar's header, or a plugin's
 * stylesheet) carries none, and must still beat Tailwind's reset and element
 * defaults, as it does where the browser keeps the layers.
 */
test('a style block the build never saw keeps its spacing and borders over Tailwind\'s reset', async ({ page, request }) => {
  await stubModuleData(page);
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [buildModuleInstance('fullscreen-calendar')])],
    settings: matrixSettings(),
  }));
  await page.goto('/display');
  const header = page.locator('.fsc-header');
  await expect(header).toBeVisible();
  // The weather pill comes with the stubbed weather; the view's name shows when its buttons do not.
  await expect(header.locator('.fsc-weather-pill, .fsc-view-badge').first()).toBeVisible();

  const calendar = await header.evaluate((el) => {
    const style = getComputedStyle(el);
    const pills = Array.from(el.querySelectorAll('.fsc-weather-pill, .fsc-stale-pill, .fsc-view-badge'))
      .map((pill) => parseFloat(getComputedStyle(pill).paddingLeft));
    return {
      // `padding: 0 1.5%` of the module's width, and `border-bottom: 1px`.
      paddingShare: Math.round((parseFloat(style.paddingLeft) / (el as HTMLElement).offsetWidth) * 1000) / 10,
      borderBottom: style.borderBottomWidth,
      pills: pills.length,
      unpaddedPills: pills.filter((px) => px === 0).length,
    };
  });
  expect(calendar.paddingShare).toBeCloseTo(1.5, 0);
  expect(calendar.borderBottom).toBe('1px');
  expect(calendar.pills).toBeGreaterThan(0);
  expect(calendar.unpaddedPills).toBe(0);

  // A plugin's own rules, added the way a plugin bundle adds them.
  const plugin = await page.evaluate(() => {
    const sheet = document.createElement('style');
    sheet.textContent = [
      '.floor-own { padding: 6px; margin: 4px; border: 2px solid rgb(1, 2, 3); }',
      '.floor-own-button { background-color: rgb(4, 5, 6); padding: 3px; }',
      '.floor-own-list { list-style-type: disc; }',
    ].join('\n');
    document.head.appendChild(sheet);
    const host = document.createElement('div');
    host.innerHTML = '<div class="floor-own"></div><button class="floor-own-button">Go</button><ul class="floor-own-list"><li>x</li></ul>';
    document.body.appendChild(host);
    const box = getComputedStyle(host.querySelector('.floor-own')!);
    const button = getComputedStyle(host.querySelector('.floor-own-button')!);
    return {
      padding: box.paddingLeft,
      margin: box.marginTop,
      border: box.borderTopWidth,
      buttonBackground: button.backgroundColor,
      buttonPadding: button.paddingLeft,
      list: getComputedStyle(host.querySelector('.floor-own-list')!).listStyleType,
    };
  });
  expect(plugin).toEqual({
    padding: '6px',
    margin: '4px',
    border: '2px',
    buttonBackground: 'rgb(4, 5, 6)',
    buttonPadding: '3px',
    list: 'disc',
  });
});
