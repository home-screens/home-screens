import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import { putConfig, getConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { autosaved, openEditor } from '../helpers/editor';

/**
 * Locks in the editor: one on a module (Lock in place) and one on a whole
 * screen (Lock layout). A locked module is still selected and edited, but a
 * drag, an arrow key, the X / Y / W / H boxes and Delete leave it where it
 * is, and the refusal says so with a way to unlock. Both locks are saved.
 */

function screen(extra: Parameters<typeof makeScreen>[3] = {}, locked = false) {
  return makeScreen('s', 'Kitchen', [
    textModule('KEEP', { id: 'keep', ...(locked ? { locked: true } : {}) }),
    textModule('FREE', { id: 'free', position: { x: 100, y: 500 } }),
  ], extra);
}

async function modules(request: Parameters<typeof getConfig>[0]) {
  return (await getConfig(request)).screens[0].modules;
}

/** Press on a module and pull it down the canvas. */
async function drag(page: Page, id: string) {
  const box = (await page.locator(`[data-module-id="${id}"]`).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 120, { steps: 8 });
  await page.mouse.up();
}

test('Lock in place from the right-click menu holds a module and is saved', async ({ page, request }) => {
  await putConfig(request, baseConfig({ screens: [screen()] }));
  await openEditor(page);

  const keep = page.locator('[data-module-id="keep"]');
  await keep.click({ button: 'right' });
  await autosaved(page, () => page.getByTestId('module-context-menu').getByRole('menuitem', { name: 'Lock in place' }).click());
  expect((await modules(request))[0].locked).toBe(true);
  await expect(keep.getByTestId('module-lock-badge')).toBeVisible();

  // Selected: no resize handle, a Locked chip, read-only boxes, no Delete.
  await keep.click();
  await expect(page.getByTestId('selection-lock-chip')).toHaveText('Locked');
  await expect(page.getByTestId('selection-overlay').locator('.cursor-se-resize')).toHaveCount(0);
  await page.getByRole('button', { name: 'Position & size' }).click();
  await expect(page.getByTestId('module-lock-toggle').getByRole('switch')).toBeChecked();
  await expect(page.getByRole('spinbutton', { name: 'X' })).toBeDisabled();
  await expect(page.getByTestId('unlock-to-delete')).toBeVisible();

  // A drag, an arrow key and Delete change nothing and say why.
  await drag(page, 'keep');
  await expect(page.getByTestId('layout-locked-toast')).toContainText('This module is locked.');
  await keep.click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Delete');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(keep).toBeVisible();

  // The other module on the screen is as free as ever.
  await autosaved(page, () => drag(page, 'free'));
  const saved = await modules(request);
  expect(saved[0].position).toEqual({ x: 100, y: 100 });
  expect(saved[1].position.y).toBeGreaterThan(500);

  // The lock is still there after a reload, and the toast takes it off.
  await page.reload();
  await expect(page.locator('[data-module-id="keep"]').getByTestId('module-lock-badge')).toBeVisible();
  await page.locator('[data-module-id="keep"]').click();
  await page.keyboard.press('Shift+ArrowRight');
  await autosaved(page, () => page.getByTestId('layout-locked-toast').getByRole('button', { name: 'Unlock' }).click());
  expect((await modules(request))[0].locked).toBeUndefined();
  await autosaved(page, () => page.keyboard.press('Shift+ArrowRight'));
  expect((await modules(request))[0].position.x).toBe(120);
});

test('Lock layout holds the whole screen, refuses new modules and shows on the tab', async ({ page, request }) => {
  await putConfig(request, baseConfig({ screens: [screen(), makeScreen('t', 'Hallway', [textModule('ELSE', { id: 'else' })])] }));
  await openEditor(page);

  const toggle = page.getByTestId('layout-lock-toggle');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await autosaved(page, () => toggle.click());
  expect((await getConfig(request)).screens[0].layoutLocked).toBe(true);
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(toggle).toContainText('Layout locked');
  await expect(page.getByTestId('screen-tab-locked')).toHaveCount(1);
  // A locked screen says so once, not on every module.
  await expect(page.getByTestId('module-lock-badge')).toHaveCount(0);

  await drag(page, 'free');
  await expect(page.getByTestId('layout-locked-toast')).toContainText("This screen's layout is locked.");

  // The palette adds nothing to a locked screen.
  await page.getByPlaceholder('Search modules…').fill('Countdown');
  await page.getByTestId('palette-countdown').click();
  await expect(page.getByTestId('layout-locked-toast')).toBeVisible();
  await expect(page.locator('[data-module-id]')).toHaveCount(2);

  // On a module: the panel names the screen's lock, the menu offers no lock of its own.
  await page.locator('[data-module-id="free"]').click();
  await page.getByRole('button', { name: 'Position & size' }).click();
  await expect(page.getByTestId('position-layout-locked')).toBeVisible();
  await expect(page.getByTestId('module-lock-toggle')).toHaveCount(0);
  await page.locator('[data-module-id="free"]').click({ button: 'right' });
  const menu = page.getByTestId('module-context-menu');
  await expect(menu.getByRole('menuitem', { name: 'Lock in place' })).toBeDisabled();
  await expect(menu.getByRole('menuitem', { name: 'Delete module' })).toBeDisabled();
  await page.keyboard.press('Escape');

  // The other screen is not locked.
  await page.getByText('Hallway', { exact: true }).click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.getByText('Kitchen', { exact: true }).click();

  // Unlock from the tab's menu; everything moves again.
  await page.locator('[data-active="true"]').click({ button: 'right' });
  await autosaved(page, () => page.getByTestId('screen-menu-lock').click());
  expect((await getConfig(request)).screens[0].layoutLocked).toBeUndefined();
  await autosaved(page, () => drag(page, 'free'));
  expect((await modules(request))[1].position.y).toBeGreaterThan(500);
});
