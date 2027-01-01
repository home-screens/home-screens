import { test, expect } from '../fixtures';
import { postHeartbeat, putConfig } from '../helpers/api';
import { baseConfig, choreChartModule, makeScreen, textModule } from '../helpers/config-fixtures';
import { drainCommands, postDisplayStatus } from '../helpers/display';
import { buildModuleInstance } from '../helpers/module-fixtures';
import { NO_VALUE } from '@/lib/constants';
import { openTab } from '../helpers/remote';

/** Two named displays with distinct screen sets, for per-display targeting tests. */
function twoDisplays(
  a: { id: string; name: string },
  b: { id: string; name: string },
) {
  return baseConfig({
    displays: [
      { id: a.id, name: a.name, screens: [
        makeScreen('s1', 'S1', [textModule('A ONE')]),
        makeScreen('s2', 'S2', [textModule('A TWO')]),
      ] },
      { id: b.id, name: b.name, screens: [
        makeScreen('t1', 'T1', [textModule('B ONE')]),
      ] },
    ],
  });
}

test.beforeEach(async ({ request }) => {
  await putConfig(request, baseConfig());
  // Drain any commands left over from a previous test in this worker
  await request.get('/api/display/commands');
});

test('sleep button enqueues a sleep command for the display', async ({ page, request }) => {
  // Controls stay inert until the display has reported in: a command to a
  // display the hub has never heard from cannot be confirmed or reverted.
  await postHeartbeat(request);
  await page.goto('/remote?tab=control');
  const sleepButton = page.getByRole('button', { name: 'Put the wall to sleep' });
  await expect(sleepButton).toBeEnabled();
  await sleepButton.click();
  // The button flips optimistically and says who it is waiting on.
  await expect(page.getByText('Waiting for the wall…')).toBeVisible();

  // Poll the same queue the kiosk polls (the default queue, __default__)
  await expect
    .poll(async () => {
      const res = await request.get('/api/display/commands');
      const body = await res.json();
      return (body.commands as Array<{ type: string }>).map((c) => c.type);
    }, { timeout: 5000 })
    .toContain('sleep');
});

test('next-screen button enqueues a next command', async ({ page, request }) => {
  await putConfig(request, baseConfig({
    screens: [
      makeScreen('a', 'A', [textModule('ALPHA')]),
      makeScreen('b', 'B', [textModule('BRAVO')]),
    ],
  }));
  // The screen-nav buttons stay disabled until a live display heartbeat reports
  // screenCount > 0, and handleNav no-ops without a status. Seed one.
  await postHeartbeat(request, { screenCount: 2, currentIndex: 0 });
  await page.goto('/remote?tab=control');

  const nextButton = page.getByRole('button', { name: 'Next screen' });
  await expect(nextButton).toBeEnabled(); // waits out the 5s status poll
  await nextButton.click();

  await expect
    .poll(async () => {
      const res = await request.get('/api/display/commands');
      const body = await res.json();
      return (body.commands as Array<{ type: string }>).map((c) => c.type);
    }, { timeout: 5000 })
    .toContain('next-screen');
});

test('family tabs stay on the bar without their modules and explain the gap', async ({ page }) => {
  await page.goto('/remote?tab=control');
  await expect(page.getByRole('button', { name: 'Put the wall to sleep' })).toBeVisible();
  // exact match: the backup action's accessible name contains the word "chores"
  // ("Download config, chores, meals & rewards"), so a substring match would
  // false-positive. The real tab-bar button is aria-label="Chores".
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await expect(page.getByText('No chore chart yet')).toBeVisible();
  // The way out is named, not implied.
  await expect(page.getByText('/editor')).toBeVisible();

  await openTab(page, 'Meals');
  await expect(page.getByText('No meal planner yet')).toBeVisible();

  await openTab(page, 'Photos');
  await expect(page.getByText('No photo slideshow yet')).toBeVisible();
});

test('with letters too large for the bar only the open tab keeps its word, and every tab stays in reach', async ({ page }) => {
  await page.goto('/remote');
  const tab = (name: string) => page.getByRole('navigation').getByRole('button', { name, exact: true });
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(tab('Lists').getByText('Lists')).toBeVisible();
  // As an Android phone does, also while the page is open: larger than the page asked for.
  await page.addStyleTag({ content: 'nav button span { font-size: 24px !important; }' });
  await expect(tab('Lists').getByText('Lists')).toBeHidden();
  await expect(tab('More')).toBeInViewport({ ratio: 1 });
  await tab('Lists').click();
  await expect(tab('Lists').getByText('Lists')).toBeVisible();
  await expect(tab('Today').getByText('Today')).toBeHidden();
});

