import { test, expect } from '../fixtures';
import type { ModuleStyle } from '@/types/config';
import { DEFAULT_MODULE_STYLE } from '@/types/config';
import { getConfig, putConfig } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { autosaved } from '../helpers/editor';
import { stubModuleData } from '../helpers/stubs';

const PAPER: Partial<ModuleStyle> = { fontFamily: 'lora', textColor: '#1f2937', backgroundColor: 'rgba(255, 255, 255, 0.6)', borderRadius: 24 };

function mod(type: Parameters<typeof buildModuleInstance>[0], id: string, y: number, style: Partial<ModuleStyle> = {}) {
  return { ...buildModuleInstance(type), id, position: { x: 40, y }, size: { w: 400, h: 200 }, style: { ...DEFAULT_MODULE_STYLE, ...style } };
}

function threeScreens() {
  return baseConfig({
    screens: [
      makeScreen('screen-1', 'Home', [mod('clock', 'clock-1', 40, { ...PAPER, textScale: 150 }), mod('date', 'date-1', 280), mod('sticky-note', 'note-1', 520)]),
      makeScreen('screen-2', 'Family', [mod('date', 'date-2', 40), mod('text', 'text-2', 280)]),
      makeScreen('screen-3', 'Big', [buildModuleInstance('fullscreen-calendar')]),
    ],
  });
}

test.describe('changing the look in one go', () => {
  test.beforeEach(async ({ page }) => {
    await stubModuleData(page, { blockExternal: true });
  });

  test('a module gives its look to the others on its screen, and Undo takes it back', async ({ page, request }) => {
    await putConfig(request, threeScreens());
    await page.goto('/editor');
    await page.locator('[data-module-id="clock-1"]').click({ position: { x: 12, y: 12 } });
    await page.getByRole('button', { name: 'Style', exact: true }).click();
    await expect(page.getByTestId('use-look-screen')).toContainText('1');
    await expect(page.getByTestId('use-look-every-screen')).toContainText('3');

    await autosaved(page, async () => page.getByTestId('use-look-screen').click());
    await expect(page.getByTestId('use-look-toast')).toContainText('1 module now looks like Clock. 1 was left as it is.');
    let home = (await getConfig(request)).screens[0].modules;
    expect(home[1].style).toMatchObject(PAPER);
    // Text size is the module's own, and a sticky note paints its own paper.
    expect(home[1].style.textScale).toBeUndefined();
    expect(home[2].style).toEqual(DEFAULT_MODULE_STYLE);
    await expect(page.getByTestId('use-look-screen')).toBeDisabled();

    await autosaved(page, async () => page.getByTestId('use-look-toast').getByRole('button', { name: 'Undo' }).click());
    home = (await getConfig(request)).screens[0].modules;
    expect(home[1].style).toEqual(DEFAULT_MODULE_STYLE);
    await expect(page.getByTestId('use-look-toast')).toHaveCount(0);
  });

  test('every screen asks first, then changes the modules that take a look', async ({ page, request }) => {
    await putConfig(request, threeScreens());
    await page.goto('/editor');
    await page.locator('[data-module-id="clock-1"]').click({ position: { x: 12, y: 12 } });
    await page.getByRole('button', { name: 'Style', exact: true }).click();
    await page.getByTestId('use-look-every-screen').click();
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Use this look on every screen?' });
    await expect(question).toContainText('This changes 3 modules across all your screens.');
    await question.getByRole('button', { name: 'Cancel' }).click();
    expect((await getConfig(request)).screens[1].modules[0].style).toEqual(DEFAULT_MODULE_STYLE);

    await page.getByTestId('use-look-every-screen').click();
    await autosaved(page, async () => question.getByRole('button', { name: 'Use this look' }).click());
    await expect(page.getByTestId('use-look-toast')).toContainText('3 modules now look like Clock. 2 were left as they are.');
    const screens = (await getConfig(request)).screens;
    expect(screens[0].modules[1].style).toMatchObject(PAPER);
    expect(screens[1].modules.map((m) => m.style.fontFamily)).toEqual(['lora', 'lora']);
    expect(screens[2].modules[0].style.fontFamily).not.toBe('lora');
  });

  test('a background goes to every screen with its shade, and the panel leads with Background', async ({ page, request }) => {
    const config = threeScreens();
    config.screens[0].backgroundImage = '/starter-backgrounds/ocean.svg';
    config.screens[0].shade = { enabled: true, style: 'even', strength: 30, color: '#000000' };
    config.screens[1].backgroundImage = '/starter-backgrounds/ember.svg';
    await putConfig(request, config);
    await page.goto('/editor');
    await expect(page.getByText('Select a module to edit')).toBeVisible();
    // Background sits above Screen settings.
    const background = await page.getByTestId('background-choose').boundingBox();
    const settings = await page.getByRole('button', { name: 'Screen settings', exact: true }).boundingBox();
    expect(background!.y).toBeLessThan(settings!.y);

    await page.getByTestId('background-every-screen').click();
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Use this background on every screen?' });
    await expect(question).toContainText('This gives Family and Big the same picture as Home');
    await autosaved(page, async () => question.getByRole('button', { name: 'Use on every screen' }).click());
    await expect(page.getByTestId('background-every-screen-toast')).toContainText('Every screen now has this background.');
    for (const screen of (await getConfig(request)).screens) {
      expect(screen.backgroundImage).toBe('/starter-backgrounds/ocean.svg');
      expect(screen.shade).toEqual(config.screens[0].shade);
    }
    await expect(page.getByTestId('background-every-screen')).toBeDisabled();
  });
});

