import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { TINY_GIF } from '../helpers/config-variants/shared';
import { renderOnDisplay } from '../helpers/display';
import { DEFAULT_MODULE_STYLE } from '@/types/config';
import type { ModuleInstance, Profile } from '@/types/config';
import { seedFixturePlugin, FIXTURE_PLUGIN_TYPE } from '../helpers/fixture-plugin';
import { SETTLE_MS } from '../helpers/timing';

/**
 * ScreenRotator touch-interaction cluster: the pagination-dot controls
 * (single tap = navigate + reset timer, double-tap = pause/resume), the
 * pause auto-resume / opt-out settings, plugin-driven navigation events, and
 * the screen-set-switch reset. These exercise ScreenRotator's `handleDotClick`
 * / `useScreenRotationTimer` / `pluginEventBus` wiring — see
 * src/components/display/ScreenRotator.tsx.
 *
 * Selectors are anchored to the component's real accessibility contract:
 *   - each dot is a <button>; the active one carries aria-current="true",
 *   - an inactive dot's aria-label is `Go to screen ${n}: ${name}`,
 *   - the paused state renders the paused pill (data-testid="pause-pill").
 *
 * Timing is the subject of several assertions, so durations are kept short and
 * every timing claim is proven with a bounded negative wait ("did not advance
 * early") followed by a positive expect with generous slack ("did advance
 * later") — never an exact deadline.
 */

/** Three distinctly-labelled screens; ids match the pagination order. */
function threeScreens() {
  return [
    makeScreen('a', 'A', [textModule('ROTATOR SCREEN A')]),
    makeScreen('b', 'B', [textModule('ROTATOR SCREEN B')]),
    makeScreen('c', 'C', [textModule('ROTATOR SCREEN C')]),
  ];
}

const A = 'ROTATOR SCREEN A';
const B = 'ROTATOR SCREEN B';
const C = 'ROTATOR SCREEN C';

// ---------------------------------------------------------------------------
// Pagination dots: single tap navigates and resets the rotation timer.
// ---------------------------------------------------------------------------

