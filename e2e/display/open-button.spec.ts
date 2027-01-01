import { test, expect } from '../fixtures';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { renderOnDisplay } from '../helpers/display';
import type { ScreenBackButton } from '@/types/config';

/**
 * A module's open button and a screen that shows only when opened: the
 * button carries the target screen's name, a tap shows that screen with a
 * back chip, the screen never takes a turn of its own, and the display goes
 * back where it came from after the screen's quiet time or on the chip.
 */

function config(goBackAfterMs: number, backButton?: ScreenBackButton) {
  return baseConfig({
    screens: [
      makeScreen('kitchen', 'Kitchen', [
        textModule('KITCHEN', { position: { x: 100, y: 100 } }),
        {
          ...buildModuleInstance('meal-planner'),
          position: { x: 100, y: 400 },
          size: { w: 880, h: 700 },
          openButtonScreen: 'recipes',
        },
      ]),
      makeScreen('weather', 'Weather', [textModule('WEATHER PAGE', { position: { x: 100, y: 100 } })]),
      makeScreen('recipes', 'Recipe Book', [
        textModule('RECIPE BOOK', { position: { x: 100, y: 100 } }),
        // Reaches the frame's bottom: it gives up the strip the back chip sits on.
        textModule('LAST ROW', { position: { x: 0, y: 1700 }, size: { w: 1080, h: 220 } }),
      ], { rotation: 'opened', goBackAfterMs, backButton }),
    ],
    settings: { rotationIntervalMs: 60_000 },
  });
}

test('the button names its screen, opens it with a back chip, and the chip returns', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(60_000));
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();

  // The opened-only screen has no dot: two screens rotate.
  const dots = page.getByTestId('pagination-dots').getByRole('button');
  await expect(dots).toHaveCount(2);

  const button = page.getByTestId('open-screen-button');
  await expect(button).toHaveAttribute('aria-label', 'Open Recipe Book');
  await expect(button).toContainText('Recipe Book');
  // The card keeps its content clear of the pill: its bottom padding grows
  // by the pill's height, so the content box ends above the pill.
  const card = page.locator('[data-module-type="meal-planner"] [data-module-card]');
  // The loading card is swapped for the real one when the meals arrive;
  // measure the real one, not a card that is gone by the time it is read.
  await expect(card).toContainText('This week');
  const padding = await card.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { top: parseFloat(cs.paddingTop), bottom: parseFloat(cs.paddingBottom) };
  });
  const pill = (await button.boundingBox())!;
  expect(padding.bottom).toBeGreaterThanOrEqual(padding.top + pill.height);

  await button.click();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();
  await expect(page.getByText('KITCHEN', { exact: true })).toBeHidden();
  const chip = page.getByRole('button', { name: 'Back to Kitchen' });
  await expect(chip).toBeVisible();
  await expect(page.getByTestId('pagination-dots')).toBeHidden();
  // Drawn inside the display frame, so it scales with the wall: at 1080 wide
  // it is the frame's own 72 px tall, inset from the bottom-left corner.
  const chipBox = (await chip.boundingBox())!;
  expect(Math.round(chipBox.height)).toBe(72);
  expect(chipBox.x).toBeGreaterThan(30);
  const lastRow = (await page.locator('[data-module-id="text-last-row"]').boundingBox())!;
  expect(lastRow.y + lastRow.height).toBeLessThanOrEqual(chipBox.y);
  // The status report has no rotation index for a screen with no turn.
  const status = await request.get('/api/display/status').then((r) => r.json());
  expect(status.currentScreen).toMatchObject({ id: 'recipes', index: -1 });

  await chip.click();
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeHidden();
  await expect(dots).toHaveCount(2);
});

test('the quiet time takes the display back on its own, and a touch starts it again', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(2_000));
  await page.getByTestId('open-screen-button').click();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();

  // A touch a second in restarts the count: still up after the original
  // two seconds would have passed.
  await page.waitForTimeout(1_200);
  await page.getByText('RECIPE BOOK', { exact: true }).click();
  await page.waitForTimeout(1_200);
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();

  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible({ timeout: 4_000 });
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeHidden();
});

test('a quiet time of 0 stays until someone moves on, and a flick means back', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(0));
  await page.getByTestId('open-screen-button').click();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();
  await page.waitForTimeout(2_500);
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();

  // A sideways flick on an opened screen goes back where the display came
  // from, never to the next screen in the rotation.
  await page.mouse.move(800, 1000);
  await page.mouse.down();
  await page.mouse.move(300, 1000, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();
  await expect(page.getByText('WEATHER PAGE', { exact: true })).toBeHidden();
});

test('Escape goes back, and a quick second tap on the button does nothing on the screen it opened', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(60_000));
  const button = page.getByTestId('open-screen-button');
  await button.dblclick();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();
  // The second click landed inside the guard: still on the book, chip up.
  await expect(page.getByRole('button', { name: 'Back to Kitchen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();
});

test('the chip carries a line that empties over the last seconds', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(60_000));
  await page.getByTestId('open-screen-button').click();
  await expect(page.getByTestId('opened-screen-leaving')).toBeAttached();
});

