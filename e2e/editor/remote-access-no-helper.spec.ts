import type { Page } from '@playwright/test';
import { test as base, expect } from '../fixtures';
import { launchServer, type HsServer } from '../helpers/server';
import { baseConfig } from '../helpers/config-fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';

/**
 * Settings > Remote access on a computer the helper does not exist for. The
 * hub is told so by a helper path that is no path, which is read the same
 * way on every computer the tests run on.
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
      { HS_REMOTE_ACCESS: '1', HS_REMOTE_SERVICE_URL: service.url, HS_REMOTE_HELPER_PATH: 'none' },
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

test('the page says this computer cannot run it, and offers nothing to start', async ({ page, service }) => {
  await signIn(page);
  await page.goto('/editor/settings?section=defaults&page=remoteAccess');
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access can\'t run on this computer');
  await expect(page.getByTestId('remote-access-lead')).toContainText('so there is nothing to set up here');
  await expect(page.getByTestId('remote-access-get')).toBeDisabled();
  await expect(page.getByTestId('remote-access-have-account')).toBeDisabled();
  expect((await page.request.post('/api/remote-access/on')).status()).toBe(409);
  expect(service.calls).toEqual([]);
});
