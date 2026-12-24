import { test, expect } from '../fixtures';
import type { APIRequestContext, Page } from '@playwright/test';
import { putConfig, seedTodos, E2E_TODO_LIST_ID } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';
import type { ScreenConfiguration, Screen } from '@/types/config';

/**
 * Kiosk-side command CONSUMPTION. The enqueue side (remote buttons → queue)
 * lives in e2e/remote/remote.spec.ts; here we open a real display tab and
 * assert it reacts to commands drained from its per-display queue.
 *
 * useDisplayCommands (src/hooks/useDisplayCommands.ts) polls
 * `GET /api/display/commands?display=<id>` every HEARTBEAT_MS (3s) and
 * dispatches each drained command to a handler in
 * src/components/display/useDisplayControl.ts. Every assertion therefore
 * rides at least one 3s poll: timeouts are set comfortably above that.
 *
 * Each test uses a DISTINCT display id so the shared per-worker command
 * queue / statusMap never bleed between tests (queues are module-level in
 * src/lib/display-commands.ts, and files run their tests sequentially on one
 * worker server per playwright.config.ts `fullyParallel: false`).
 */

/** Build a config whose registry holds exactly this one display id. */
function displayConfig(
  id: string,
  screens: Screen[],
  settings: Record<string, unknown> = {},
): ScreenConfiguration {
  return baseConfig({
    settings,
    displays: [{ id, name: id, screens }],
  });
}

/**
 * Enqueue a command for `id` via the public route the remote/HA/curl clients
 * use. Simple commands take no body; brightness/alert carry a JSON payload.
 * (`dump-console-log` has no public enqueue route: it is solicited by the
 * diagnostics endpoint; see that test.)
 */
async function sendCommand(
  request: APIRequestContext,
  id: string,
  action: string,
  body?: Record<string, unknown>,
): Promise<void> {
  const res = await request.post(
    `/api/display/${action}?display=${encodeURIComponent(id)}`,
    body ? { data: body } : undefined,
  );
  expect(res.ok()).toBe(true);
}

/** The SleepOverlay is the only element at z-index 9997 (SleepOverlay.tsx). */
const OVERLAY = '[style*="9997"]';

async function openDisplay(
  page: Page,
  request: APIRequestContext,
  config: ScreenConfiguration,
  id: string,
  // `attached` for a display whose sleep schedule covers now: a sleeping
  // canvas stays mounted but is not drawn, which Playwright reads as hidden.
  ready: 'visible' | 'attached' = 'visible',
): Promise<void> {
  await putConfig(request, config);
  await page.goto(`/display/${id}`);
  const first = page.locator('[data-module-type]').first();
  if (ready === 'attached') await expect(first).toBeAttached();
  else await expect(first).toBeVisible();
}

/**
 * 31 s of the wall's clock, enough for its schedule check, then a beat the hub
 * has answered. The jump runs in a few real milliseconds and takes the 15 s
 * deadline of a beat still on its way with it. The page gives that beat up,
 * but a hub that has only just started still answers it, and would hand it
 * the next command queued: gone from the queue, and read by nobody.
 */
async function runPastScheduleCheck(page: Page): Promise<void> {
  await page.clock.runFor(31_000);
  const answered = page.waitForResponse((res) => res.url().includes('/api/display/commands') && res.ok());
  await page.clock.runFor(3_000);
  await answered;
}

test('next-screen and prev-screen navigate the visible screen', async ({ page, request }) => {
  const id = 'cmd-nav';
  await openDisplay(
    page,
    request,
    // Rotation frozen (baseConfig default interval is 1h), so ONLY the remote
    // nav commands can change which screen is mounted.
    displayConfig(id, [
      makeScreen('a', 'A', [textModule('NAV SCREEN ALPHA')]),
      makeScreen('b', 'B', [textModule('NAV SCREEN BRAVO')]),
    ]),
    id,
  );

  await expect(page.getByText('NAV SCREEN ALPHA', { exact: true })).toBeVisible();

  await sendCommand(request, id, 'next-screen');
  // Only the current screen is mounted (ScreenRotator renders one ScreenRenderer),
  // so the advance is observable as ALPHA leaving the DOM and BRAVO entering.
  await expect(page.getByText('NAV SCREEN BRAVO', { exact: true })).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('NAV SCREEN ALPHA', { exact: true })).toHaveCount(0);

  await sendCommand(request, id, 'prev-screen');
  await expect(page.getByText('NAV SCREEN ALPHA', { exact: true })).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('NAV SCREEN BRAVO', { exact: true })).toHaveCount(0);
});

