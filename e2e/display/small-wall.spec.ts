import { test, expect } from '../fixtures';
import type { APIRequestContext, Page } from '@playwright/test';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { seedMeals } from '../helpers/api';
import { renderOnDisplay } from '../helpers/display';
import { buildModuleInstance, matrixSettings } from '../helpers/module-fixtures';
import type { ModuleType } from '@/types/config';

/**
 * A TV's own browser often gives a page 960x540 to draw in. A full-screen view
 * there is the 1920x1080 one at half size. Controls keep a finger's size where
 * there are fingers.
 */
const SMALL = { width: 960, height: 540 };

async function show(page: Page, request: APIRequestContext, type: ModuleType, config: Record<string, unknown>) {
  const mod = { ...buildModuleInstance(type, config), size: { w: SMALL.width, h: SMALL.height } };
  await renderOnDisplay(page, request, baseConfig({
    screens: [makeScreen('one', 'One', [mod]), makeScreen('two', 'Two', [])],
    settings: { ...matrixSettings(), displayWidth: SMALL.width, displayHeight: SMALL.height, displayTransform: 'normal' },
  }));
}

for (const touch of [false, true]) {
  test.describe(touch ? 'a small touch wall' : 'a small TV', () => {
    test.use({ viewport: SMALL, hasTouch: touch });

    test('the week of meals is readable and its days all fit', async ({ page, request }) => {
      const d = new Date();
      const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      await seedMeals(request, {
        savedMeals: [{ id: 'taco', name: 'Taco Night', emoji: '🌮', prepTime: 25 }],
        plan: [{ date, slot: 'dinner', mealId: 'taco' }],
      });
      await show(page, request, 'fullscreen-meal-planner', { view: 'week' });
      await expect(page.locator('[data-fit-settled="true"]')).toBeVisible();
      const type = await page.getByTestId('fmp-week-name').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(type).toBeGreaterThan(10);
      const arrow = (await page.getByTestId('look-ahead-forward').boundingBox())!;
      if (touch) expect(arrow.width).toBeGreaterThanOrEqual(44);
      else expect(arrow.width).toBeLessThan(44);
    });

    test('the calendar has buttons for a finger only where there is one', async ({ page, request }) => {
      await show(page, request, 'fullscreen-calendar', { view: 'schedule', scheduleDaysToShow: 0 });
      const button = page.locator('[data-wall-view]').first();
      const box = (await button.boundingBox())!;
      if (touch) expect(box.height).toBeGreaterThanOrEqual(44);
      else expect(box.height).toBeLessThan(30);
    });
  });
}