test('chores tab shows the real chart once a chore-chart module exists', async ({ page, request }) => {
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [choreChartModule()])],
  }));
  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Chores', exact: true }).click();
  await expect(page.getByText('No chore chart yet')).toBeHidden();
});

test('the wake button appears for an asleep display and dispatches a wake command', async ({ page, request }) => {
  // Dedicated named display so the asleep status lands in its own statusMap
  // slot and never poisons the default __default__ slot the pre-existing sleep
  // test polls.
  await putConfig(request, twoDisplays({ id: 'wakekit', name: 'Wake Kitchen' }, { id: 'wakemain', name: 'Wake Main' }));
  await drainCommands(request, 'wakekit');
  // Seed an asleep heartbeat so the status poll flips the quick-action button
  // from "Put the wall to sleep" to "Wake the wall". It goes to a named display's own
  // slot: an asleep status left in the single wall's slot would reach the
  // sleep test that shares this worker.
  await postDisplayStatus(request, 'wakekit', { displayState: 'asleep' });
  await page.goto('/remote?tab=control');

  // Target the asleep display so both the status poll and the wake dispatch
  // scope to it.
  await page.getByRole('button', { name: 'Wake Kitchen', exact: true }).click();

  const wakeButton = page.getByRole('button', { name: 'Wake the wall' });
  await expect(wakeButton).toBeVisible(); // waits out the status poll reporting asleep
  await wakeButton.click();

  await expect
    .poll(async () => (await drainCommands(request, 'wakekit')).map((c) => c.type), { timeout: 5000 })
    .toContain('wake');
});

/* A wall nobody can touch: the phone turns its calendar to another week while the family plans. */
test('the Calendar card shows only while the screen on show has a calendar that moves, and steps it', async ({ page, request }) => {
  const calendar = buildModuleInstance('calendar', { viewMode: 'week' });
  const upNext = buildModuleInstance('fullscreen-calendar', { view: 'up-next' });
  await putConfig(request, baseConfig({ screens: [
    makeScreen('screen-0', 'Week', [calendar]),
    makeScreen('screen-1', 'Up next', [upNext]),
  ] }));
  await postHeartbeat(request, { screenCount: 2, currentIndex: 0 });
  await page.goto('/remote?tab=control');

  const card = page.getByTestId('calendar-controls');
  await expect(card).toBeVisible();
  await expect(card).toContainText('Calendar');
  await card.getByTestId('calendar-later').click();
  await card.getByRole('button', { name: 'Today' }).click();
  await card.getByRole('button', { name: 'Earlier' }).click();
  const sent = (await drainCommands(request)).filter((c) => c.type === 'module-command').map((c) => c.payload);
  expect(sent).toEqual([
    { module: 'calendar', action: 'next' },
    { module: 'calendar', action: 'today' },
    { module: 'calendar', action: 'prev' },
  ]);

  // A view about right now has nothing to step, so the card goes.
  await postHeartbeat(request, { screenCount: 2, currentIndex: 1 });
  await expect(card).toHaveCount(0, { timeout: 15_000 });
});

/* The wall takes a few seconds to say that it moved. The card does not come in late meanwhile. */
test('the Calendar card comes with the name of the next screen, dimmed until the wall is there', async ({ page, request }) => {
  await putConfig(request, baseConfig({ screens: [
    makeScreen('screen-0', 'Hello', [textModule('ALPHA')]),
    makeScreen('screen-1', 'Week', [buildModuleInstance('calendar', { viewMode: 'week' })]),
  ] }));
  await postHeartbeat(request, { screenCount: 2, currentIndex: 0 });
  await page.goto('/remote?tab=control');

  const card = page.getByTestId('calendar-controls');
  const next = page.getByRole('button', { name: 'Next screen' });
  await expect(next).toBeEnabled();
  await expect(card).toHaveCount(0);

  // The wall has said nothing yet, so a press on the card would go nowhere.
  await next.click();
  await expect(card).toBeVisible({ timeout: 1_000 });
  for (const id of ['calendar-earlier', 'calendar-today', 'calendar-later']) {
    await expect(card.getByTestId(id)).toBeDisabled();
  }

  await postHeartbeat(request, { screenCount: 2, currentIndex: 1 });
  await expect(card.getByTestId('calendar-later')).toBeEnabled();

  // And it goes with the name too.
  await page.getByRole('button', { name: 'Previous screen' }).click();
  await expect(card).toHaveCount(0, { timeout: 1_000 });
  // A wall that never moves: the phone takes its guess back.
  await expect(card.getByTestId('calendar-later')).toBeEnabled({ timeout: 20_000 });
});

