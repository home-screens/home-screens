import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';

/**
 * Where a countdown event's picture lands on the wall: behind the whole page
 * (what every picture did before the placement switch), or behind the
 * countdown's own card. The page's own picture tells the two apart.
 */

const WALL = '/starter-backgrounds/ocean.svg';
const ART = '/starter-day-art/birthday.svg';

/** An ISO instant `hours` from now; the countdown reads a Zoned instant as is. */
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

const screenWith = (event: Record<string, unknown>) => baseConfig({
  screens: [
    makeScreen('s', 'S', [buildModuleInstance('countdown', { view: 'next', events: [{ id: 'e1', name: 'TRIP', ...event }] })], { backgroundImage: WALL }),
  ],
});

/** The picture behind the whole page. While one picture fades into the next, the layer holds two. */
const pagePicture = (page: Page) => page.getByTestId('background-media-layer').locator('img');
/** The layers behind the page that show one picture. */
const pagePictureLayers = (page: Page, src: string) => page.getByTestId('background-media-layer').locator(`img[src="${src}"]`);
const cardArt = (page: Page) => page.locator('[data-module-card] [data-day-art]');

test("inside its window the next event's picture fills the screen", async ({ page, request }) => {
  await putConfig(request, screenWith({ date: inHours(72), backgroundImage: ART, backgroundFullscreenFromDays: 14 }));
  await page.goto('/display');
  await expect(page.getByText('TRIP')).toBeVisible();
  // The wall's own picture stays under the new one for the half-second crossfade, then leaves.
  await expect(pagePictureLayers(page, ART)).toHaveCount(1);
  await expect(pagePicture(page)).toHaveCount(1);
  await expect(pagePicture(page)).toHaveAttribute('src', ART);
  await expect(cardArt(page)).toHaveCount(0);
});

test('outside its window the picture stays behind the countdown and the screen keeps its own picture', async ({ page, request }) => {
  await putConfig(request, screenWith({ date: inHours(40 * 24), backgroundImage: ART, backgroundFullscreenFromDays: 14 }));
  await page.goto('/display');
  await expect(page.getByText('TRIP')).toBeVisible();
  await expect(cardArt(page)).toHaveCount(1);
  await expect(pagePicture(page)).toHaveAttribute('src', WALL);
});

test('with the switch off the picture never fills the screen, even right before the event', async ({ page, request }) => {
  await putConfig(request, screenWith({ date: inHours(3), backgroundImage: ART, backgroundFullscreen: false }));
  await page.goto('/display');
  await expect(page.getByText('TRIP')).toBeVisible();
  await expect(cardArt(page)).toHaveCount(1);
  await expect(pagePicture(page)).toHaveAttribute('src', WALL);
});

test('listing every event, the picture sits behind the next event only', async ({ page, request }) => {
  await putConfig(request, baseConfig({
    screens: [
      makeScreen('s', 'S', [buildModuleInstance('countdown', {
        view: 'all',
        events: [
          { id: 'e1', name: 'TRIP', date: inHours(72), backgroundImage: ART, backgroundFullscreen: false },
          { id: 'e2', name: 'LATER', date: inHours(40 * 24) },
        ],
      })], { backgroundImage: WALL }),
    ],
  }));
  await page.goto('/display');
  await expect(page.getByText('LATER')).toBeVisible();
  await expect(cardArt(page)).toHaveCount(1);
  await expect(pagePicture(page)).toHaveAttribute('src', WALL);
  // The picture covers the next event's rows and stops above the second event.
  const art = (await cardArt(page).boundingBox())!;
  const first = (await page.locator('[data-countdown-event]').nth(0).boundingBox())!;
  const second = (await page.locator('[data-countdown-event]').nth(1).boundingBox())!;
  expect(Math.abs(art.y - first.y)).toBeLessThan(1);
  expect(Math.abs(art.height - first.height)).toBeLessThan(1);
  expect(art.y + art.height).toBeLessThanOrEqual(second.y);
});