test('goto-screen jumps to a screen by name (case-insensitive) or id, and ignores unknown targets', async ({ page, request }) => {
  const id = 'cmd-goto';
  // useDisplayCommands' poll effect depends only on [displayId, enabled]
  // (stable primitives), so unlike useSleepManager's schedule-check interval
  // it never gets torn down mid-window by a config-poll reference change:
  // `page.clock` can drive it with an exact runFor instead of generous margin.
  await page.clock.install();
  await openDisplay(
    page,
    request,
    // Rotation frozen (baseConfig default interval is 1h) so only goto-screen
    // commands change the mounted screen. Screen names are what a voice
    // sentence would say; ids are what a scripted caller would send.
    displayConfig(id, [
      makeScreen('goto-a', 'Front Door', [textModule('GOTO SCREEN ALPHA')]),
      makeScreen('goto-b', 'Calendar', [textModule('GOTO SCREEN BRAVO')]),
      makeScreen('goto-c', 'Photos', [textModule('GOTO SCREEN CHARLIE')]),
    ]),
    id,
  );

  await expect(page.getByText('GOTO SCREEN ALPHA', { exact: true })).toBeVisible();

  // By name, wrong case: the resolver (resolveScreenTargetIndex) lowercases
  // both sides, which is what makes voice targets workable.
  await sendCommand(request, id, 'goto-screen', { screen: 'calendar' });
  await page.clock.runFor(3_000);
  await expect(page.getByText('GOTO SCREEN BRAVO', { exact: true })).toBeVisible();
  await expect(page.getByText('GOTO SCREEN ALPHA', { exact: true })).toHaveCount(0);

  // By exact screen id.
  await sendCommand(request, id, 'goto-screen', { screen: 'goto-c' });
  await page.clock.runFor(3_000);
  await expect(page.getByText('GOTO SCREEN CHARLIE', { exact: true })).toBeVisible();

  // Unknown target: the hub knows the display's screens and refuses it in
  // words, so nothing is queued and the wall stays put.
  const unknown = await request.post(`/api/display/goto-screen?display=${encodeURIComponent(id)}`, { data: { screen: 'garage' } });
  expect(unknown.status()).toBe(404);
  expect((await unknown.json()).error).toBe('No screen called "garage" on this display');
  await page.clock.runFor(3_000);
  await expect(page.getByText('GOTO SCREEN CHARLIE', { exact: true })).toBeVisible();

  // Broadcast is rejected at the route boundary (screen sets are per-display).
  const res = await request.post('/api/display/goto-screen?display=all', {
    data: { screen: 'Calendar' },
  });
  expect(res.status()).toBe(400);
});

test('module-enabled hides one module on the wall, and a toggle brings it back', async ({ page, request }) => {
  const id = 'cmd-module-enabled';
  const target = textModule('MODULE THAT HIDES');
  await openDisplay(
    page,
    request,
    displayConfig(id, [
      makeScreen('s', 'S', [textModule('MODULE THAT STAYS'), { ...target, position: { x: 100, y: 400 } }]),
    ]),
    id,
  );
  await expect(page.getByText('MODULE THAT HIDES', { exact: true })).toBeVisible();

  // Not a queued command: the verb writes config, and the wall sees it on its
  // next config poll.
  await sendCommand(request, id, 'module-enabled', { moduleId: target.id, enabled: false });
  await expect(page.getByText('MODULE THAT HIDES', { exact: true })).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText('MODULE THAT STAYS', { exact: true })).toBeVisible();

  await sendCommand(request, id, 'module-enabled', { moduleId: target.id });
  await expect(page.getByText('MODULE THAT HIDES', { exact: true })).toBeVisible({ timeout: 8000 });
});

