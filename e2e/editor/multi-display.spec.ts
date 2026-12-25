import { test, expect } from '../fixtures';
import type { APIRequestContext } from '@playwright/test';
import { getConfig, postHeartbeat, putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { postDisplayStatus } from '../helpers/display';
import { expectPainted, switchDisplay } from '../helpers/editor';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { TINY_GIF } from '../helpers/config-variants/shared';
import type { DisplayNode, ScreenConfiguration } from '@/types/config';

/** Two registered displays (main + kitchen), each with one labelled text module. */
function twoDisplayConfig(): ScreenConfiguration {
  return baseConfig({
    displays: [
      {
        id: 'main', name: 'Main',
        screens: [makeScreen('main-screen', 'Main Screen', [textModule('MAIN DISPLAY', { id: 'main-text' })])],
      },
      {
        id: 'kitchen', name: 'Kitchen',
        screens: [makeScreen('kitchen-screen', 'Kitchen Screen', [textModule('KITCHEN DISPLAY', { id: 'kitchen-text' })])],
      },
    ],
  });
}

/** A single-display config (no `displays` registry) with one identifiable module. */
function singleDisplayConfig(): ScreenConfiguration {
  return baseConfig({
    screens: [makeScreen('home', 'Home', [textModule('HELLO WORLD', { id: 'home-text' })])],
  });
}

/** Read `config.displays` (never undefined-typed in these assertions once seeded). */
async function readDisplays(request: APIRequestContext): Promise<DisplayNode[]> {
  const cfg = await getConfig(request);
  return cfg.displays ?? [];
}

/* ─── Canvas / display switcher (pre-seeded multi-display) ────────────────── */

test.describe('display switcher', () => {
  test.beforeEach(async ({ page, request }) => {
    await putConfig(request, twoDisplayConfig());
    await page.goto('/editor');
    await expect(page.getByTestId('editor-canvas')).toBeVisible();
  });

  test('display switcher swaps the canvas to the selected display', async ({ page }) => {
    await expect(page.getByTestId('display-switcher')).toBeVisible();
    await expect(page.locator('[data-module-id="main-text"]')).toBeVisible();

    await switchDisplay(page, 'Kitchen');
    await expect(page.locator('[data-module-id="kitchen-text"]')).toBeVisible();
    await expect(page.locator('[data-module-id="main-text"]')).toHaveCount(0);
  });

  test('the switcher menu names every display and marks the one being edited', async ({ page }) => {
    await page.getByTestId('display-switcher').click();
    const menu = page.getByTestId('display-switcher-menu');
    await expect(menu).toBeVisible();
    // The toolbar has two overflow-hidden ancestors; an absolutely-positioned
    // menu is clipped out of sight there while still passing toBeVisible.
    await expectPainted(menu);
    // Every registered display gets a row, with a way to add another.
    await expect(menu.getByRole('menuitem', { name: /Main/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Kitchen/ })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Add a display' })).toBeVisible();
    // Escape closes it like any other dismissable layer.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
  });

  test('editing screens on a non-active display persists to that display only', async ({ page, request }) => {
    // Switch the editor to Kitchen, then drop a module onto its canvas.
    await switchDisplay(page, 'Kitchen');
    await expect(page.locator('[data-module-id="kitchen-text"]')).toBeVisible();

    await page.getByPlaceholder('Search modules…').fill('text');
    const item = page.getByTestId('palette-text');
    await expect(item).toBeVisible();

    const from = (await item.boundingBox())!;
    const to = (await page.getByTestId('editor-canvas').boundingBox())!;
    // dnd-kit's PointerSensor needs >5px of travel before activating, so move in steps.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 15 });

    const saved = page.waitForResponse(
      (r) => r.url().includes('/api/config') && r.request().method() === 'PUT' && r.ok(),
    );
    await page.mouse.up();
    await saved; // autosave fires 800ms after the drop

    // The new module landed in Kitchen's screen; Main's screen is untouched.
    await expect.poll(async () => {
      const displays = await readDisplays(request);
      return displays.find((d) => d.id === 'kitchen')?.screens[0]?.modules.length;
    }).toBe(2);

    const displays = await readDisplays(request);
    const kitchen = displays.find((d) => d.id === 'kitchen')!;
    const main = displays.find((d) => d.id === 'main')!;
    expect(kitchen.screens[0].modules.some((m) => m.type === 'text' && m.id !== 'kitchen-text')).toBe(true);
    expect(main.screens[0].modules).toHaveLength(1);
    expect(main.screens[0].modules[0].id).toBe('main-text');
  });
});

/* ─── Bootstrap: turning multi-display mode on through the UI ─────────────── */

test.describe('multi-display bootstrap', () => {
  test('adding the first non-main display auto-seeds a main sibling from the globals', async ({ page, request }) => {
    await putConfig(request, singleDisplayConfig());
    await page.goto('/editor/settings?section=displays');
    // Empty state: a single-display install has no displays registered yet.
    await expect(page.getByRole('heading', { name: 'Run Home Screens on multiple displays' })).toBeVisible();

    await page.getByRole('button', { name: 'Add display' }).click();
    await page.getByPlaceholder('Kitchen touchscreen').fill('Kitchen');
    // ID auto-derives to "kitchen" from the name; submit the add form.
    await page.getByRole('button', { name: 'Add display' }).click();

    // A `main` sibling is auto-created carrying the global screens, and
    // the freshly-added kitchen starts empty.
    await expect.poll(async () => {
      const displays = await readDisplays(request);
      return displays.map((d) => d.id).sort();
    }).toEqual(['kitchen', 'main']);

    const displays = await readDisplays(request);
    const main = displays.find((d) => d.id === 'main')!;
    const kitchen = displays.find((d) => d.id === 'kitchen')!;
    // Main inherited the pre-multi-display global screen (and its module).
    expect(main.screens.some((s) => s.modules.some((m) => m.id === 'home-text'))).toBe(true);
    // The new non-main display is seeded empty, ready to be laid out fresh.
    expect(kitchen.screens).toEqual([]);
  });

  test('adding main as the first display does not auto-seed a second sibling', async ({ page, request }) => {
    await putConfig(request, singleDisplayConfig());
    await page.goto('/editor/settings?section=displays');
    await expect(page.getByRole('heading', { name: 'Run Home Screens on multiple displays' })).toBeVisible();

    await page.getByRole('button', { name: 'Add display' }).click();
    await page.getByPlaceholder('Kitchen touchscreen').fill('Main');
    // Name "Main" slugifies to the reserved `main` id, so no sibling is seeded.
    await page.getByRole('button', { name: 'Add display' }).click();

    // Exactly one display exists: the `main` the user added, with no
    // auto-created second display alongside it.
    await expect.poll(async () => {
      const displays = await readDisplays(request);
      return displays.map((d) => d.id);
    }).toEqual(['main']);
  });

  test('a first display called Main keeps the wall as it is, there and back', async ({ page, request, context }) => {
    const home = baseConfig({
      screens: [
        makeScreen('home', 'Home', [textModule('HELLO WORLD', { id: 'home-text' })]),
        makeScreen('second', 'Second', [textModule('SECOND SCREEN', { id: 'second-text' })]),
      ],
      settings: { displayWidth: 1080, displayHeight: 1920, displayTransform: '90' },
    });
    await putConfig(request, home);
    const wall = await context.newPage();
    await wall.goto('/display');
    await expect(wall.getByText('HELLO WORLD')).toBeVisible();

    await page.goto('/editor/settings?section=displays');
    await page.getByRole('button', { name: 'Add display' }).click();
    await page.getByPlaceholder('Kitchen touchscreen').fill('Main');
    await expect(page.getByText('This is the wall you have now.')).toBeVisible();
    await page.getByRole('button', { name: 'Add display' }).click();
    await expect.poll(async () => (await readDisplays(request)).map((d) => [d.id, d.screens.map((s) => s.id), d.displayWidth, d.displayTransform]))
      .toEqual([['main', ['home', 'second'], 1080, '90']]);
    await wall.waitForRequest((r) => r.url().includes('/api/display/commands?display=main'), { timeout: 30_000 });
    await expect(wall.getByText('HELLO WORLD')).toBeVisible();

    const back = page.getByTestId('back-to-one-wall');
    await back.getByRole('button').click();
    const ask = page.getByRole('dialog', { name: 'Go back to one wall?' });
    await expect(ask).toContainText('Your 2 screens stay as they are.');
    await expect(ask).not.toContainText('older');
    await ask.getByRole('button', { name: 'Go back to one wall' }).click();
    await expect(page.getByTestId('displays-save-status')).toHaveText('This home has one wall again.');
    const cfg = await getConfig(request);
    expect(cfg.screens.map((s) => s.id)).toEqual(['home', 'second']);
    expect(cfg.settings.displayWidth).toBe(1080);
    await wall.close();
  });
});

/* ─── Reserved display ids ────────────────────────────────────────────────── */

/**
 * `all` is the broadcast keyword in the command layer, so a display that
 * claimed it would turn every command aimed at one screen into a whole-house
 * broadcast. `__default__` is the single-display (default) queue key. Both are in
 * RESERVED_DISPLAY_IDS (src/lib/display-filter.ts) and are rejected at two
 * separate layers:
 *
 *  - The add form checks RESERVED_DISPLAY_IDS ahead of `isValidDisplayId` and
 *    shows its own friendly explanation (the boolean check alone would report
 *    the format message for an id whose format is fine).
 *  - `validateDisplays` (PUT /api/config, restore, and the editor store's
 *    pre-save check) produces the API's reserved explanation, for configs
 *    that arrive with a reserved id already in them.
 *
 * Both layers are pinned below so a future refactor can't quietly drop either.
 */
test.describe('reserved display ids', () => {
  const formReservedError = (id: string) =>
    `"${id}" already has a special meaning when sending commands to displays. `
    + 'Pick a different ID, like "kitchen" or "bedroom-tv".';
  const reservedError = (id: string) =>
    `Display id "${id}" is reserved: it already has a special meaning when sending commands to displays. `
    + 'Please pick a different id, such as "kitchen" or "bedroom-tv"';

  test('the add form refuses a display named "All" and creates nothing', async ({ page, request }) => {
    await putConfig(request, singleDisplayConfig());
    await page.goto('/editor/settings?section=displays');
    await expect(page.getByRole('heading', { name: 'Run Home Screens on multiple displays' })).toBeVisible();

    await page.getByRole('button', { name: 'Add display' }).click();
    // "All" slugifies to the reserved id `all`: the realistic way a user hits
    // this, since the ID field auto-derives from the name.
    await page.getByPlaceholder('Kitchen touchscreen').fill('All');
    // `exact` matters: the name field's placeholder ("Kitchen touchscreen")
    // also contains "kitchen".
    await expect(page.getByPlaceholder('kitchen', { exact: true })).toHaveValue('all');
    await page.getByRole('button', { name: 'Add display' }).click();

    await expect(page.getByText(formReservedError('all'))).toBeVisible();
    // The form stays open on the rejected values rather than closing as if saved.
    await expect(page.getByRole('heading', { name: 'Add display' })).toBeVisible();

    // Nothing was written. Auto-save fires 800ms after a mutation, so wait past
    // that window before concluding the registry is still empty.
    await page.waitForTimeout(1200);
    expect(await readDisplays(request)).toEqual([]);
  });

  test('the add form refuses a hand-typed "__default__" id', async ({ page, request }) => {
    await putConfig(request, singleDisplayConfig());
    await page.goto('/editor/settings?section=displays');
    await expect(page.getByRole('heading', { name: 'Run Home Screens on multiple displays' })).toBeVisible();

    await page.getByRole('button', { name: 'Add display' }).click();
    await page.getByPlaceholder('Kitchen touchscreen').fill('Default');
    // Typing the id directly is the only way to reach `__default__`: slugify
    // strips the underscores, so the auto-derived id would be the legal "default".
    await page.getByPlaceholder('kitchen', { exact: true }).fill('__default__');
    await page.getByRole('button', { name: 'Add display' }).click();

    // The reserved check runs before the format check, so even this id (which
    // the slug rule would also reject) gets the explanation.
    await expect(page.getByText(formReservedError('__default__'))).toBeVisible();

    await page.waitForTimeout(1200);
    expect(await readDisplays(request)).toEqual([]);
  });

  test('a config carrying a reserved display id is rejected with the friendly explanation', async ({ request }) => {
    for (const id of ['all', '__default__']) {
      const res = await request.put('/api/config', {
        data: baseConfig({ displays: [{ id, name: 'Reserved', screens: [] }] }),
      });
      expect(res.status()).toBe(400);
      // The reserved check runs ahead of the slug rule, so even `__default__`
      // (which the slug rule would also reject) gets the explanation, not
      // "must be lowercase letters…".
      expect((await res.json()).error).toBe(reservedError(id));
    }
  });
});

/* ─── Adopting an unadopted Pi heartbeat from the index page ──────────────── */

test.describe('display adoption', () => {
  test('adopts an unadopted heartbeat into config.displays through the UI', async ({ page, request }) => {
    // A registered `main` plus a Pi polling under a slug that is NOT in config:
    // the hub treats it as unadopted until the editor adopts it.
    const unadoptedId = 'porch-pi';
    await putConfig(request, baseConfig({
      displays: [
        { id: 'main', name: 'Main', screens: [makeScreen('main-screen', 'Main Screen', [textModule('MAIN', { id: 'main-text' })])] },
      ],
    }));
    await postHeartbeat(request, { display: unadoptedId, screenCount: 1 });

    await page.goto('/editor/settings?section=displays');

    // The unadopted Pi surfaces in the waiting list; adopt it. Scope to the
    // porch-pi row: the hub's in-memory unadopted tracking spans the worker's
    // whole server lifetime, so display ids other specs polled under can also
    // sit in the waiting list (2 minute staleness window).
    const adoptRow = page.getByTestId(`unadopted-display-${unadoptedId}`);
    await expect(adoptRow).toBeVisible({ timeout: 15_000 });
    await adoptRow.getByRole('button', { name: 'Add', exact: true }).click();

    // The adopt form pre-fills (and locks) the polling Pi's id; only a name is needed.
    // Scope the submit to the form itself: in multi-display mode the sidebar `+`
    // and the index header also expose an "Add display" control.
    const adoptForm = page.locator('div.space-y-4', { hasText: `Add ${unadoptedId}` });
    await adoptForm.getByPlaceholder('Kitchen touchscreen').fill('Porch');
    await adoptForm.getByRole('button', { name: 'Add display' }).click();

    await expect.poll(async () => {
      const displays = await readDisplays(request);
      return displays.map((d) => d.id).sort();
    }).toEqual(['main', unadoptedId].sort());
  });

  test('a waiting iPad starts on the iPad size, standing up, and is saved that way', async ({ page, request }) => {
    const waitingId = 'hall-ipad';
    await putConfig(request, baseConfig({
      displays: [
        { id: 'main', name: 'Main', screens: [makeScreen('main-screen', 'Main Screen', [textModule('MAIN', { id: 'main-text' })])] },
      ],
    }));
    // What Safari on an upright iPad reports: far fewer pixels than a TV.
    await postDisplayStatus(request, waitingId, { clientId: 'ipad-tab', viewport: { width: 820, height: 1180 } });

    await page.goto('/editor/settings?section=displays');
    const row = page.getByTestId(`unadopted-display-${waitingId}`);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole('button', { name: 'Add', exact: true }).click();

    const form = page.locator('div.space-y-4', { hasText: `Add ${waitingId}` });
    await expect(form.getByRole('spinbutton', { name: 'Width' })).toHaveValue('1080');
    await expect(form.getByRole('spinbutton', { name: 'Height' })).toHaveValue('1440');
    await expect(form.getByText('This looks like an iPad, so the size starts at 1080 × 1440.', { exact: false })).toBeVisible();

    await form.getByPlaceholder('Kitchen touchscreen').fill('Hall');
    await form.getByRole('button', { name: 'Add display' }).click();

    await expect.poll(async () => {
      const added = (await readDisplays(request)).find((d) => d.id === waitingId);
      return added ? [added.displayWidth, added.displayHeight] : null;
    }).toEqual([1080, 1440]);
  });
});

/* ─── Removing a non-main display via the danger zone ─────────────────────── */

test.describe('display removal', () => {
  test('removing a non-main display through the confirm flow deletes it from config', async ({ page, request }) => {
    await putConfig(request, twoDisplayConfig());
    await page.goto('/editor/settings?section=display&id=kitchen&subtab=overview');

    const removeButton = page.getByRole('button', { name: 'Delete Kitchen' });
    await expect(removeButton).toBeEnabled();
    await removeButton.click();

    // Confirm dialog copy comes from the confirm store; accept it.
    await expect(page.getByRole('dialog', { name: 'Delete “Kitchen”?' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete display' }).click();

    await expect.poll(async () => {
      const displays = await readDisplays(request);
      return displays.map((d) => d.id);
    }).toEqual(['main']);
  });
});

/* ─── Going back to one wall ──────────────────────────────────────────────── */

test.describe('going back to one wall', () => {
  /** A home that added a second display once and deleted it: only main is left, with a setting of its own. */
  function mainOnlyConfig(): ScreenConfiguration {
    return baseConfig({
      displays: [{
        id: 'main', name: 'Main',
        displayWidth: 1920, displayHeight: 1080,
        settings: { rotationIntervalMs: 7000 },
        screens: [makeScreen('main-screen', 'Main Screen', [textModule('MAIN DISPLAY', { id: 'main-text' })])],
      }],
    });
  }

  test('folds the main display back into the home and puts Settings back together', async ({ page, request }) => {
    await putConfig(request, mainOnlyConfig());
    await page.goto('/editor/settings?section=displays');

    const box = page.getByTestId('back-to-one-wall');
    await expect(box).toBeVisible();
    await expect(page.getByText('All displays')).toBeVisible();
    await box.getByRole('button', { name: 'Go back to one wall' }).click();

    const ask = page.getByRole('dialog', { name: 'Go back to one wall?' });
    await expect(ask).toContainText('Your 1 screen stays as it is.');
    // Main runs on a rotation time of its own, so the question says it is kept.
    await expect(ask).toContainText('Where Main had its own setting, that one is kept.');
    await ask.getByRole('button', { name: 'Go back to one wall' }).click();

    await expect(page.getByTestId('displays-save-status')).toHaveText('This home has one wall again.');
    await expect(box).toHaveCount(0);
    await expect(page.getByText('All displays')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Run Home Screens on multiple displays' })).toBeVisible();

    await expect.poll(async () => {
      const cfg = await getConfig(request);
      return {
        displays: cfg.displays ?? null,
        screens: cfg.screens.map((s) => s.id),
        rotation: cfg.settings.rotationIntervalMs,
        width: cfg.settings.displayWidth,
        height: cfg.settings.displayHeight,
      };
    }).toEqual({ displays: null, screens: ['main-screen'], rotation: 7000, width: 1920, height: 1080 });

    // The editor opens on the same screen, with no display to pick.
    await page.goto('/editor');
    await expect(page.locator('[data-module-id="main-text"]')).toBeVisible();
    await expect(page.getByTestId('display-switcher')).toHaveCount(0);
  });

  test('brings back the screens of a home whose main display has none', async ({ page, request }) => {
    await putConfig(request, baseConfig({
      screens: [
        makeScreen('home', 'Home', [textModule('HELLO WORLD', { id: 'home-text' })]),
        makeScreen('second', 'Second', [textModule('SECOND SCREEN', { id: 'second-text' })]),
      ],
      settings: { displayWidth: 1080, displayHeight: 1920, displayTransform: '90' },
      displays: [{ id: 'main', name: 'Main', screens: [], profiles: [], displayWidth: 1920, displayHeight: 1080, displayTransform: 'normal' }],
    }));
    await page.goto('/editor/settings?section=displays');
    const said = 'Main has no screens, so the 2 screens you had before come back, with their size and rotation.';
    const box = page.getByTestId('back-to-one-wall');
    await expect(box).toContainText(said);
    await box.getByRole('button').click();
    const ask = page.getByRole('dialog', { name: 'Go back to one wall?' });
    await expect(ask).toContainText(said);
    await ask.getByRole('button', { name: 'Go back to one wall' }).click();
    await expect(page.getByTestId('displays-save-status')).toHaveText('This home has one wall again.');
    const cfg = await getConfig(request);
    expect(cfg.displays).toBeUndefined();
    expect(cfg.screens.map((s) => s.id)).toEqual(['home', 'second']);
    expect(cfg.settings).toMatchObject({ displayWidth: 1080, displayHeight: 1920, displayTransform: '90' });
  });

  test('cancelling the question changes nothing', async ({ page, request }) => {
    await putConfig(request, mainOnlyConfig());
    await page.goto('/editor/settings?section=displays');
    await page.getByTestId('back-to-one-wall').getByRole('button').click();
    await page.getByRole('dialog', { name: 'Go back to one wall?' }).getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('back-to-one-wall')).toBeVisible();
    expect((await readDisplays(request)).map((d) => d.id)).toEqual(['main']);
  });

  test('is not offered while another display exists', async ({ page, request }) => {
    await putConfig(request, twoDisplayConfig());
    await page.goto('/editor/settings?section=displays');
    await expect(page.getByText('2 displays in this home')).toBeVisible();
    await expect(page.getByTestId('back-to-one-wall')).toHaveCount(0);
  });

  test('a wall that was running as the main display keeps showing its screens', async ({ page, request, context }) => {
    await putConfig(request, mainOnlyConfig());
    const wall = await context.newPage();
    await wall.goto('/display');
    await expect(wall.getByText('MAIN DISPLAY')).toBeVisible();

    await page.goto('/editor/settings?section=displays');
    await page.getByTestId('back-to-one-wall').getByRole('button').click();
    await page.getByRole('dialog', { name: 'Go back to one wall?' }).getByRole('button', { name: 'Go back to one wall' }).click();
    await expect(page.getByTestId('displays-save-status')).toHaveText('This home has one wall again.');

    // The wall now follows the home's own screens: a change to them reaches it.
    const cfg = await getConfig(request);
    expect(cfg.displays).toBeUndefined();
    await putConfig(request, {
      ...cfg,
      screens: [makeScreen('main-screen', 'Main Screen', [textModule('ONE WALL AGAIN', { id: 'main-text' })])],
    });
    await expect(wall.getByText('ONE WALL AGAIN')).toBeVisible({ timeout: 30_000 });
    await wall.close();
  });
});

/* ─── Orientation change scales module positions ──────────────────────────── */

test.describe('orientation change scaling', () => {
  test('scale-to-fit rescales a persisted module position by the shrink factor', async ({ page, request }) => {
    // Single-display install (canvas controls only render in this mode). One
    // module sits low on the 1080×1920 portrait canvas so flipping to
    // landscape (height 1920→1080) pushes it off-canvas and triggers the modal.
    await putConfig(request, baseConfig({
      screens: [makeScreen('home', 'Home', [
        textModule('SCALE ME', { id: 'scale-target', position: { x: 100, y: 1500 }, size: { w: 800, h: 200 } }),
      ])],
    }));
    await page.goto('/editor/settings?section=defaults&page=screen');

    // Flip portrait → landscape. Height shrinks, so the low module goes
    // off-canvas and the orientation modal appears.
    await page.getByRole('radio', { name: 'Landscape' }).click();
    await expect(page.getByText('Modules may be off-screen')).toBeVisible();

    await page.getByRole('button', { name: 'Scale to fit' }).click();

    // scaleAllModules scales by min(1920/1080, 1080/1920) = 0.5625, so the
    // module's y ≈ 1500 × 0.5625 ≈ 844 (snapped to the 20px grid → 840).
    await expect.poll(async () => {
      const cfg = await getConfig(request);
      return cfg.screens[0].modules.find((m) => m.id === 'scale-target')?.position.y;
    }, { timeout: 10_000 }).toBeLessThan(1500);

    const cfg = await getConfig(request);
    const scaled = cfg.screens[0].modules.find((m) => m.id === 'scale-target')!;
    // Proportional shrink: y landed in the expected ~843 band and x shrank too.
    expect(scaled.position.y).toBeGreaterThan(800);
    expect(scaled.position.y).toBeLessThan(880);
    expect(scaled.position.x).toBeLessThan(100);
    // The module is now fully on the new 1920×1080 canvas.
    expect(scaled.position.y + scaled.size.h).toBeLessThanOrEqual(1080);
    expect(scaled.position.x + scaled.size.w).toBeLessThanOrEqual(1920);
  });
});

/* ─── Display software (self-update status) ──────────────────────────────── */

test.describe('display software status', () => {
  /** Post a hardware snapshot the way a spoke's reporter does. */
  async function postReporterStats(
    request: Parameters<typeof putConfig>[0],
    displayId: string,
    software: { kioskUpdater: boolean; kioskVersion: string | null },
  ) {
    await expect
      .poll(async () => {
        const res = await request.post('/api/display/hw-stats', {
          data: {
            displayId,
            hwStats: {
              piModel: 'Raspberry Pi 4 Model B',
              cpuModel: 'Cortex-A72',
              cpuCores: 4,
              cpuTempC: 45,
              load1: 0.1, load5: 0.1, load15: 0.1,
              throttled: null,
              memoryTotal: 4_000_000, memoryFree: 2_000_000,
              diskTotal: 32_000_000, diskFree: 20_000_000,
              reportedAt: new Date().toISOString(),
              ...software,
            },
          },
        });
        return res.status();
      }, { timeout: 5000 })
      .toBe(200);
  }

  test('a Pi with no automatic updates gets the one-time setup command', async ({ page, request }) => {
    await putConfig(request, twoDisplayConfig());
    // A reporter that found no updater installed, i.e. a Pi flashed before
    // display self-update existed. This is the only actionable state.
    await postReporterStats(request, 'kitchen', { kioskUpdater: false, kioskVersion: null });

    await page.goto('/editor/settings?section=display&id=kitchen&subtab=overview');

    // The heading states the task rather than naming the panel: this is the
    // only state in the feature that asks the user to do something.
    await expect(page.getByText('Turn on automatic updates')).toBeVisible();

    const command = page.getByTestId('display-software-command');
    await expect(command).toBeVisible();
    await expect(command).toContainText('/api/display/kiosk-bootstrap?display=kitchen');
    await expect(command).toContainText('| bash');

    // Whoever runs that command has to get onto the Pi first, so the card
    // hands them the connect step too: built from the address the display's
    // own browser checked in from.
    const ssh = page.getByTestId('display-software-ssh');
    if (await ssh.count()) {
      await expect(ssh).toContainText('ssh hs@');
    }
  });

  test('a Pi running the hub version reads as up to date, with no command', async ({ page, request }) => {
    await putConfig(request, twoDisplayConfig());

    const hubVersion = (await (await request.get('/api/displays')).json()).hubVersion as string;
    await postReporterStats(request, 'kitchen', { kioskUpdater: true, kioskVersion: hubVersion });

    await page.goto('/editor/settings?section=display&id=kitchen&subtab=overview');

    await expect(page.getByText(`Up to date (${hubVersion})`)).toBeVisible();
    await expect(page.getByTestId('display-software-command')).toHaveCount(0);
  });

  test('a Pi behind the hub shows an update waiting, on the card and the index', async ({ page, request }) => {
    await putConfig(request, twoDisplayConfig());
    await postReporterStats(request, 'kitchen', { kioskUpdater: true, kioskVersion: '0.0.1' });

    await page.goto('/editor/settings?section=display&id=kitchen&subtab=overview');
    await expect(page.getByText('Update waiting (0.0.1)')).toBeVisible();
    // Status only: displays follow the hub on their own, so there is
    // deliberately no "update now" control anywhere in this UI.
    await expect(page.getByRole('button', { name: /update now/i })).toHaveCount(0);

    await page.goto('/editor/settings?section=displays');
    await expect(page.getByTestId('display-software-chip').first()).toContainText('Update waiting');
  });
});

/* ─── Full-screen theme in the canvas preview ────────────────────────────── */

test('the canvas previews full-screen modules in the selected display\'s own theme', async ({ page, request }) => {
  // The shared default is Linen and the kitchen overrides it with Midnight.
  // Neither photo module sets a theme of its own, so its clock backdrop shows
  // which one the preview used: white under Linen, black under Midnight, the
  // same as each display's wall paints.
  const photo = (id: string) => ({ ...buildModuleInstance('fullscreen-photo', { file: TINY_GIF, showClock: true }), id });
  await putConfig(request, baseConfig({
    settings: { fullscreenTheme: 'linen' },
    displays: [
      { id: 'main', name: 'Main', screens: [makeScreen('main-screen', 'Main Screen', [photo('main-photo')])] },
      {
        id: 'kitchen', name: 'Kitchen', settings: { fullscreenTheme: 'midnight' },
        screens: [makeScreen('kitchen-screen', 'Kitchen Screen', [photo('kitchen-photo')])],
      },
    ],
  }));
  await page.goto('/editor');

  const clockOn = (moduleId: string) => page.locator(`[data-module-id="${moduleId}"]`).getByTestId('fullscreen-photo-clock');
  await expect(clockOn('main-photo')).toHaveCSS('background-image', /rgba\(255, 255, 255, 0\.72\)/);

  await switchDisplay(page, 'Kitchen');
  await expect(clockOn('kitchen-photo')).toHaveCSS('background-image', /rgba\(0, 0, 0, 0\.55\)/);
});