test('previous-screen button enqueues a prev command', async ({ page, request }) => {
  await putConfig(request, baseConfig({
    screens: [
      makeScreen('a', 'A', [textModule('ALPHA')]),
      makeScreen('b', 'B', [textModule('BRAVO')]),
    ],
  }));
  // Screen-nav buttons stay disabled until a heartbeat reports screenCount > 0.
  await postHeartbeat(request, { screenCount: 2, currentIndex: 1 });
  await page.goto('/remote?tab=control');

  const prevButton = page.getByRole('button', { name: 'Previous screen' });
  await expect(prevButton).toBeEnabled(); // waits out the 5s status poll
  await prevButton.click();

  await expect
    .poll(async () => (await drainCommands(request)).map((c) => c.type), { timeout: 5000 })
    .toContain('prev-screen');
});

test('the brightness slider posts its value to the targeted display queue', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'bkit', name: 'Bright Kitchen' }, { id: 'bmain', name: 'Bright Main' }));
  // Clear any leftover queue from a prior test in this worker.
  await drainCommands(request, 'bkit');
  await drainCommands(request, 'bmain');
  // The slider is inert until the targeted display has reported in.
  await postHeartbeat(request, { display: 'bkit', brightness: 100 });
  await page.goto('/remote?tab=control');

  // Target one display so the brightness POST carries displayId: 'bkit'.
  await page.getByRole('button', { name: 'Bright Kitchen', exact: true }).click();

  // Range inputs can't be filled directly; drive the native value setter and
  // dispatch the input event so React's onChange (and the debounced POST) fire.
  const slider = page.getByRole('slider');
  await expect(slider).toBeEnabled();
  await slider.evaluate((el) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, '40');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  let brightness: { type: string; payload?: Record<string, unknown> } | undefined;
  await expect
    .poll(async () => {
      const found = (await drainCommands(request, 'bkit')).find((c) => c.type === 'brightness');
      if (found) brightness = found;
      return brightness?.type;
    }, { timeout: 6000 })
    .toBe('brightness');
  expect(brightness?.payload?.value).toBe(40);
  // The command scoped to bkit; the sibling display never received it.
  expect((await drainCommands(request, 'bmain')).map((c) => c.type)).not.toContain('brightness');
});

test('the brightness slider starts from what the display reports, or the no-value mark until it has', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'brkit', name: 'Level Kitchen' }, { id: 'brmain', name: 'Level Main' }));
  // Kitchen last reported 40%; Main has never reported at all.
  await postHeartbeat(request, { display: 'brkit', displayState: 'dimmed', brightness: 40 });
  await page.goto('/remote?tab=control');

  await page.getByRole('button', { name: 'Level Kitchen', exact: true }).click();
  await expect(page.getByTestId('brightness-value')).toHaveText('40%');
  await expect(page.getByRole('slider')).toHaveValue('40');

  await page.getByRole('button', { name: 'Level Main', exact: true }).click();
  await expect(page.getByTestId('brightness-value')).toHaveText(NO_VALUE);
  await expect(page.getByRole('slider')).toBeDisabled();
});

test('the brightness slider is tall enough for a finger, and a touch beside the track still moves it', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'tkit', name: 'Touch Kitchen' }, { id: 'tmain', name: 'Touch Main' }));
  await drainCommands(request, 'tkit');
  await postHeartbeat(request, { display: 'tkit', brightness: 40 });
  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Touch Kitchen', exact: true }).click();

  const slider = page.getByRole('slider');
  await expect(slider).toHaveValue('40');
  const box = (await slider.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  // Near the top edge of the slider, well off the 8px track in its middle.
  await page.mouse.click(box.x + box.width / 2, box.y + 4);
  await expect(slider).toHaveValue('50');
});

