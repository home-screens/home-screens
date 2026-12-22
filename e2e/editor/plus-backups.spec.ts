import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';

/**
 * Settings > Backups & data for a home with Home Screens Plus: the third
 * place a backup is kept, turning it on with the recovery code, and the
 * question a locked backup asks. The hub's side is stood in for at the
 * browser: this hub does not offer Plus, and the routes themselves are
 * covered by their own tests against a stand-in service.
 */

const DATA_PAGE = '/editor/settings?section=defaults&page=data';
const CODE = '7K2QM-9XT4B-0HVWR-3NCPD-6YJ8A';
const BACKUP_ID = '00000000-0000-4000-8000-000000000000';

interface Plus { on: boolean; asked: Record<string, unknown>[] }

async function standInPlus(page: Page): Promise<Plus> {
  const plus: Plus = { on: false, asked: [] };
  await page.route('**/api/config', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, headers: { ...res.headers(), 'x-hub-remote-access': '1' } });
  });
  await page.route('**/api/backup/auto', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), editorPasswordSet: true, hasBackupPassword: true } });
  });
  await page.route('**/api/remote-access/backups', async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        json: {
          offered: true, linked: true, subscribed: true, hasBackupPassword: true, hasRecoveryCode: plus.on, on: plus.on, problem: null,
          kept: {
            used: 3 * 1024 ** 3, limit: 10 * 1024 ** 3, keptUntil: null,
            backups: plus.on ? [{ id: BACKUP_ID, hubId: 'h', label: 'Kitchen', size: 1024 ** 3, pictures: true, hubVersion: '1.0.0', madeAt: Date.now() - 3_600_000, mine: true }] : [],
          },
        },
      });
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    plus.asked.push(body);
    if (body.prepare) return route.fulfill({ json: { on: false, recoveryCode: CODE } });
    plus.on = body.on === true;
    return route.fulfill({ json: { on: plus.on } });
  });
  await page.route('**/api/remote-access/backups/fetch', (route) => {
    plus.asked.push(route.request().postDataJSON() as Record<string, unknown>);
    return route.fulfill({ status: 400, json: { error: 'That password or recovery code does not open this backup.', code: 'backup.wrongSecret' } });
  });
  return plus;
}

test.beforeEach(async ({ request }) => {
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'Home', [textModule('hello')])],
    settings: { autoBackup: { enabled: true }, backupReminder: { enabled: false, intervalDays: 7 } },
  }));
});

test('a home without Plus sees nothing of it', async ({ page }) => {
  await page.goto(DATA_PAGE);
  await expect(page.getByTestId('backup-place-hub')).toBeVisible();
  await expect(page.getByTestId('backup-place-plus')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Get a backup from Home Screens Plus' })).toHaveCount(0);
});

test('turning it on shows the recovery code and waits for it to be saved', async ({ page }) => {
  const plus = await standInPlus(page);
  await page.goto(DATA_PAGE);

  const tile = page.getByTestId('backup-place-plus');
  await expect(tile).toContainText('Not turned on');
  await tile.getByRole('button', { name: 'Turn on' }).click();

  const window = page.getByRole('dialog', { name: 'Keep backups in Home Screens Plus' });
  await expect(window).toContainText('Step 1 of 2');
  await window.getByRole('button', { name: 'Next', exact: true }).click();

  const codeWindow = page.getByRole('dialog', { name: 'Save your recovery code' });
  await expect(codeWindow.getByTestId('plus-recovery-code')).toHaveText(CODE);
  // Nothing is switched on until the family says the code is saved.
  const turnOn = codeWindow.getByRole('button', { name: 'Turn on' });
  await expect(turnOn).toBeDisabled();
  expect(plus.asked).toEqual([{ prepare: true }]);

  await codeWindow.getByTestId('plus-code-saved').check();
  await turnOn.click();
  await expect(codeWindow).toHaveCount(0);
  expect(plus.asked).toEqual([{ prepare: true }, { on: true }]);
  await expect(tile.getByTestId('plus-room')).toContainText('3.0 GB of 10 GB');
  await expect(tile.getByRole('button', { name: 'Turn off' })).toBeVisible();
});

test('a backup that the saved password does not open asks for the password or the code', async ({ page }) => {
  const plus = await standInPlus(page);
  plus.on = true;
  await page.goto(DATA_PAGE);

  await page.getByRole('button', { name: 'Get a backup from Home Screens Plus' }).click();
  const list = page.getByRole('dialog', { name: 'Backups in Home Screens Plus' });
  await expect(list.getByTestId('plus-backups')).toContainText('1.0 GB · with pictures · from Kitchen');
  await list.getByRole('button', { name: 'Next', exact: true }).click();

  // What the hub has saved is tried first, without a question.
  const locked = page.getByRole('dialog', { name: 'This backup is locked' });
  await expect(locked).toBeVisible();
  expect(plus.asked).toEqual([{ id: BACKUP_ID, useSaved: true }]);
  await expect(locked.getByRole('alert')).toHaveCount(0);

  await locked.getByLabel('Backup password').fill('not the one');
  await locked.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(locked.getByRole('alert')).toContainText('That password does not open this backup');

  await locked.getByRole('button', { name: 'Use the recovery code instead' }).click();
  await locked.getByLabel('Recovery code').fill(CODE.toLowerCase());
  await locked.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(locked.getByRole('alert')).toContainText('That code does not open this backup');
  expect(plus.asked.slice(1)).toEqual([{ id: BACKUP_ID, password: 'not the one' }, { id: BACKUP_ID, recoveryCode: CODE.toLowerCase() }]);
});