test('sleep blacks out the display; wake restores content and resumes a paused rotator', async ({ page, request }) => {
  const id = 'cmd-sleep';
  await openDisplay(
    page,
    request,
    // Short interval so the rotator visibly resumes within the timeout AFTER
    // wake clears pause. Sleep is ENABLED (with far-off idle/schedule windows
    // that never fire during the test) because dimOpacity short-circuits to 0
    // when the sleep feature is off: a remote `sleep` only blacks the screen
    // out (opacity 1) when sleep is enabled (useSleepManager).
    displayConfig(
      id,
      [
        makeScreen('a', 'A', [textModule('SLEEP SCREEN ALPHA')]),
        makeScreen('b', 'B', [textModule('SLEEP SCREEN BRAVO')]),
      ],
      {
        rotationIntervalMs: 1500,
        sleep: { enabled: true, dimAfterMinutes: 600, sleepAfterMinutes: 600, dimBrightness: 20 },
      },
    ),
    id,
  );

  // Pause the rotator by double-tapping the active pagination dot, then record
  // which screen we're parked on (rotation may have advanced once before the
  // tap landed, so read it dynamically rather than assuming ALPHA).
  await page.locator('button[aria-current="true"]').dblclick();
  await expect(page.getByTestId('pause-pill')).toBeVisible();
  const parkedOnAlpha = await page.getByText('SLEEP SCREEN ALPHA', { exact: true }).isVisible();

  // Sleep → the full-screen dim overlay appears (opacity animates to 1).
  await sendCommand(request, id, 'sleep');
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 8000 });
  await expect(page.locator(OVERLAY).locator('> div').first()).toHaveCSS('opacity', '1');

  // Wake → overlay leaves, the asleep→active transition clears pause
  // (ScreenRotator), and auto-rotation resumes onto the other screen.
  await sendCommand(request, id, 'wake');
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByTestId('pause-pill')).toHaveCount(0);
  const resumedText = parkedOnAlpha ? 'SLEEP SCREEN BRAVO' : 'SLEEP SCREEN ALPHA';
  await expect(page.getByText(resumedText, { exact: true })).toBeVisible({ timeout: 8000 });
});

test('sleep-override holds the display awake against an active sleep schedule; a plain wake does not', async ({ page, request }) => {
  // Both client timers in play here (useDisplayCommands' 3s command poll and
  // useSleepManager's 10s schedule check) are page.clock-fakeable. The
  // schedule check isn't exactly-timed (see sleep.spec.ts's file header: a
  // config-poll reference change can tear down and restart it mid-window), so
  // waits on it use the same generous 31s virtual margin as there; it's still
  // ~instant in real time. The command poll's effect deps are stable, so a
  // command drain only needs one exact 3s tick.
  const id = 'cmd-sleep-override';
  await page.clock.install();
  await openDisplay(
    page,
    request,
    // An always-active sleep window: the schedule re-asserts sleep on every
    // 10s tick, so anything still visible after a wake + hold proves a hold.
    // wakeHoldMinutes: 0 disables the explicit-wake hold so the plain-wake
    // control case below actually re-sleeps; the default hold has its own
    // test after this one.
    displayConfig(id, [makeScreen('s', 'S', [textModule('OVERRIDE SCREEN')])], {
      sleep: {
        enabled: true,
        dimAfterMinutes: 600,
        sleepAfterMinutes: 600,
        dimBrightness: 20,
        schedule: { startTime: '00:00', endTime: '23:59' },
        wakeHoldMinutes: 0,
      },
    }),
    id,
    'attached',
  );

  // The schedule blacks the display out within the first tick.
  await runPastScheduleCheck(page);
  await expect(page.locator(OVERLAY)).toBeVisible();

  // A plain wake is re-slept by the next 10s tick (the control case).
  await sendCommand(request, id, 'wake');
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toHaveCount(0);
  await runPastScheduleCheck(page);
  await expect(page.locator(OVERLAY)).toBeVisible();

  // sleep-override: wake + hold. The schedule demonstrably tries and fails to
  // re-assert during the hold (31s of ticks, still far under the 5-minute hold).
  await sendCommand(request, id, 'sleep-override', { minutes: 5 });
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toHaveCount(0);
  await runPastScheduleCheck(page);
  await expect(page.locator(OVERLAY)).toHaveCount(0);

  // An explicit sleep cancels the hold and sticks (forceSleep clears it).
  await sendCommand(request, id, 'sleep');
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toBeVisible();
});