test.describe('a wall that makes modules hard to read', () => {
  test.beforeEach(async ({ page }) => {
    await stubModuleData(page, { blockExternal: true });
  });

  test('the picker warns on a light wall, and one press switches the modules to dark text', async ({ page, request }) => {
    await putConfig(request, threeScreens());
    await page.goto('/editor');
    await expect(page.getByText('Select a module to edit')).toBeVisible();
    await expect(page.getByTestId('background-hard-to-read')).toHaveCount(0);

    await page.getByTestId('background-choose').click();
    const library = page.getByRole('dialog', { name: 'Pictures & videos' });
    // No full-screen view on this screen: Colors first, and a dark wall says nothing.
    await expect(library.getByTestId('builtin-group-color')).toHaveAttribute('aria-pressed', 'true');
    await library.getByTestId('starter-picture-ocean').click();
    await expect(library.getByTestId('picker-hint')).not.toHaveAttribute('data-tone', 'warning');
    await library.getByTestId('builtin-group-theme').click();
    await expect(library.getByTestId('builtin-group-note')).toContainText('white text on modules is hard to read');
    // This home has a full-screen view, so the wall of its theme says it matches.
    await expect(library.getByTestId('starter-picture-note')).toHaveText('Matches your full-screen views');
    await library.getByTestId('starter-picture-theme-mist').click();
    await expect(library.getByTestId('picker-hint')).toHaveAttribute('data-tone', 'warning');
    await autosaved(page, async () => library.getByTestId('picker-confirm').click());

    // The clock already has dark text on a light card; the date is the one that is hard to read.
    const notice = page.getByTestId('background-hard-to-read');
    await expect(notice).toContainText('White text is hard to read on this light wall.');
    await expect(notice).toContainText('1 module on this screen is hard to read.');
    await autosaved(page, async () => page.getByTestId('background-make-readable').click());
    await expect(page.getByTestId('background-readable-toast')).toContainText('1 module now has dark text.');
    await expect(notice).toHaveCount(0);
    const home = (await getConfig(request)).screens[0].modules;
    expect(home[1].style).toMatchObject({ textColor: '#1f2937', backgroundColor: 'rgba(255, 255, 255, 0.62)' });
    expect(home[0].style).toMatchObject(PAPER);
  });

  test('a screen with a full-screen view opens the picker on Theme walls', async ({ page, request }) => {
    const config = threeScreens();
    config.screens = [config.screens[2]];
    await putConfig(request, config);
    await page.goto('/editor');
    // Nothing is selected on arrival; a click on the canvas would select the view that fills it.
    await page.getByTestId('background-choose').click();
    const library = page.getByRole('dialog', { name: 'Pictures & videos' });
    await expect(library.getByTestId('builtin-group-theme')).toHaveAttribute('aria-pressed', 'true');
  });
});
