import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { test as base, expect } from '../fixtures';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';
import { launchOnHub, linkedAndReady, REMOTE_ACCESS_PAGE, REMOTE_ACCESS_PASSWORD, signIn, type OnHub } from '../helpers/remote-access-on';

/**
 * Backup storage from end to end, in a browser, on a hub linked to a
 * stand-in service that really keeps what it is sent: turning it on with
 * the recovery code, a backup going out locked, bringing it back and
 * restoring it, and a locked file opened on a hub that has forgotten its
 * password. Nothing here is stood in for at the browser.
 */

const DATA_PAGE = '/editor/settings?section=defaults&page=data';
const BACKUP_PASSWORD = 'four small green boats';

const test = base.extend<object, { service: FakeRemoteService; hub: OnHub }>({
  service: [async ({}, use) => {
    const service = await startFakeRemoteService();
    await use(service);
    await service.close();
  }, { scope: 'worker' }],
  hub: [async ({ service }, use) => {
    const hub = await launchOnHub(service);
    await use(hub);
    await hub.server.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ hub }, use) => {
    await use(hub.server.baseURL);
  },
});

test.use({ isolateFamily: false });
test.describe.configure({ mode: 'serial' });

const configNamed = (name: string) => baseConfig({
  screens: [makeScreen('s1', name, [textModule('hello')])],
  settings: { autoBackup: { enabled: true, includeKeys: true }, backupReminder: { enabled: false, intervalDays: 7 } },
});

let recoveryCode = '';

/**
 * The restore ran without asking for another password, and the keys came
 * with it: the sign-in password is one of them, so it ends at signing in.
 */
async function keysCameBack(page: Page) {
  const done = page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ hasText: 'This backup included your editor password' });
  await expect(done).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Restore without my keys' })).toHaveCount(0);
  await done.getByRole('button').last().click();
  await expect(page).toHaveURL(/\/login/);
}

test('turning it on asks for a backup password, shows the code, and the next backup goes out locked', async ({ page, hub, service }) => {
  const request = page.request;
  await linkedAndReady(request, hub, service);
  expect((await request.put('/api/config', { data: configNamed('Kitchen wall') })).ok()).toBe(true);

  // The Plus page says it is off and sends the grown-up through the same window.
  await page.goto(REMOTE_ACCESS_PAGE);
  await expect(page.getByTestId('plus-plan')).toContainText('Your subscription is active');
  const storage = page.getByTestId('plus-storage');
  await expect(storage).toContainText('Off');
  await storage.getByTestId('plus-storage-turn-on').click();

  const step1 = page.getByRole('dialog', { name: 'Keep backups in Home Screens Plus' });
  await step1.getByLabel('Password', { exact: true }).fill(BACKUP_PASSWORD);
  await step1.getByLabel('Confirm password').fill(BACKUP_PASSWORD);
  await step1.getByRole('button', { name: 'Next', exact: true }).click();

  const step2 = page.getByRole('dialog', { name: 'Save your recovery code' });
  recoveryCode = (await step2.getByTestId('plus-recovery-code').innerText()).trim();
  expect(recoveryCode).toMatch(/^([0-9A-Z]{5}-){4}[0-9A-Z]{5}$/);
  await step2.getByTestId('plus-code-saved').check();
  await step2.getByRole('button', { name: 'Turn on' }).click();
  await expect(step2).toHaveCount(0);
  await expect(storage).toContainText('On');
  await expect(storage).toContainText('Not yet. It is sent with the next backup.');

  // Turning on never hands the code out a second time.
  const again = await request.put('/api/remote-access/backups', { data: { prepare: true } });
  expect(await again.json()).toEqual({ on: false });

  // It can be seen again, by somebody who types the sign-in password once more.
  await storage.getByTestId('plus-see-code').click();
  const see = page.getByRole('dialog', { name: 'Your recovery code' });
  await see.getByLabel('Home Screens password').fill('not the password');
  await see.getByRole('button', { name: 'Show the code' }).click();
  await expect(see.getByRole('alert')).toContainText("That password isn't right");
  await expect(see.getByTestId('plus-recovery-code')).toHaveCount(0);
  await see.getByLabel('Home Screens password').fill(REMOTE_ACCESS_PASSWORD);
  await see.getByRole('button', { name: 'Show the code' }).click();
  await expect(see.getByTestId('plus-recovery-code')).toHaveText(recoveryCode);
  await see.getByRole('button', { name: 'Done' }).click();
  await expect(see).toHaveCount(0);

  await storage.getByTestId('plus-storage-open').click();
  await expect(page).toHaveURL(/page=data/);
  const tile = page.getByTestId('backup-place-plus');
  await expect(tile).toContainText('Locked · goes with the next backup');
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(tile).toContainText('Locked · sent', { timeout: 30_000 });
  await expect(page.getByTestId('backup-headline')).toContainText('Everything is backed up');

  // What the service holds is locked: no zip, nothing readable.
  const [kept] = service.backups.kept();
  expect(Buffer.from(kept.file.slice(0, 8)).toString()).toBe('HSBKSEAL');
  expect(Buffer.from(kept.file).includes(Buffer.from('Kitchen wall'))).toBe(false);
  // The room is asked for again once the backup has gone, so it never reads as empty.
  await expect(tile.getByTestId('plus-room')).toContainText(/[1-9][\d.]* kB of 64 MB/);
});

