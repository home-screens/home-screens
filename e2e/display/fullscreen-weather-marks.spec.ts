import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { putConfig } from '../helpers/api';
import { stubModuleData } from '../helpers/stubs';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';

/**
 * Headings are clipped so a long one can end in dots, and the clip used to sit
 * so close to the letters that it cut the marks off capitals: "LUFTQUALITÄT",
 * "MÅNE", "WSCHÓD". This asks the font how high such a capital reaches and
 * compares that with every box around it that clips, the page's own included.
 */
const CASES = [
  { locale: 'de-DE', heading: 'Gefühlt' },
  { locale: 'nb-NO', heading: 'Måne' },
  { locale: 'pl-PL', heading: 'Jakość powietrza' },
];

/** The texts whose marks are cut, and how many were looked at. */
function cutMarks(root: Locator) {
  return root.evaluate((el) => {
    const ink = document.createElement('canvas').getContext('2d')!;
    const cut: string[] = [];
    let checked = 0;
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const own = n.parentElement!;
      const style = getComputedStyle(own);
      if (!/\p{L}/u.test(n.textContent ?? '') || own.closest('svg')) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const line = range.getClientRects()[0];
      if (!line) continue;
      checked += 1;
      ink.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const m = ink.measureText('ÅÄŻÉÜ');
      const inkTop = line.top + m.fontBoundingBoxAscent - m.actualBoundingBoxAscent;
      for (let box: Element | null = own; box; box = box === el ? null : box.parentElement) {
        if (getComputedStyle(box).overflowY === 'visible') continue;
        if (box.getBoundingClientRect().top + box.clientTop > inkTop + 0.5) {
          cut.push(n.textContent!);
          break;
        }
      }
    }
    return { cut, checked };
  });
}

async function openView(page: Page, request: APIRequestContext, view: string, settings: Record<string, unknown>, config: Record<string, unknown> = {}) {
  const mod = buildModuleInstance('fullscreen-weather', { view, locationLabel: 'Århus', ...config });
  // The card covers the display it is on, so its shape is the display's.
  if (settings.displayWidth) mod.size = { w: Number(settings.displayWidth), h: Number(settings.displayHeight) };
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [mod])],
    settings: { ...matrixSettings(), ...settings },
  }));
  await page.goto('/display');
  const root = page.getByTestId('fullscreen-weather');
  await expect(root.locator('[data-fit-settled="true"]')).toHaveCount(1);
  await expect(root).toContainText('Århus');
  return root;
}

for (const { locale, heading } of CASES) {
  for (const view of ['conditions', 'forecast']) {
    test(`${view} headings keep the marks above capitals in ${locale}`, async ({ page, request }) => {
      await stubModuleData(page);
      const root = await openView(page, request, view, { locale });
      if (view === 'conditions') await expect(root).toContainText(heading);
      const { cut, checked } = await cutMarks(root);
      expect(checked).toBeGreaterThan(1);
      expect(cut).toEqual([]);
    });
  }
}

// The place name is the first line on the page, and grows with the text size.
for (const [width, height] of [[1920, 1080], [800, 480]]) {
  for (const typographySize of ['medium', 'large', '4x-large']) {
    test(`the place name keeps its ring in landscape at ${width}x${height}, text ${typographySize}`, async ({ page, request }) => {
      await stubModuleData(page);
      await page.setViewportSize({ width, height });
      for (const view of ['conditions', 'forecast']) for (const locale of ['sv-SE', 'de-DE']) {
        const root = await openView(page, request, view, { locale, displayWidth: width, displayHeight: height, displayTransform: 'normal' }, { typographySize });
        expect((await cutMarks(root)).cut, `${view} ${locale}`).toEqual([]);
      }
    });
  }
}

for (const [width, height] of [[800, 480], [1920, 1080], [1080, 1920]]) {
  test(`week keeps the mark on Åskväder at ${width}x${height}`, async ({ page, request }) => {
    await stubModuleData(page, {
      overrides: {
        weather: {
          hourly: [{ time: '2099-07-07T12:00:00Z', temp: 72, feelsLike: 70, humidity: 55, icon: 'cloud-lightning', description: 'Thunderstorm', conditionKey: 'thunderstorm', windSpeed: 8 }],
          forecast: Array.from({ length: 7 }, (_, i) => ({
            date: `2099-07-${String(7 + i).padStart(2, '0')}`, high: 78, low: 61, icon: 'cloud-lightning', description: 'Thunderstorm', conditionKey: 'thunderstorm',
          })),
        },
      },
    });
    await page.setViewportSize({ width, height });
    const root = await openView(page, request, 'week', { locale: 'sv-SE', displayWidth: width, displayHeight: height, displayTransform: 'normal' });
    await expect(root.getByTestId('fsw-week-day').getByText('Åskväder', { exact: true })).toHaveCount(7);
    expect((await cutMarks(root)).cut).toEqual([]);
  });
}
