import path from 'path';
import { test as base, expect } from '../fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';
import { REMOTE_ACCESS_PAGE as PAGE_URL, doorIsOpen, helpersRunning, launchOnHub, linkedAndOn, readStatus, type OnHub } from '../helpers/remote-access-on';

/**
 * Settings > Remote access while the service says it does not know this
 * Home Screens. The address closes at once and would open again by itself
 * when the service knows the hub again, so the page offers the one way to
 * say no to that short of removing the link: keeping the address closed.
 *
 * `HS_SHOTS` names a folder to leave pictures of the page in.
 */

const test = base.extend<object, { service: FakeRemoteService; hub: OnHub }>({
  service: [async ({}, use) => {
    const service = await startFakeRemoteService();
    await use(service);
    await service.close();
  }, { scope: 'worker' }],
  hub: [async ({ service }, use) => {
    const hub = await launchOnHub(service, 3);
    await use(hub);
    await hub.server.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ hub }, use) => {
    await use(hub.server.baseURL);
  },
});

test.use({ isolateFamily: false, viewport: { width: 1280, height: 1100 } });
test.describe.configure({ mode: 'serial', timeout: 180_000 });

const pageState = (page: import('@playwright/test').Page) => page.getByTestId('remote-access-page');

async function shot(page: import('@playwright/test').Page, name: string): Promise<void> {
  const dir = process.env.HS_SHOTS;
  if (dir) await page.screenshot({ path: path.join(dir, name), fullPage: true });
}

async function setLocale(request: import('@playwright/test').APIRequestContext, locale: string): Promise<void> {
  const config = await (await request.get('/api/config')).json();
  expect((await request.put('/api/config', { data: { ...config, settings: { ...config.settings, locale } } })).ok()).toBe(true);
}

test('an address that would open again by itself can be kept closed, and then stays closed', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  await expect(page.getByTestId('remote-access-keep-closed')).toHaveCount(0);
  await shot(page, 'panel-linked-en.png');

  // The service loses track of this hub.
  const known = [...service.hubKeys];
  service.hubKeys.clear();
  await expect(pageState(page)).toHaveAttribute('data-state', 'waiting', { timeout: 60_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('doesn\'t know this Home Screens right now');
  await expect(page.getByTestId('remote-access-lead')).toContainText('everything comes back without you doing anything');
  await expect.poll(() => doorIsOpen(hub)).toBe(false);
  const keepClosed = page.getByTestId('remote-access-keep-closed');
  await expect(keepClosed).toHaveText('Keep my address closed');
  await expect(keepClosed).toBeEnabled();
  await shot(page, 'panel-keep-closed-en.png');

  await setLocale(page.request, 'de-DE');
  await page.reload();
  await expect(page.getByTestId('remote-access-keep-closed')).toHaveText('Adresse geschlossen lassen');
  await shot(page, 'panel-keep-closed-de.png');
  await setLocale(page.request, 'en-US');
  await page.reload();

  await page.getByTestId('remote-access-keep-closed').click();
  await expect(page.getByTestId('remote-access-keep-closed')).toHaveCount(0);
  await expect(page.getByTestId('remote-access-lead')).toContainText('Your address is closed and stays closed.');
  await shot(page, 'panel-kept-closed-en.png');

  // The service knows the hub again: the page comes back, and the address does not.
  for (const key of known) service.hubKeys.add(key);
  await expect(pageState(page)).toHaveAttribute('data-state', 'off', { timeout: 60_000 });
  expect((await readStatus(page.request)).linked?.access.state).toBe('off');
  expect(await doorIsOpen(hub)).toBe(false);
  expect(helpersRunning(hub)).toEqual([]);
});