test('a single tap on a dot navigates to that screen, moves aria-current, and resets the rotation timer', async ({ page, request }) => {
  // A 2s interval is short enough to observe an auto-advance yet long enough to
  // leave a comfortable margin between "old timer would have fired" and "new
  // timer fires". Screen A is the wrap-target after C, so its reappearance is
  // the auto-advance signal.
  const T = 2000;
  await renderOnDisplay(page, request, baseConfig({
    screens: threeScreens(),
    settings: { rotationIntervalMs: T },
  }));

  await expect(page.getByText(A, { exact: true })).toBeVisible();

  // Let most of A's dwell window elapse, THEN jump to C. If the tap did not
  // reset the timer, A's residual (~T left minus what elapsed) would fire
  // shortly after the tap and advance C away almost immediately.
  await page.waitForTimeout(1700);
  await page.getByRole('button', { name: 'Go to screen 3: C' }).click();

  // The tap navigated to C and moved the active marker onto C's dot.
  await expect(page.getByText(C, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stay on this screen (tap twice)' }))
    .toHaveAttribute('aria-current', 'true');

  // "Did not advance early": A's pre-tap deadline was ~300ms after the tap; a
  // 1000ms hold sails well past it. C is still shown and its wrap-target A has
  // not mounted — proof the old schedule was discarded.
  await page.waitForTimeout(1000);
  await expect(page.getByText(C, { exact: true })).toBeVisible();
  await expect(page.getByText(A, { exact: true })).toHaveCount(0);

  // "Did advance later": the reset granted C a fresh full interval, after which
  // it wraps to A. Generous timeout — no exact deadline is asserted.
  await expect(page.getByText(A, { exact: true })).toBeVisible({ timeout: 4000 });
});

// ---------------------------------------------------------------------------
// Double-tap the active dot toggles pause.
// ---------------------------------------------------------------------------

test('double-tapping the active dot pauses rotation; double-tapping again resumes it', async ({ page, request }) => {
  await renderOnDisplay(page, request, baseConfig({
    screens: threeScreens(),
    // Frozen interval — this test is about the pause toggle, not auto-advance.
    settings: { rotationIntervalMs: 3_600_000 },
  }));
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  // First double-tap pauses (the two synthetic clicks land inside the 300ms
  // double-tap window ScreenRotator checks in handleDotClick).
  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toBeVisible();

  // Second double-tap on the same (still-active) dot resumes.
  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// pauseTimeoutSeconds / pauseEnabled settings.
// ---------------------------------------------------------------------------

test('a paused rotator auto-resumes after pauseTimeoutSeconds', async ({ page, request }) => {
  await renderOnDisplay(page, request, baseConfig({
    screens: threeScreens(),
    settings: { rotationIntervalMs: 3_600_000, pauseTimeoutSeconds: 2 },
  }));
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toBeVisible();

  // The 2s auto-resume timer clears pause on its own; the pill disappears well
  // within the generous timeout.
  await expect(page.getByTestId('pause-pill')).toHaveCount(0, { timeout: 6000 });
});

test('pauseTimeoutSeconds:0 keeps the rotator paused past a normal timeout window', async ({ page, request }) => {
  await renderOnDisplay(page, request, baseConfig({
    screens: threeScreens(),
    settings: { rotationIntervalMs: 3_600_000, pauseTimeoutSeconds: 0 },
  }));
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toBeVisible();

  // 0 means "stay paused indefinitely" — no auto-resume timer is armed. Hold
  // past a window that a small non-zero timeout would have resumed within.
  await page.waitForTimeout(3000);
  await expect(page.getByTestId('pause-pill')).toBeVisible();
});

test('pauseEnabled:false makes double-tapping the active dot a no-op', async ({ page, request }) => {
  await renderOnDisplay(page, request, baseConfig({
    screens: threeScreens(),
    settings: { rotationIntervalMs: 3_600_000, pauseEnabled: false },
  }));
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  // With the feature disabled, handleDotClick never toggles pause — the
  // double-tap collapses to same-index navigation with no visible effect.
  await page.locator('button[aria-current="true"]').dblclick();
  await page.waitForTimeout(SETTLE_MS);
  await expect(page.getByTestId('pause-pill')).toHaveCount(0);
  // Still parked on the same screen.
  await expect(page.getByText(A, { exact: true })).toBeVisible();
});

// ---------------------------------------------------------------------------
// showPaginationDots: the pause gesture and progress line live on the dots.
// ---------------------------------------------------------------------------

test('showPaginationDots:false draws no dots or progress line, and rotation still advances', async ({ page, request }) => {
  await renderOnDisplay(page, request, baseConfig({
    screens: threeScreens(),
    settings: { rotationIntervalMs: 2000, showPaginationDots: false },
  }));
  await expect(page.getByText(A, { exact: true })).toBeVisible();
  await expect(page.getByTestId('pagination-dots')).toHaveCount(0);
  await expect(page.getByTestId('rotation-progress')).toHaveCount(0);
  await expect(page.getByText(B, { exact: true })).toBeVisible({ timeout: 6000 });
});

test('switching the dots off while paused resumes rotation', async ({ page, request }) => {
  const screens = threeScreens();
  await renderOnDisplay(page, request, baseConfig({
    screens,
    settings: { rotationIntervalMs: 3_600_000, pauseTimeoutSeconds: 0 },
  }));
  await expect(page.getByText(A, { exact: true })).toBeVisible();
  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toBeVisible();

  // Same screen ids, so the live config poll does not reset the rotation on
  // its own. With the dots gone there is no pill and no dot to double-tap, so
  // the pause has to go with them or the wall stays on A for good.
  await putConfig(request, baseConfig({
    screens,
    settings: { rotationIntervalMs: 2000, pauseTimeoutSeconds: 0, showPaginationDots: false },
  }));
  await expect(page.getByTestId('pagination-dots')).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText(B, { exact: true })).toBeVisible({ timeout: 8000 });
});

test('a display override decides the dots for that display alone', async ({ page, request }) => {
  const screensFor = (prefix: string) => [
    makeScreen(`${prefix}-a`, 'A', [textModule(A)]),
    makeScreen(`${prefix}-b`, 'B', [textModule(B)]),
  ];
  const config = baseConfig({
    settings: { showPaginationDots: false },
    displays: [
      { id: 'hall', name: 'Hall', screens: screensFor('hall') },
      { id: 'kitchen', name: 'Kitchen', screens: screensFor('kitchen'), settings: { showPaginationDots: true } },
    ],
  });

  await renderOnDisplay(page, request, config, '/display/kitchen');
  await expect(page.getByTestId('pagination-dots')).toBeVisible();

  await page.goto('/display/hall');
  await expect(page.getByText(A, { exact: true })).toBeVisible();
  await expect(page.getByTestId('pagination-dots')).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Burn-in protection: the root box is translated by the lattice offset, and a
// display override decides it for that display alone. The minute step itself
// is covered by ScreenRotator.pixelShift.test.tsx with fake timers.
// ---------------------------------------------------------------------------

test('pixelShift translates the wall root, off by default, per display when overridden', async ({ page, request }) => {
  const screensFor = (prefix: string) => [makeScreen(`${prefix}-a`, 'A', [textModule(A)])];
  const rootTransform = () => page.getByTestId('display-root').evaluate((el) => (el as HTMLElement).style.transform);
  const config = baseConfig({
    displays: [
      { id: 'hall', name: 'Hall', screens: screensFor('hall') },
      { id: 'kitchen', name: 'Kitchen', screens: screensFor('kitchen'), settings: { pixelShift: true } },
    ],
  });

  await renderOnDisplay(page, request, config, '/display/kitchen');
  // Within the lattice (a few pixels, never a visible jump), and enlarged by
  // about one percent so the edges stay covered at every step.
  expect(await rootTransform()).toMatch(/^translate\(-?[0-9]+px, -?[0-9]+px\) scale\(1\.0[0-9]+\)$/);
  const [, x, y] = (await rootTransform()).match(/translate\((-?[0-9]+)px, (-?[0-9]+)px\)/)!;
  expect(Math.abs(Number(x))).toBeLessThanOrEqual(6);
  expect(Math.abs(Number(y))).toBeLessThanOrEqual(6);

  await page.goto('/display/hall');
  await expect(page.getByText(A, { exact: true })).toBeVisible();
  expect(await rootTransform()).toBe('');
});

test('the photo overlay clock wanders inside its band on a protected display only', async ({ page, request }) => {
  const photo = (id: string): ModuleInstance => ({
    id, type: 'fullscreen-photo', position: { x: 0, y: 0 }, size: { w: 1080, h: 1920 }, zIndex: 1, style: { ...DEFAULT_MODULE_STYLE },
    config: { photoSource: { kind: 'library', folder: '' }, file: TINY_GIF, intervalMs: 30000, transition: 'none', objectFit: 'cover', shuffle: false, showClock: true, kenBurns: false },
  });
  const config = baseConfig({
    displays: [
      { id: 'hall', name: 'Hall', screens: [makeScreen('hall-p', 'P', [photo('hall-photo')])] },
      { id: 'kitchen', name: 'Kitchen', screens: [makeScreen('kitchen-p', 'P', [photo('kitchen-photo')])], settings: { pixelShift: true } },
    ],
  });
  const text = () => page.getByTestId('fullscreen-photo-clock-text');
  const transformOf = () => text().evaluate((el) => (el as HTMLElement).style.transform);

  await renderOnDisplay(page, request, config, '/display/kitchen');
  await expect(text()).toBeVisible();
  // Sideways within the band's spare room (0 to 60 px), up or down within 12 px.
  await expect.poll(transformOf).toMatch(/^translate\([0-9]+px, -?[0-9]+px\)$/);
  const [, x, y] = (await transformOf()).match(/translate\((-?[0-9]+)px, (-?[0-9]+)px\)/)!;
  expect(Number(x)).toBeGreaterThanOrEqual(0);
  expect(Number(x)).toBeLessThanOrEqual(60);
  expect(Math.abs(Number(y))).toBeLessThanOrEqual(12);
  // The band grew below so the text stays on its solid part.
  await expect(page.getByTestId('fullscreen-photo-clock')).toHaveCSS('padding-bottom', '52px');

  await page.goto('/display/hall');
  await expect(text()).toBeVisible();
  expect(await transformOf()).toBe('');
  await expect(page.getByTestId('fullscreen-photo-clock')).toHaveCSS('padding-bottom', '40px');
});

test('a Display Control dock shown on every screen wanders inside its box on a protected display only', async ({ page, request }) => {
  // A full-width strip along the bottom, far wider than two tiles need. Its
  // tiles grow to fill its height, so the room up and down is the dock's own
  // margin around the pill, and only the margin above it: the bottom of the
  // module is the bottom of the screen, where the wall shift hides a strip.
  const dock = (id: string): ModuleInstance => ({
    id, type: 'display-control', position: { x: 0, y: 1740 }, size: { w: 1080, h: 180 }, zIndex: 5, style: { ...DEFAULT_MODULE_STYLE },
    showOnEveryScreen: true,
    config: { layout: 'dock', defaultTarget: 'self', allowRetargeting: false, compact: false },
  });
  const screensFor = (prefix: string) => [
    makeScreen(`${prefix}-a`, 'A', [textModule(A), dock(`${prefix}-dock`)]),
    makeScreen(`${prefix}-b`, 'B', [textModule(B)]),
  ];
  const config = baseConfig({
    displays: [
      { id: 'hall', name: 'Hall', screens: screensFor('hall') },
      { id: 'kitchen', name: 'Kitchen', screens: screensFor('kitchen'), settings: { pixelShift: true } },
    ],
  });
  const pill = () => page.getByTestId('display-control-dock');
  const offsetOf = async () => {
    const t = await pill().evaluate((el) => (el as HTMLElement).style.transform);
    const match = t.match(/^translate\((-?[0-9]+)px, (-?[0-9]+)px\)$/);
    return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
  };

  // A fixed minute, so the walk is at the same step on every run. At this one
  // a pill a pixel or two shorter than its box once sat a pixel below where
  // it rests.
  await page.clock.install({ time: new Date('2026-11-15T15:43:33Z') });
  await renderOnDisplay(page, request, config, '/display/kitchen');
  await expect(pill()).toBeVisible();
  await expect.poll(offsetOf).not.toBeNull();
  const first = (await offsetOf())!;
  // At most 30 px either way along the dock, and up to 12 px up from where it rests, never down.
  expect(Math.abs(first.x)).toBeLessThanOrEqual(30);
  expect(first.y).toBeGreaterThanOrEqual(-12);
  expect(first.y).toBeLessThanOrEqual(0);
  expect(await pill().evaluate((el) => getComputedStyle(el).transitionDuration)).toBe('0s');

  // A minute on, it has stepped exactly a pixel on each axis: both reaches
  // were measured as more than zero, and it steps rather than glides.
  await page.clock.fastForward(60_000);
  await expect.poll(offsetOf).not.toEqual(first);
  const next = (await offsetOf())!;
  expect(Math.abs(next.x - first.x)).toBe(1);
  expect(Math.abs(next.y - first.y)).toBe(1);
  expect(next.y).toBeLessThanOrEqual(0);

  // Wherever it is, the pill stays inside the module's box.
  const moduleBox = (await page.locator('[data-layout="dock"]').boundingBox())!;
  const pillBox = (await pill().boundingBox())!;
  expect(pillBox.x).toBeGreaterThanOrEqual(moduleBox.x - 0.5);
  expect(pillBox.y).toBeGreaterThanOrEqual(moduleBox.y - 0.5);
  expect(pillBox.x + pillBox.width).toBeLessThanOrEqual(moduleBox.x + moduleBox.width + 0.5);
  expect(pillBox.y + pillBox.height).toBeLessThanOrEqual(moduleBox.y + moduleBox.height + 0.5);

  await page.goto('/display/hall');
  await expect(pill()).toBeVisible();
  expect(await pill().evaluate((el) => (el as HTMLElement).style.transform)).toBe('');
});

// ---------------------------------------------------------------------------
// Plugin-driven navigation events (SDK.emit → pluginEventBus → ScreenRotator).
// ---------------------------------------------------------------------------

test.describe('plugin navigate events', () => {
  // The nav bundle renders next/prev/goto-2 buttons, each firing a real
  // `navigate` event through the same SDK.emit path a shipped plugin uses.
  test.beforeEach(async ({ sandboxDir }) => {
    seedFixturePlugin(sandboxDir, { nav: true });
  });

  function navPluginModule(): ModuleInstance {
    return {
      id: 'nav-plugin',
      type: FIXTURE_PLUGIN_TYPE,
      position: { x: 0, y: 0 },
      size: { w: 400, h: 300 },
      zIndex: 1,
      style: { ...DEFAULT_MODULE_STYLE },
      config: { label: 'NAV PLUGIN' },
    } as ModuleInstance;
  }

  /** Plugin lives on screen A (index 0); B and C are plain text screens. */
  function pluginFirstScreens() {
    return [
      makeScreen('a', 'A', [navPluginModule()]),
      makeScreen('b', 'B', [textModule(B)]),
      makeScreen('c', 'C', [textModule(C)]),
    ];
  }

  test("a plugin's next event advances the rotator", async ({ page, request }) => {
    await putConfig(request, baseConfig({
      screens: pluginFirstScreens(),
      settings: { rotationIntervalMs: 3_600_000 },
    }));
    await page.goto('/display');
    await expect(page.locator('[data-plugin-marker="e2e"]')).toBeVisible();

    await page.locator('[data-plugin-nav="next"]').click();
    await expect(page.getByText(B, { exact: true })).toBeVisible();
  });

  test("a plugin's prev event moves the rotator backward (wrapping to the last screen)", async ({ page, request }) => {
    await putConfig(request, baseConfig({
      screens: pluginFirstScreens(),
      settings: { rotationIntervalMs: 3_600_000 },
    }));
    await page.goto('/display');
    await expect(page.locator('[data-plugin-marker="e2e"]')).toBeVisible();

    // From index 0, prev wraps to the last screen (C).
    await page.locator('[data-plugin-nav="prev"]').click();
    await expect(page.getByText(C, { exact: true })).toBeVisible();
  });

  test("a plugin's goto event jumps to the targeted screen index", async ({ page, request }) => {
    await putConfig(request, baseConfig({
      screens: pluginFirstScreens(),
      settings: { rotationIntervalMs: 3_600_000 },
    }));
    await page.goto('/display');
    await expect(page.locator('[data-plugin-marker="e2e"]')).toBeVisible();

    // goto-2 emits { direction: 'screen', screenIndex: 2 } → screen C.
    await page.locator('[data-plugin-nav="goto-2"]').click();
    await expect(page.getByText(C, { exact: true })).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Screen-set switch (profile activation): the showing screen keeps its place
// when the new set still has it (placeAfterSetChange), and the pause clears.
// ---------------------------------------------------------------------------

test('activating a profile mid-session keeps the showing screen, drops the rest and clears pause', async ({ page, request }) => {
  // Start with all three screens and no active profile. The profile is defined
  // but dormant (no schedule, not active), so all screens rotate initially.
  const profile: Profile = { id: 'subset', name: 'Subset', screenIds: ['a', 'b'] };
  const config = baseConfig({
    screens: threeScreens(),
    settings: { rotationIntervalMs: 3_600_000 },
  });
  config.profiles = [profile];

  await renderOnDisplay(page, request, config);
  await expect(page.getByText(A, { exact: true })).toBeVisible();

  // Navigate to B (index 1) and pause there.
  await page.getByRole('button', { name: 'Go to screen 2: B' }).click();
  await expect(page.getByText(B, { exact: true })).toBeVisible();
  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toBeVisible();

  // Activate the profile mid-session. useLiveConfig picks up the PUT within its
  // 3s poll; the resolved screen set becomes [A, B] — a different screenKey.
  // B is still in the set, so the wall stays on it (no flash to A); the pause
  // is a hard reset on any set change.
  config.settings.activeProfile = 'subset';
  await putConfig(request, config);

  await expect(page.getByRole('button', { name: 'Go to screen 1: A' })).toBeVisible({ timeout: 9000 });
  await expect(page.getByText(B, { exact: true })).toBeVisible();
  await expect(page.getByTestId('pagination-dots').getByRole('button')).toHaveCount(2);
  await expect(page.getByTestId('pause-pill')).toHaveCount(0);
  // C is no longer in the active set, so it never mounts.
  await expect(page.getByText(C, { exact: true })).toHaveCount(0);
});