test('the default wake hold keeps a plain wake alive through the sleep window, and navigation wakes a sleeping display', async ({ page, request }) => {
  // Same fake-clock structure as the sleep-override test above.
  const id = 'cmd-wake-hold';
  await page.clock.install();
  await openDisplay(
    page,
    request,
    // No wakeHoldMinutes → the DEFAULT_WAKE_HOLD_MINUTES hold applies to
    // explicit wakes during the always-active sleep window (issue #26).
    displayConfig(
      id,
      [
        makeScreen('a', 'A', [textModule('HOLD SCREEN ALPHA')]),
        makeScreen('b', 'B', [textModule('HOLD SCREEN BRAVO')]),
      ],
      {
        sleep: {
          enabled: true,
          dimAfterMinutes: 600,
          sleepAfterMinutes: 600,
          dimBrightness: 20,
          schedule: { startTime: '00:00', endTime: '23:59' },
        },
      },
    ),
    id,
    'attached',
  );

  // The schedule blacks the display out within the first tick.
  await runPastScheduleCheck(page);
  await expect(page.locator(OVERLAY)).toBeVisible();

  // A plain wake now holds: the schedule demonstrably tries and fails to
  // re-assert during the hold (31s of ticks, still far under the 5-minute
  // DEFAULT_WAKE_HOLD_MINUTES hold).
  await sendCommand(request, id, 'wake');
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toHaveCount(0);
  await runPastScheduleCheck(page);
  await expect(page.locator(OVERLAY)).toHaveCount(0);

  // An explicit sleep cancels the hold and sticks.
  await sendCommand(request, id, 'sleep');
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toBeVisible();

  // next-screen on the sleeping display wakes it onto the other screen
  // (previously it navigated invisibly under the opaque overlay), and the
  // wake carries the same hold.
  // Asleep, so "which screen is up" is which one is mounted (one screen at a time), not which is drawn.
  const onAlpha = (await page.getByText('HOLD SCREEN ALPHA', { exact: true }).count()) > 0;
  await sendCommand(request, id, 'next-screen');
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toHaveCount(0);
  const nextText = onAlpha ? 'HOLD SCREEN BRAVO' : 'HOLD SCREEN ALPHA';
  await expect(page.getByText(nextText, { exact: true })).toBeVisible();
});

test('brightness dims the display, and brightness 100 restores it', async ({ page, request }) => {
  const id = 'cmd-bright';
  await openDisplay(
    page,
    request,
    // A blank screensaver so the dim overlay is a single child div whose
    // opacity is the value under test (no clock screensaver layered on top).
    displayConfig(id, [makeScreen('s', 'S', [textModule('BRIGHTNESS SCREEN')])], {
      screensaver: { mode: 'blank' },
    }),
    id,
  );

  // value 50 → dimmed (setRemoteBrightness, useSleepManager): overlay opacity
  // = 1 - 50/100 = 0.5. toHaveCSS polls out the 1s opacity transition.
  await sendCommand(request, id, 'brightness', { value: 50 });
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 8000 });
  await expect(page.locator(OVERLAY).locator('> div').first()).toHaveCSS('opacity', '0.5');

  // value 100 → active threshold: the overlay unmounts entirely.
  await sendCommand(request, id, 'brightness', { value: 100 });
  await expect(page.locator(OVERLAY)).toHaveCount(0, { timeout: 8000 });
});