test('a sleep that no display confirms reverts and says the display did not respond', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'rvkit', name: 'Revert Kitchen' }, { id: 'rvmain', name: 'Revert Main' }));
  await drainCommands(request, 'rvkit');
  // A fresh heartbeat makes the display look reachable, but nothing drains
  // its queue or reports back: exactly an unplugged Pi within its last minute.
  await postHeartbeat(request, { display: 'rvkit' });
  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Revert Kitchen', exact: true }).click();

  const sleepButton = page.getByRole('button', { name: 'Put the wall to sleep' });
  await expect(sleepButton).toBeEnabled();
  await sleepButton.click();
  await expect(page.getByText('Waiting for Revert Kitchen…')).toBeVisible();

  // After the confirm window the remote stops pretending: toast + Sleep is back.
  const toast = page.getByTestId('remote-toast');
  await expect(toast).toHaveText(/Revert Kitchen didn't respond/, { timeout: 15000 });
  await expect(toast).toHaveAttribute('data-tone', 'error');
  await expect(page.getByRole('button', { name: 'Put the wall to sleep' })).toBeEnabled();
  await expect(page.getByText('Waiting for Revert Kitchen…')).toHaveCount(0);
});

test('the hero names the targeted display, and All mode lists every display', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'heroa', name: 'Hero Alpha' }, { id: 'herob', name: 'Hero Beta' }));
  await postHeartbeat(request, { display: 'heroa', screenCount: 2, currentIndex: 1 });
  await postHeartbeat(request, { display: 'herob', screenCount: 1, currentIndex: 0, displayState: 'asleep' });
  await page.goto('/remote?tab=control');

  // All (the default): one row per display, each with its own screen and state.
  const all = page.getByTestId('display-hero-all');
  await expect(all).toBeVisible();
  await expect(all.getByText('Hero Alpha')).toBeVisible();
  await expect(all.getByText('Hero Beta')).toBeVisible();
  await expect(all.getByText('Screen 2 of 2')).toBeVisible();
  await expect(all.getByText('Asleep', { exact: true })).toBeVisible();
  await expect(all.getByText('Pick one wall to change its screen or profile.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next screen' })).toHaveCount(0);

  // One display: the hero is prefixed with its name and the nav returns.
  await page.getByRole('button', { name: 'Hero Alpha', exact: true }).click();
  await expect(page.getByTestId('display-hero-name')).toHaveText('Hero Alpha');
  await expect(page.getByTestId('display-hero-all')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next screen' })).toBeEnabled();
});

test('sending an alert lands the payload on the targeted display queue only', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'akit', name: 'Alert Kitchen' }, { id: 'amain', name: 'Alert Main' }));
  await drainCommands(request, 'akit');
  await drainCommands(request, 'amain');
  await page.goto('/remote?tab=control');

  await page.getByRole('button', { name: 'Alert Kitchen', exact: true }).click();

  // Two buttons read "Send alert": the QuickActions trigger (first in the DOM)
  // opens the sheet; the sheet's submit button (last) sends it.
  await page.getByRole('button', { name: 'Send alert', exact: true }).first().click();
  await page.getByRole('button', { name: 'Warning', exact: true }).click();
  await page.getByLabel('Title', { exact: true }).fill('Dinner');
  await page.getByLabel('Message', { exact: true }).fill('Time to eat');
  await page.getByRole('button', { name: '30 sec', exact: true }).click();
  await page.getByRole('button', { name: 'Send alert', exact: true }).last().click();

  let alert: { type: string; payload?: Record<string, unknown> } | undefined;
  await expect
    .poll(async () => {
      const found = (await drainCommands(request, 'akit')).find((c) => c.type === 'alert');
      if (found) alert = found;
      return alert?.type;
    }, { timeout: 5000 })
    .toBe('alert');
  expect(alert?.payload).toMatchObject({
    type: 'warning',
    title: 'Dinner',
    message: 'Time to eat',
    duration: 30000,
  });
  expect((await drainCommands(request, 'amain')).map((c) => c.type)).not.toContain('alert');

  // The sheet holds its green Sent! state, then closes with a named toast.
  // (The closed sheet is slid off-screen and aria-hidden, so the role query
  // stops resolving it; a plain label query would still see the input.)
  await expect(page.getByTestId('remote-toast')).toHaveText('Alert sent to Alert Kitchen');
  await expect(page.getByRole('heading', { name: 'Send alert' })).toBeHidden();
});

