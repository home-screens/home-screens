import { test, expect } from '../fixtures';
import { getConfig, putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';

/**
 * The back button of a screen that shows only when opened: the look and the
 * corner are chosen in the screen's settings, the canvas draws what the wall
 * will, and the default (wide bar, bottom left) is saved as nothing at all.
 */

test('the look and corner of the back button are saved and drawn on the canvas', async ({ page, request }) => {
  await putConfig(request, baseConfig({
    screens: [
      makeScreen('kitchen', 'Kitchen', [{ ...textModule('KITCHEN'), openButtonScreen: 'recipes' }]),
      makeScreen('recipes', 'Recipe Book', [textModule('RECIPE BOOK')], { rotation: 'opened', goBackAfterMs: 0 }),
    ],
  }));
  const saved = async () => (await getConfig(request)).screens.find((screen) => screen.id === 'recipes')?.backButton;

  await page.goto('/editor?screen=recipes');
  const chip = page.getByTestId('opened-screen-back');
  await expect(chip).toHaveAttribute('data-look', 'banner');

  await page.getByTestId('screen-back-look-small').click();
  await page.getByTestId('screen-back-corner-top-right').click();
  await expect(chip).toHaveAttribute('data-look', 'small');
  await expect.poll(saved).toEqual({ look: 'small', corner: 'top-right' });

  // None on a screen that stays until Back is tapped, with nothing else
  // leading away: the page says the wall keeps a small button, and the
  // canvas shows it.
  await page.getByTestId('screen-back-look-none').click();
  await expect(page.getByTestId('screen-back-none-stuck')).toBeVisible();
  await expect(chip).toHaveAttribute('data-look', 'small');
  await expect.poll(saved).toEqual({ look: 'none', corner: 'top-right' });

  // The wide bar has no corner, and the default is not written down.
  await page.getByTestId('screen-back-look-banner').click();
  await expect(chip).toHaveAttribute('data-look', 'banner');
  await expect.poll(saved).toEqual({ corner: 'top-right' });
});