/**
 * A standing brightness is a working display, not a sleeping one.
 *
 * ScreenRotator swallows clicks at capture while the display is dimmed or
 * asleep, so the touch that wakes a sleeping wall cannot also press whatever
 * is under the finger. A remote brightness of 1-99 also reports 'dimmed', but
 * that dim shows normal content with no screensaver over it, and gating on
 * the state alone made every tap on such a display do nothing, with the
 * content plainly visible and nothing on screen to explain why.
 */
test('a todo still checks off while the display sits at a standing brightness', async ({ page, request, sandboxDir }) => {
  const id = 'cmd-dim-tap';
  seedTodos(sandboxDir);
  const todo = buildModuleInstance('todo', { listId: E2E_TODO_LIST_ID, interactive: true });
  await openDisplay(
    page,
    request,
    displayConfig(id, [makeScreen('s1', 'S1', [todo])], { screensaver: { mode: 'blank' } }),
    id,
  );

  const row = page.locator('[data-module-type="todo"]').getByRole('button', { name: /ACTIVE ITEM/ });
  await expect(row).toHaveAttribute('aria-pressed', 'false');

  await sendCommand(request, id, 'brightness', { value: 50 });
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 8000 });

  // Still readable, so still tappable.
  await row.click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
});

test('alert renders its title and message; clear-alerts removes it', async ({ page, request }) => {
  const id = 'cmd-alert';
  await openDisplay(
    page,
    request,
    displayConfig(id, [makeScreen('s', 'S', [textModule('ALERT SCREEN')])]),
    id,
  );

  // type 'urgent' → persistent by default (no auto-dismiss), so the overlay
  // stays up until clear-alerts arrives.
  await sendCommand(request, id, 'alert', {
    type: 'urgent',
    title: 'E2E ALERT TITLE',
    message: 'E2E ALERT BODY',
  });
  await expect(page.getByText('E2E ALERT TITLE')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('E2E ALERT BODY')).toBeVisible();

  await sendCommand(request, id, 'clear-alerts');
  await expect(page.getByText('E2E ALERT TITLE')).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText('E2E ALERT BODY')).toHaveCount(0);
});

test('an urgent alert wakes a sleeping display and it sleeps again when dismissed; a routine alert waits', async ({ page, request }) => {
  const id = 'cmd-alert-wake';
  // Sleep is disabled below, so useSleepManager's effect never sets up its
  // own interval: the only client timer in play is useDisplayCommands' 3s
  // command poll, which (stable [displayId, enabled] deps) never gets torn
  // down mid-window, so page.clock can drive it with exact runFor calls.
  await page.clock.install();
  await openDisplay(
    page,
    request,
    // Sleep disabled: only the remote sleep command blacks the display out,
    // so nothing automatic can wake or re-sleep it under the test.
    displayConfig(id, [makeScreen('s', 'S', [textModule('ALERT WAKE SCREEN')])]),
    id,
  );

  await sendCommand(request, id, 'sleep');
  await page.clock.runFor(3_000);
  await expect(page.locator(OVERLAY)).toBeVisible();

  // A routine alert must not light a bedroom at 2 AM: it is dropped, not
  // queued for whoever touches the panel in the morning.
  await sendCommand(request, id, 'alert', { type: 'info', title: 'ROUTINE WHILE ASLEEP', message: 'body', duration: 0 });
  await page.clock.runFor(3_000);
  await expect(page.getByText('ROUTINE WHILE ASLEEP')).toHaveCount(0);
  await expect(page.locator(OVERLAY)).toBeVisible();

  // An urgent alert wakes the display and shows as the full-width bar.
  await sendCommand(request, id, 'alert', { type: 'urgent', title: 'SMOKE DETECTED', message: 'Basement smoke alarm' });
  await page.clock.runFor(3_000);
  await expect(page.getByTestId('alert-urgent')).toBeVisible();
  await expect(page.locator(OVERLAY)).toHaveCount(0);

  // Dismissing the bar puts the display back to sleep.
  await page.getByTestId('alert-dismiss').first().click();
  await expect(page.getByTestId('alert-urgent')).toHaveCount(0);
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 8000 });
});