test('the small button sits in its corner, has no words, and gives the screen its whole height', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(60_000, { look: 'small', corner: 'top-right' }));
  await page.getByTestId('open-screen-button').click();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();

  const back = page.getByRole('button', { name: 'Back to Kitchen' });
  await expect(back).toBeVisible();
  await expect(back).toHaveText('');
  await expect(page.getByTestId('opened-screen-back')).toHaveAttribute('data-look', 'small');
  const box = (await back.boundingBox())!;
  expect(Math.round(box.width)).toBe(72);
  expect(Math.round(box.height)).toBe(72);
  // Top-right of the 1080 wide frame, inset like the wide bar's button.
  expect(Math.round(box.x + box.width)).toBe(1080 - 44);
  expect(Math.round(box.y)).toBe(44);
  // Nothing is given up for it: the last row still reaches the bottom edge.
  const lastRow = (await page.locator('[data-module-id="text-last-row"]').boundingBox())!;
  expect(Math.round(lastRow.y + lastRow.height)).toBe(1920);
  // The warning that the screen is about to leave is on the small button too.
  await expect(page.getByTestId('opened-screen-leaving')).toBeAttached();

  await back.click();
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();
});

test('no back button shows on a screen that goes back by itself', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(2_000, { look: 'none' }));
  await page.getByTestId('open-screen-button').click();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();
  await expect(page.getByTestId('opened-screen-back')).toHaveCount(0);
  const lastRow = (await page.locator('[data-module-id="text-last-row"]').boundingBox())!;
  expect(Math.round(lastRow.y + lastRow.height)).toBe(1920);
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible({ timeout: 5_000 });
});

test('a screen with no other way out keeps a small button even when set to none', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(0, { look: 'none' }));
  await page.getByTestId('open-screen-button').click();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();
  await expect(page.getByTestId('opened-screen-back')).toHaveAttribute('data-look', 'small');
  await page.getByRole('button', { name: 'Back to Kitchen' }).click();
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();
});

test('a phone command reaches a screen that shows only when opened', async ({ page, request }) => {
  await renderOnDisplay(page, request, config(60_000));
  const res = await request.post('/api/display/goto-screen', { data: { screen: 'Recipe Book' } });
  expect(res.ok()).toBe(true);
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Back to Kitchen' })).toBeVisible();
});

function cardConfig() {
  return baseConfig({
    screens: [
      makeScreen('kitchen', 'Kitchen', [
        {
          ...textModule('KITCHEN', { position: { x: 100, y: 100 }, size: { w: 880, h: 400 } }),
          openButtonScreen: 'recipes',
          openWith: 'card' as const,
        },
        {
          // Takes taps of its own, so "card" is read as the button.
          ...buildModuleInstance('meal-planner'),
          position: { x: 100, y: 700 },
          size: { w: 880, h: 700 },
          openButtonScreen: 'recipes',
          openWith: 'card' as const,
        },
      ]),
      makeScreen('weather', 'Weather', [textModule('WEATHER PAGE', { position: { x: 100, y: 100 } })]),
      makeScreen('recipes', 'Recipe Book', [textModule('RECIPE BOOK', { position: { x: 100, y: 100 } })], { rotation: 'opened', goBackAfterMs: 60_000 }),
    ],
    settings: { rotationIntervalMs: 60_000 },
  });
}

test('a card set to open with a tap opens its screen from anywhere on it, with a corner mark and no button', async ({ page, request }) => {
  await renderOnDisplay(page, request, cardConfig());
  const textCard = page.locator('[data-module-id="text-kitchen"]');
  await expect(textCard.getByText('KITCHEN', { exact: true })).toBeVisible();
  const card = textCard.getByTestId('open-screen-card');
  await expect(card).toHaveAttribute('aria-label', 'Open Recipe Book');
  await expect(textCard.getByTestId('open-screen-mark')).toBeVisible();
  await expect(textCard.getByTestId('open-screen-button')).toHaveCount(0);
  // The whole box is the target.
  const box = (await textCard.boundingBox())!;
  const target = (await card.boundingBox())!;
  expect(Math.round(target.width)).toBe(Math.round(box.width));
  expect(Math.round(target.height)).toBe(Math.round(box.height));
  // A card that takes taps of its own keeps its button.
  await expect(page.locator('[data-module-type="meal-planner"]').getByTestId('open-screen-button')).toBeVisible();

  // A tap far from the mark, in the card's top-left corner.
  await page.mouse.click(box.x + 40, box.y + 40);
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Kitchen' }).click();
  await expect(page.getByText('KITCHEN', { exact: true })).toBeVisible();
});

test('a flick that starts on a tap-to-open card changes screens and opens nothing', async ({ page, request }) => {
  await renderOnDisplay(page, request, cardConfig());
  const box = (await page.locator('[data-module-id="text-kitchen"]').boundingBox())!;
  await page.mouse.move(box.x + box.width - 60, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 200, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByText('WEATHER PAGE', { exact: true })).toBeVisible();
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeHidden();
});

test('a card with its arrow switched off still opens its screen from anywhere on it, with no mark', async ({ page, request }) => {
  const config = cardConfig();
  const kitchen = config.screens[0];
  kitchen.modules = kitchen.modules.map((m) => (m.type === 'text' ? { ...m, openCardArrow: false } : m));
  await renderOnDisplay(page, request, config);
  const textCard = page.locator('[data-module-id="text-kitchen"]');
  await expect(textCard.getByText('KITCHEN', { exact: true })).toBeVisible();
  const card = textCard.getByTestId('open-screen-card');
  await expect(card).toHaveAttribute('aria-label', 'Open Recipe Book');
  await expect(textCard.getByTestId('open-screen-mark')).toHaveCount(0);
  await expect(textCard.getByTestId('open-screen-button')).toHaveCount(0);
  await card.click({ position: { x: 40, y: 40 } });
  await expect(page.getByText('RECIPE BOOK', { exact: true })).toBeVisible({ timeout: 10_000 });
});