test('a backup comes back from Plus and is restored, with no question on the hub that made it', async ({ page }) => {
  const request = page.request;
  await signIn(request);
  expect((await request.put('/api/config', { data: configNamed('Changed since') })).ok()).toBe(true);
  await page.goto(DATA_PAGE);

  await page.getByRole('button', { name: 'Get a backup from Home Screens Plus' }).click();
  const list = page.getByRole('dialog', { name: 'Backups in Home Screens Plus' });
  await expect(list.getByTestId('plus-backups').getByRole('radio')).toHaveCount(1);
  await list.getByRole('button', { name: 'Next', exact: true }).click();

  // Nothing is replaced until the grown-up has said yes.
  const sure = page.getByRole('dialog', { name: 'Restore this backup?' });
  await expect(sure).toContainText('This replaces all of your settings');
  expect((await (await request.get('/api/config')).json()).screens[0].name).toBe('Changed since');
  await sure.getByRole('button', { name: 'Restore' }).click();

  await keysCameBack(page);
  await signIn(request);
  const config = await (await request.get('/api/config')).json();
  expect(config.screens[0].name).toBe('Kitchen wall');
});

test('a locked file on a hub that has forgotten everything opens with the recovery code', async ({ page, hub, service }, testInfo) => {
  const request = page.request;
  await signIn(request);
  const [kept] = service.backups.kept();
  const file = testInfo.outputPath('kitchen.hsbackup');
  writeFileSync(file, kept.file);
  // As a new hub: no backup password, no code.
  writeFileSync(path.join(hub.server.sandboxDir, 'data', 'auto-backup-secrets.json'), '{}');
  expect((await request.put('/api/config', { data: configNamed('Brand new') })).ok()).toBe(true);

  await page.goto(DATA_PAGE);
  await page.getByTestId('backup-restore-input').setInputFiles(file);

  const locked = page.getByRole('dialog', { name: 'This backup is locked' });
  await expect(locked).toBeVisible();
  await expect(locked.getByRole('alert')).toHaveCount(0);
  await locked.getByLabel('Backup password').fill('not the password');
  await locked.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(locked.getByRole('alert')).toContainText('That password does not open this backup');

  await locked.getByRole('button', { name: 'Use the recovery code instead' }).click();
  await locked.getByLabel('Recovery code').fill(recoveryCode.toLowerCase().replace(/-/g, ' '));
  await locked.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByRole('dialog', { name: 'Restore this backup?' }).getByRole('button', { name: 'Restore', exact: true }).click();

  await keysCameBack(page);
  await signIn(request);
  expect((await (await request.get('/api/config')).json()).screens[0].name).toBe('Kitchen wall');
  const secrets = JSON.parse(readFileSync(path.join(hub.server.sandboxDir, 'data', 'auto-backup-secrets.json'), 'utf8'));
  expect(secrets.backupPassword).toBe(BACKUP_PASSWORD);
});

test('a full account says so on the tile, and turning off stops the sending', async ({ page, hub, service }) => {
  const request = page.request;
  await signIn(request);
  writeFileSync(path.join(hub.server.sandboxDir, 'data', 'auto-backup-secrets.json'), JSON.stringify({ backupPassword: BACKUP_PASSWORD, recoveryCode, sendAway: true, recoveryCodeKept: true }));
  // Another hub of the account has filled the room; this hub may not delete what is not its own.
  service.backups.keepFromAnotherHub(new Uint8Array(service.backups.limit - service.backups.kept()[0].size), Date.now() - 86_400_000);
  await page.goto(DATA_PAGE);
  const tile = page.getByTestId('backup-place-plus');
  await page.getByRole('button', { name: 'Back up now' }).click();
  await expect(tile).toContainText('There is no room left for a new backup', { timeout: 30_000 });

  await tile.getByRole('button', { name: 'Turn off' }).click();
  const sure = page.getByRole('dialog', { name: 'Stop sending backups?' });
  await expect(sure).toContainText('already kept stay');
  await sure.getByRole('button', { name: 'Turn off' }).click();
  await expect(tile).toContainText('Not turned on');
  const sends = service.backups.calls.filter((call) => call === 'POST /v1/hub/backups').length;
  expect((await request.post('/api/backup/auto')).ok()).toBe(true);
  expect(service.backups.calls.filter((call) => call === 'POST /v1/hub/backups').length).toBe(sends);
});