test('an alert with a short duration renders then auto-dismisses without a clear-alerts command', async ({ page, request }) => {
  const id = 'cmd-alert-timeout';
  await openDisplay(
    page,
    request,
    displayConfig(id, [makeScreen('s', 'S', [textModule('ALERT TIMEOUT SCREEN')])]),
    id,
  );

  // A non-persistent alert: showAlert (alert-store) arms a setTimeout for
  // `duration` ms, so the overlay appears and then removes itself: no
  // clear-alerts is sent. 1200ms is short enough to keep runtime sane but wide
  // enough that Playwright's DOM polling reliably samples the visible window.
  await sendCommand(request, id, 'alert', {
    type: 'info',
    title: 'AUTO DISMISS TITLE',
    message: 'AUTO DISMISS BODY',
    duration: 1200,
  });
  await expect(page.getByText('AUTO DISMISS TITLE')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('AUTO DISMISS BODY')).toBeVisible();

  // The store's auto-dismiss timer fires ~1.2s after the alert was shown.
  await expect(page.getByText('AUTO DISMISS TITLE')).toHaveCount(0, { timeout: 8000 });
  await expect(page.getByText('AUTO DISMISS BODY')).toHaveCount(0);
});

test('multiple alerts respect maxVisible, showing only the most recent ones', async ({ page, request }) => {
  const id = 'cmd-alert-queue';
  await openDisplay(
    page,
    request,
    // maxVisible 2 → AlertOverlay renders `alerts.slice(-2)`: the two newest
    // alerts, oldest of the pair first. defaultDuration 0 keeps the per-type
    // default in play, but each alert below carries an explicit duration 0 so
    // none auto-dismiss and the queue state is stable to assert.
    displayConfig(id, [makeScreen('s', 'S', [textModule('ALERT QUEUE SCREEN')])], {
      alerts: { enabled: true, position: 'top', maxVisible: 2, defaultDuration: 0 },
    }),
    id,
  );

  // Four persistent alerts. They accumulate in the store regardless of whether
  // they drain in one poll or several, so the final rendered set is deterministic.
  for (const n of [1, 2, 3, 4]) {
    await sendCommand(request, id, 'alert', {
      type: 'info',
      title: `QUEUE ALERT ${n}`,
      message: `queue body ${n}`,
      duration: 0,
    });
  }

  // Only the two newest render (visible count === maxVisible === 2)...
  await expect(page.getByText('QUEUE ALERT 3', { exact: true })).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('QUEUE ALERT 4', { exact: true })).toBeVisible();
  // ...and the two oldest are queued but not rendered, proving the cap trims the
  // front of the list rather than the back.
  await expect(page.getByText('QUEUE ALERT 1', { exact: true })).toHaveCount(0);
  await expect(page.getByText('QUEUE ALERT 2', { exact: true })).toHaveCount(0);
});

