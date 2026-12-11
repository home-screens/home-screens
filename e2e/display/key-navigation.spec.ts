import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { renderOnDisplay } from '../helpers/display';
import { SETTLE_MS } from '../helpers/timing';

/**
 * Keys for a wall with a small keyboard or a remote in place of a
 * touchscreen: arrows and Page Up / Page Down change screens, up and down
 * change the brightness, S sleeps. Exercises useKeyNavigation's wiring in
 * ScreenRotator; the key table itself is unit-tested in
 * src/lib/__tests__/wall-keys.test.ts.
 *
 * Timing convention matches swipe-navigation.spec.ts: negative claims use a
 * bounded wait, positive claims a generous expect.
 */

const A = 'KEY SCREEN A';
const B = 'KEY SCREEN B';
const C = 'KEY SCREEN C';

/** Three screens, rotation frozen: these tests are about the keys. */
function frozenConfig() {
  return baseConfig({
    screens: [
      makeScreen('a', 'A', [textModule(A)]),
      makeScreen('b', 'B', [textModule(B)]),
      makeScreen('c', 'C', [textModule(C)]),
    ],
    settings: { rotationIntervalMs: 3_600_000 },
  });
}

/**
 * The black layer's target opacity: 0 at full brightness, 1 asleep. Read from
 * the inline style, not the computed one, which is mid-way through the
 * layer's one-second fade.
 */
async function darkness(page: Page): Promise<number> {
  const layer = page.locator('div[style*="z-index: 9997"] > div').first();
  // An awake wall at full brightness draws no layer at all.
  if ((await layer.count()) === 0) return 0;
  return layer.evaluate((el) => Number((el as HTMLElement).style.opacity));
}

test('the right arrow and Page Down go to the next screen', async ({ page, request }) => {
  await renderOnDisplay(page, request, frozenConfig());
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(B, { exact: true })).toBeVisible();
  await page.keyboard.press('PageDown');
  await expect(page.getByText(C, { exact: true })).toBeVisible();
});

test('the left arrow and Page Up go to the previous screen, wrapping to the last', async ({ page, request }) => {
  await renderOnDisplay(page, request, frozenConfig());
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.keyboard.press('ArrowLeft');
  await expect(page.getByText(C, { exact: true })).toBeVisible();
  await page.keyboard.press('PageUp');
  await expect(page.getByText(B, { exact: true })).toBeVisible();
});

test('a held arrow changes the screen once', async ({ page, request }) => {
  await renderOnDisplay(page, request, frozenConfig());
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  // A second down() without an up() is what a held key sends: a repeat.
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  await expect(page.getByText(B, { exact: true })).toBeVisible();
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByText(B, { exact: true })).toBeVisible();
  await expect(page.getByText(C, { exact: true })).toHaveCount(0);
});

test('up and down change the brightness a step at a time and never black the wall out', async ({ page, request }) => {
  await renderOnDisplay(page, request, frozenConfig());
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.keyboard.press('ArrowDown');
  await expect.poll(() => darkness(page)).toBeCloseTo(0.1);
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => darkness(page)).toBeCloseTo(0.2);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => darkness(page)).toBeCloseTo(0.1);

  // A dimmer wall still answers to its keys, and the floor is one step above black.
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown');
  await expect.poll(() => darkness(page)).toBeCloseTo(0.9);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(B, { exact: true })).toBeVisible();
});

test('S sleeps, and the key that wakes the wall only wakes it', async ({ page, request }) => {
  await renderOnDisplay(page, request, frozenConfig());
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.keyboard.press('s');
  await expect.poll(() => darkness(page)).toBe(1);
  // The S itself must not count as someone at the wall and wake it again.
  await page.waitForTimeout(SETTLE_MS);
  expect(await darkness(page)).toBe(1);

  await page.keyboard.press('ArrowRight');
  await expect.poll(() => darkness(page)).toBe(0);
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByText(A, { exact: true })).toBeVisible();
  await expect(page.getByText(B, { exact: true })).toHaveCount(0);

  // Once it is awake the same key moves on.
  await page.waitForTimeout(500);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(B, { exact: true })).toBeVisible();
});

test('a key pressed with Alt is left to the browser', async ({ page, request }) => {
  await renderOnDisplay(page, request, frozenConfig());
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.keyboard.press('Alt+ArrowRight');
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByText(A, { exact: true })).toBeVisible();
  await expect(page.getByText(B, { exact: true })).toHaveCount(0);
});