test('a persistent alert can be cleared from the phone', async ({ page, request }) => {
  await putConfig(request, twoDisplays({ id: 'clkit', name: 'Clear Kitchen' }, { id: 'clmain', name: 'Clear Main' }));
  await drainCommands(request, 'clkit');
  // The display reports one alert on screen, so the row says so.
  await postHeartbeat(request, { display: 'clkit', activeAlerts: 1 });
  await page.goto('/remote?tab=control');
  await page.getByRole('button', { name: 'Clear Kitchen', exact: true }).click();
  await page.getByRole('button', { name: 'Send alert', exact: true }).first().click();

  const clearButton = page.getByRole('button', { name: /Clear alerts on Clear Kitchen/ });
  await expect(clearButton).toContainText('(1 showing now)');
  await clearButton.click();

  await expect
    .poll(async () => (await drainCommands(request, 'clkit')).map((c) => c.type), { timeout: 5000 })
    .toContain('clear-alerts');
  await expect(page.getByTestId('remote-toast')).toHaveText('Alerts cleared on Clear Kitchen');
});

test('the update-available banner shows, dismisses, and stays dismissed after reload', async ({ page, request }) => {
  await putConfig(request, baseConfig({ settings: { updateNotification: { enabled: true } } }));

  // Version check hits git/GitHub in production, so stub it to advertise a
  // newer release. latest ("1.6.0") drives the banner text; tags[0].tag
  // ("v1.6.0") is what dismissal persists and compares against.
  await page.route('**/api/system/version**', (route) =>
    route.fulfill({
      json: {
        current: '1.5.0', currentCommit: 'aaa', latest: '1.6.0', latestCommit: 'bbb',
        updateAvailable: true, installedVia: 'git', channel: 'stable',
        tags: [{ tag: 'v1.6.0', version: '1.6.0', commit: 'bbb' }], upgradeRunning: false,
        lastFailedUpdate: null,
        autoUpdate: { enabled: false, lastRun: null, nextRun: null, today: '2026-09-22' },
      },
    }));

  // Stand in for the dismissal store so persistence is deterministic and
  // isolated from worker-shared state: GET reflects the last dismissed tag,
  // POST records it. On reload the banner reads the recorded value and stays
  // hidden.
  let dismissedVersion: string | null = null;
  await page.route('**/api/system/update-notification', async (route) => {
    if (route.request().method() === 'POST') {
      dismissedVersion = (route.request().postDataJSON()?.version as string) ?? null;
    }
    await route.fulfill({ json: { lastDismissedVersion: dismissedVersion } });
  });

  await page.goto('/remote?tab=control');
  await expect(page.getByText('Update available: v1.6.0')).toBeVisible();
  // Updating is an editor task; the banner says so and points there.
  await expect(page.getByText(/Install it from the editor on a computer/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the editor' })).toHaveAttribute('href', '/editor/settings?page=system');

  // Wait for the dismissal POST to land before reloading so the stubbed GET
  // returns the recorded version on the next mount.
  const dismissResponse = page.waitForResponse(
    (res) => res.url().includes('/api/system/update-notification') && res.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await dismissResponse;
  await expect(page.getByText('Update available: v1.6.0')).toBeHidden();

  await page.reload();
  await expect(page.getByText('Update available: v1.6.0')).toBeHidden();
});

test('the backup reminder banner shows, downloads a backup, and dismisses', async ({ page, request }) => {
  await putConfig(request, baseConfig({ settings: { backupReminder: { enabled: true, intervalDays: 7 } } }));

  // A real "last backed up 40 days ago" state can't be seeded through the API
  // (POST only stamps "now"), so stub the reminder read to look overdue.
  const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000).toISOString();
  await page.route('**/api/backup/reminder', (route) =>
    route.fulfill({ json: { lastBackupDate: fortyDaysAgo, lastDismissedDate: null } }));

  await page.goto('/remote?tab=control');
  await expect(page.getByText(/backed up in 40 days/)).toBeVisible();

  // "Back up now" GETs /api/backup (unstubbed, served from the sandbox) and triggers
  // a client-side file download; the download event is the success signal.
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up now', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^home-screens-backup-.*\.json$/);

  // Backing up dismisses the banner.
  await expect(page.getByText(/backed up in 40 days/)).toBeHidden();
});

test('the banner says when the automatic backup stopped working, with no button to a place the phone cannot go', async ({ page, request }) => {
  // Automatic backups speak up even with the reminder switched off.
  await putConfig(request, baseConfig({ settings: { autoBackup: { enabled: true }, backupReminder: { enabled: false, intervalDays: 7 } } }));
  await page.route('**/api/backup/reminder', (route) => route.fulfill({
    json: {
      lastBackupDate: new Date().toISOString(),
      lastDismissedDate: null,
      auto: { enabled: true, failed: 'backup', failedAt: new Date().toISOString(), offsiteAt: null },
    },
  }));
  await page.goto('/remote?tab=control');
  await expect(page.getByTestId('backup-reminder-banner'))
    .toHaveText('The automatic backup did not work. Open Settings on a computer to see why.');
  await expect(page.getByRole('button', { name: 'Back up now', exact: true })).toHaveCount(0);
  await page.getByTestId('backup-reminder-banner').locator('xpath=../..').getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByTestId('backup-reminder-banner')).toHaveCount(0);
});

test('aborting the status poll surfaces the disconnected banner', async ({ page, request }) => {
  await putConfig(request, baseConfig());
  // Fail every status poll; the remote flips to disconnected after 3 failures
  // (~10s at the 5s poll cadence).
  await page.route('**/api/display/status**', (route) => route.abort());
  await page.goto('/remote?tab=control');

  // The banner blames the hub connection, never a display (that is the hero's
  // job). Next's route announcer is a second role="alert", so match the text.
  const banner = page.getByTestId('connection-banner');
  await expect(banner).toBeVisible({ timeout: 20000 });
  await expect(banner).toHaveText(/Can't reach Home Screens\. Check that this phone is on the home Wi-Fi/);
});

test('the disconnected banner clears once the status poll recovers', async ({ page, request }) => {
  await putConfig(request, baseConfig());

  // Block the poll until the banner has appeared, then let real requests through.
  // A recovered poll (200 or 404) resets the failure count and flips isConnected
  // back to true, hiding the banner.
  let blocked = true;
  await page.route('**/api/display/status**', (route) => (blocked ? route.abort() : route.continue()));
  await page.goto('/remote?tab=control');
  await expect(page.getByTestId('connection-banner')).toBeVisible({ timeout: 20000 });

  blocked = false;
  await expect(page.getByTestId('connection-banner')).toBeHidden({ timeout: 15000 });
});

test.describe('the page fills the whole screen inside the app, with no script from the app', () => {
  const PHONE = { width: 390, height: 844 };
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  const viewportOf = (page: import('@playwright/test').Page) => page.locator('meta[name="viewport"]').getAttribute('content');

  /** Each phone page, with what the hub said about its viewport. `HS_SHOTS` names a folder to leave pictures of the top and the bottom in. */
  async function eachPage(page: import('@playwright/test').Page, who: string, check: (content: string | null, path: string) => void): Promise<void> {
    for (const path of ['/remote', '/chores']) {
      await page.goto(path);
      check(await viewportOf(page), path);
      // Nothing wider than the phone.
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(PHONE.width);
      const dir = process.env.HS_SHOTS;
      if (!dir) continue;
      const name = `${dir}/${path.slice(1)}-${who}`;
      await page.waitForLoadState('networkidle');
      await page.screenshot({ path: `${name}.png` });
      await page.evaluate(() => {
        const scrollers = [document.scrollingElement, ...document.querySelectorAll('*')].filter((el): el is Element => !!el && el.scrollHeight > el.clientHeight + 1);
        for (const el of scrollers) el.scrollTop = el.scrollHeight;
      });
      await page.screenshot({ path: `${name}-bottom.png` });
    }
  }

  test('a desktop browser gets the plain viewport', async ({ page }) => {
    for (const path of ['/remote', '/chores']) {
      await page.goto(path);
      const content = await viewportOf(page);
      expect(content, path).toContain('width=device-width');
      expect(content, path).not.toContain('viewport-fit');
    }
  });

  test.describe('in a phone browser', () => {
    test.use({ userAgent: `${IPHONE} Version/18.0 Mobile/15E148 Safari/604.1`, viewport: PHONE });

    test('the viewport is the plain one too', async ({ page }) => {
      await eachPage(page, 'browser', (content, path) => {
        expect(content, path).toContain('width=device-width');
        expect(content, path).not.toContain('viewport-fit');
      });
    });
  });

  test.describe('in the app', () => {
    test.use({ userAgent: `${IPHONE} HomeScreensApp/1.0 (ios)`, viewport: PHONE });

    test('the hub says viewport-fit=cover itself', async ({ page }) => {
      await eachPage(page, 'app', (content, path) => expect(content, path).toContain('viewport-fit=cover'));
    });
  });
});