test('brightness 0 blacks the display out, a mid value dims it, and the dim survives a screen rotation', async ({ page, request }) => {
  const id = 'cmd-bright-persist';
  await openDisplay(
    page,
    request,
    // Sleep ENABLED (idle windows pushed far out so they never fire during the
    // test) because brightness 0 routes through the asleep state with a null
    // override: dimOpacity only resolves to 1 there when sleep is enabled
    // (otherwise it short-circuits to 0). A blank screensaver so the overlay's
    // single child div is the dim layer under test. Two screens with the global
    // 1h rotation frozen, so ONLY the next-screen command changes which screen
    // is mounted.
    displayConfig(
      id,
      [
        makeScreen('a', 'A', [textModule('BRIGHT SCREEN ALPHA')]),
        makeScreen('b', 'B', [textModule('BRIGHT SCREEN BRAVO')]),
      ],
      {
        screensaver: { mode: 'blank' },
        sleep: { enabled: true, dimAfterMinutes: 600, sleepAfterMinutes: 600, dimBrightness: 20 },
      },
    ),
    id,
  );

  // value 0 → asleep: the black layer is fully opaque.
  await sendCommand(request, id, 'brightness', { value: 0 });
  await expect(page.locator(OVERLAY)).toBeVisible({ timeout: 8000 });
  await expect(page.locator(OVERLAY).locator('> div').first()).toHaveCSS('opacity', '1');

  // value 40 → dimmed: overlay opacity = 1 - 40/100 = 0.6. toHaveCSS polls out
  // the 1s opacity transition down from 1.
  await sendCommand(request, id, 'brightness', { value: 40 });
  await expect(page.locator(OVERLAY).locator('> div').first()).toHaveCSS('opacity', '0.6');

  // Record which screen we're parked on (rotation is frozen → ALPHA, but read
  // it rather than assume).
  const onAlpha = await page.getByText('BRIGHT SCREEN ALPHA', { exact: true }).isVisible();

  // Advance to the other screen. The brightness override lives in
  // useSleepManager, mounted once at the rotator level above the swapping
  // ScreenRenderer, so it must survive the screen change: opacity stays 0.6.
  await sendCommand(request, id, 'next-screen');
  const nextText = onAlpha ? 'BRIGHT SCREEN BRAVO' : 'BRIGHT SCREEN ALPHA';
  await expect(page.getByText(nextText, { exact: true })).toBeVisible({ timeout: 8000 });
  await expect(page.locator(OVERLAY).locator('> div').first()).toHaveCSS('opacity', '0.6');
});

test('reload reloads the kiosk page', async ({ page, request }) => {
  const id = 'cmd-reload';
  await openDisplay(
    page,
    request,
    displayConfig(id, [makeScreen('s', 'S', [textModule('RELOAD SCREEN')])]),
    id,
  );

  // Stamp the current window; a real reload (window.location.reload) wipes it.
  await page.evaluate(() => {
    (window as unknown as { __hsBeforeReload?: number }).__hsBeforeReload = Date.now();
  });
  expect(await page.evaluate(() => (window as unknown as { __hsBeforeReload?: number }).__hsBeforeReload)).toBeGreaterThan(0);

  const reloaded = page.waitForEvent('load', { timeout: 10000 });
  await sendCommand(request, id, 'reload');
  await reloaded;

  // Fresh execution context → the stamp is gone, proving a navigation happened.
  expect(await page.evaluate(() => (window as unknown as { __hsBeforeReload?: number }).__hsBeforeReload)).toBeUndefined();
  await expect(page.getByText('RELOAD SCREEN')).toBeVisible();
});

test('dump-console-log snapshots the browser console buffer and the hub stores it', async ({ page, request }) => {
  const id = 'cmd-console';
  await openDisplay(
    page,
    request,
    displayConfig(id, [makeScreen('s', 'S', [textModule('CONSOLE SCREEN')])]),
    id,
  );

  // Put a marker into the page's console ring buffer (installed on mount by
  // ScreenRotator via installConsoleBuffer). openDisplay's visibility wait
  // resolves when the module paints, which can beat the effect that wraps
  // console: on a cold worker the marker then lands in the native console,
  // the buffer stays empty, and the upload posts zero entries. A wrapped
  // console.log is never "[native code]", minified or not, so wait for that.
  await page.waitForFunction(() => !console.log.toString().includes('[native code]'));
  await page.evaluate(() => console.log('E2E_CONSOLE_MARKER'));

  // dump-console-log has no public enqueue route: the diagnostics endpoint
  // broadcasts it to every configured display and then polls for the upload.
  const uploadResponse = page.waitForResponse(
    (r) => r.url().includes('/api/display/console-log') && r.request().method() === 'POST',
    { timeout: 15000 },
  );
  const diagnostics = request.get('/api/system/diagnostics');

  const upload = await uploadResponse;
  expect(upload.status()).toBe(200);
  const uploadBody = (await upload.json()) as { ok: boolean; stored: number };
  expect(uploadBody.ok).toBe(true);
  expect(uploadBody.stored).toBeGreaterThanOrEqual(1);

  // The browser posted its own buffer, keyed to this display, marker included.
  const posted = upload.request().postDataJSON() as { displayId: string; entries: unknown[] };
  expect(posted.displayId).toBe(id);
  expect(JSON.stringify(posted.entries)).toContain('E2E_CONSOLE_MARKER');

  // Let the diagnostics bundle finish (it streams a ZIP once the log lands).
  const diagRes = await diagnostics;
  expect(diagRes.status()).toBe(200);
});

