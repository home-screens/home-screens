import path from 'path';
import type { Page } from '@playwright/test';
import { test as base, expect } from '../fixtures';
import { launchServer, type HsServer } from '../helpers/server';
import { baseConfig } from '../helpers/config-fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';

/**
 * Settings > Home Screens Plus on a computer that has only one of the two
 * helpers. The hub is told so by a relay helper path that is no path, which is
 * read the same way on every computer the tests run on.
 */

const PASSWORD = 'the kettle is blue';

const test = base.extend<object, { service: FakeRemoteService; bareServer: HsServer }>({
  service: [async ({}, use) => {
    const service = await startFakeRemoteService();
    await use(service);
    await service.close();
  }, { scope: 'worker' }],
  bareServer: [async ({ service }, use) => {
    const server = await launchServer(
      { 'config.json': baseConfig() },
      { HS_REMOTE_ACCESS: '1', HS_REMOTE_SERVICE_URL: service.url, HS_REMOTE_HELPER_PATH: path.join(__dirname, '..', 'helpers', 'stand-in-remote-helper.mjs'), HS_RELAY_HELPER_PATH: 'none' },
    );
    await use(server);
    await server.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ bareServer }, use) => {
    await use(bareServer.baseURL);
  },
});

test.use({ isolateFamily: false });

async function signIn(page: Page): Promise<void> {
  const first = await page.request.post('/api/auth/password', { data: { newPassword: PASSWORD } });
  if (!first.ok()) expect((await page.request.post('/api/auth/login', { data: { password: PASSWORD } })).ok()).toBe(true);
}

test('the page says remote access cannot run here, and the hub still links for backup storage', async ({ page, service }) => {
  // A password too short for the outside is in the way of nothing: nothing comes in from outside here.
  const first = await page.request.post('/api/auth/password', { data: { newPassword: 'short1234' } });
  if (!first.ok()) await signIn(page);
  await page.goto('/editor/settings?section=defaults&page=remoteAccess');
  const lead = page.getByTestId('remote-access-lead');
  await expect(lead).toContainText('Remote access can\'t run on this computer');
  await expect(lead).toContainText('Backup storage still works here');
  await expect(lead).toContainText('HS_REMOTE_HELPER_PATH set to where cloudflared is and HS_RELAY_HELPER_PATH set to where frpc is');
  // What works from outside is not this computer's to offer.
  await expect(page.getByText('Works from anywhere')).toHaveCount(0);
  expect((await page.request.post('/api/remote-access/on')).status()).toBe(409);
  expect(service.calls).toEqual([]);

  await page.getByTestId('remote-access-have-account').click();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'code');
  service.approve();

  // Linked: no address to choose, no password to mend, nothing wanting a look.
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'cannotRun', { timeout: 30_000 });
  await expect(page.getByTestId('plus-plan')).toContainText('Your subscription is active');
  await expect(page.getByTestId('plus-storage')).toContainText('Backup storage');
  await expect(page.getByText('Choose your family\'s address')).toHaveCount(0);
  await expect(page.locator('[data-testid^="remote-access-notice-"]')).toHaveCount(0);
  await expect(page.getByText('It unlinks this Home Screens from your account.')).toBeVisible();
  await expect(page.getByText('turns off your address')).toHaveCount(0);

  // All well: the sidebar's row carries the quiet dot, not a count.
  await expect(page.getByRole('button', { name: 'Home Screens Plus' }).first()).toHaveAttribute('title', 'Your subscription is active');

  // With no schedule yet there is no Plus tile to show, so the button leads to the switch that makes one.
  await page.getByTestId('plus-storage-open').click();
  await expect(page).toHaveURL(/highlight=data\.autoBackupEnabled/);
  await expect(page.getByRole('switch', { name: /Back up/ }).first()).toBeVisible();
});
