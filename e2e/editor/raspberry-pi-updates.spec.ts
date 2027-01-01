import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig } from '../helpers/config-fixtures';
import { stubUpdateChecks } from '../helpers/update-checks';
import type { SystemUpdateAnswer, SystemUpdateRun } from '@/lib/system-update-rules';

/**
 * Settings > System & updates > Raspberry Pi updates, and the message on the
 * wall. The hub's answers are stubbed: the machine running this is no
 * Raspberry Pi, and the real thing installs and restarts.
 */

const NOW = new Date().toISOString();
const RUN: SystemUpdateRun = {
  stage: 'download', startedAt: NOW, stageAt: NOW, updatedAt: NOW, finishedAt: '', bootId: 'one', result: '', reason: '',
  count: 112, total: 123, done: 0, percent: 40, bytes: 280_000_000, needKb: 0, freeKb: 0, touched: false, again: false,
};
const CHECK = {
  checkedAt: NOW, count: 2, bytes: 280_000_000, failedAt: null,
  packages: [{ name: 'openssl', from: '3.5.9-1', to: '3.5.10-1' }, { name: 'linux-image-6.18.65', from: '', to: '6.18.65-1' }],
};

async function stubPi(page: Page, first: Partial<SystemUpdateAnswer>) {
  const hub = {
    answer: { supported: true, copying: false, run: null, check: null, lowPower: false, lastBackupElsewhere: null, ...first } as SystemUpdateAnswer,
    away: false,
    posts: [] as unknown[],
    onStart: () => {},
  };
  await page.route('**/api/system/**', (route) => route.fulfill({ status: 404, json: {} }));
  await stubUpdateChecks(page);
  await page.route('**/api/system/system-update**', (route) => {
    if (hub.away) return route.abort();
    if (route.request().method() === 'GET') return route.fulfill({ json: { ...hub.answer, log: 'Setting up openssl' } });
    const body = route.request().postDataJSON();
    hub.posts.push(body);
    if (body?.action === 'start') hub.onStart();
    return route.fulfill({ json: { ok: true } });
  });
  return hub;
}
const open = (page: Page) => page.goto('/editor/settings?section=defaults&page=system');

test.beforeEach(async ({ request }) => { await putConfig(request, baseConfig()); });

test('goes from waiting to done, through a reload and the restart', async ({ page }) => {
  const hub = await stubPi(page, { check: CHECK });
  await open(page);
  await expect(page.getByText('2 updates are ready')).toBeVisible();
  await page.getByRole('button', { name: "What's included" }).click();
  await expect(page.getByTestId('pi-update-list')).toContainText('openssl');

  await page.getByRole('button', { name: 'Update Raspberry Pi' }).click();
  await expect(page.getByText("Don't unplug it until the wall is back.")).toBeVisible();
  hub.onStart = () => { hub.answer = { ...hub.answer, run: RUN }; };
  await page.getByRole('button', { name: 'Update now' }).click();
  await expect(page.getByText('Downloading the updates')).toBeVisible();
  expect(hub.posts).toEqual([{ action: 'start' }]);

  await page.reload();
  await expect(page.getByText('Downloading the updates')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();

  hub.answer = { ...hub.answer, run: { ...RUN, stage: 'install', done: 64, percent: 50, touched: true } };
  await expect(page.getByText('Installing 64 of 123')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  hub.answer = { ...hub.answer, run: { ...RUN, stage: 'restart', touched: true } };
  await expect(page.getByText('Restarting the Raspberry Pi')).toBeVisible();
  hub.away = true;
  await page.waitForTimeout(2_500);
  await expect(page.getByText('Restarting the Raspberry Pi')).toBeVisible();

  hub.answer = { ...hub.answer, check: { ...CHECK, checkedAt: null, count: 0, packages: [] }, run: { ...RUN, stage: 'finished', result: 'ok', finishedAt: NOW, touched: true } };
  hub.away = false;
  await expect(page.getByText('Your Raspberry Pi is updated')).toBeVisible();
  await expect(page.getByTestId('pi-update-progress')).toHaveCount(0);
});

test('says what happened when it did not work', async ({ page }) => {
  await stubPi(page, { run: { ...RUN, stage: 'finished', result: 'went-back', finishedAt: NOW, touched: true } });
  await open(page);
  await expect(page.getByText("Part of the update didn't work here")).toBeVisible();
});

test('the wall asks people not to unplug it, and keeps asking while the hub is away', async ({ page }) => {
  let mode: 'updating' | 'away' | 'done' = 'updating';
  await page.route('**/api/display/commands**', async (route) => {
    if (mode === 'away') return route.abort();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...await res.json(), ...(mode === 'updating' ? { raspberryPiUpdating: true } : {}) } });
  });
  await page.goto('/display');
  const overlay = page.getByTestId('system-update-overlay');
  await expect(overlay).toContainText("Please don't unplug the display.");
  mode = 'away';
  await page.waitForTimeout(4_000);
  await expect(overlay).toBeVisible();
  mode = 'done';
  await expect(overlay).toHaveCount(0);
});