test('the open kiosk tab posts a live heartbeat with real browser fields', async ({ page, request }) => {
  const id = 'cmd-heartbeat';
  await openDisplay(
    page,
    request,
    displayConfig(id, [
      makeScreen('a', 'A', [textModule('HEARTBEAT SCREEN A')]),
      makeScreen('b', 'B', [textModule('HEARTBEAT SCREEN B')]),
    ]),
    id,
  );

  // useStatusReporter posts on mount (the first significant-change effect) and
  // every 30s after. Unlike the synthetic postHeartbeat helper, a real browser
  // report carries browserStats (userAgent, chromium version) and a derived
  // reportedViewport: assert those to prove the heartbeat came from the tab.
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/display/status?display=${id}`);
        if (!res.ok()) return null;
        return res.json();
      },
      { timeout: 12000 },
    )
    .toMatchObject({
      screenCount: 2,
      displayState: 'active',
      currentScreen: { id: expect.stringMatching(/.+/) },
      browserStats: { userAgent: expect.stringContaining('Chrome') },
      reportedViewport: { width: expect.any(Number), height: expect.any(Number) },
    });

  // Sanity-check the viewport dimensions are the browser's real innerWidth/Height.
  const status = await (await request.get(`/api/display/status?display=${id}`)).json();
  expect(status.reportedViewport.width).toBeGreaterThan(0);
  expect(status.reportedViewport.height).toBeGreaterThan(0);
});

test('the heartbeat reports brightness, the alert count and the timer session the tab is showing', async ({ page, request }) => {
  const id = 'cmd-heartbeat-facts';
  await openDisplay(
    page,
    request,
    displayConfig(id, [makeScreen('a', 'A', [textModule('FACTS SCREEN')])], {
      screensaver: { mode: 'blank' },
    }),
    id,
  );
  const status = async () => {
    const res = await request.get(`/api/display/status?display=${id}`);
    return res.ok() ? res.json() : null;
  };

  // A fully lit, quiet display: 100%, no alerts, no timer.
  await expect.poll(status, { timeout: 12000 }).toMatchObject({
    brightness: 100,
    activeAlerts: 0,
    timerSessionId: null,
  });

  // The remote holds its slider at the sent value until this arrives, so a
  // brightness command must be answered on the spot (not on the 30s beat).
  await sendCommand(request, id, 'brightness', { value: 40 });
  await expect.poll(status, { timeout: 8000 }).toMatchObject({ brightness: 40, displayState: 'dimmed' });

  // An alert on screen bumps the count immediately; clear-alerts zeroes it.
  await sendCommand(request, id, 'alert', { type: 'urgent', title: 'FACTS ALERT', message: '' });
  await expect.poll(status, { timeout: 8000 }).toMatchObject({ activeAlerts: 1 });
  await sendCommand(request, id, 'clear-alerts');
  await expect.poll(status, { timeout: 8000 }).toMatchObject({ activeAlerts: 0 });

  // A timer session the tab is showing rides the heartbeat as its id, and
  // drops back to null once it is cancelled.
  const start = await request.post('/api/timers/session', {
    data: { action: 'start', kind: 'quick', durationSec: 600, targets: [id], view: 'face', sound: false },
  });
  expect(start.ok()).toBe(true);
  const sessionId = (await start.json()).session.id as string;
  await expect(page.getByTestId('timer-overlay')).toBeVisible({ timeout: 8000 });
  await expect.poll(status, { timeout: 8000 }).toMatchObject({ timerSessionId: sessionId });
  await request.post('/api/timers/session', { data: { action: 'cancel' } });
  await expect.poll(status, { timeout: 8000 }).toMatchObject({ timerSessionId: null });
});
