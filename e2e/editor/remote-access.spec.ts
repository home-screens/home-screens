import { readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import type { Page } from '@playwright/test';
import { test as base, expect } from '../fixtures';
import { launchServer, type HsServer } from '../helpers/server';
import { baseConfig } from '../helpers/config-fixtures';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';

/**
 * Settings > Remote access on a hub that offers it (HS_REMOTE_ACCESS=1),
 * against a local stand-in for the remote access service. The spec plays
 * the grown-up on the website through the stand-in; the hub asks the service
 * from the server, and the page only ever asks the hub.
 *
 * The hub that does not offer it is in remote-access-off.spec.ts.
 */

const PAGE_URL = '/editor/settings?section=defaults&page=remoteAccess';
const PASSWORD = 'the kettle is blue';

const STAND_IN = path.join(__dirname, '..', 'helpers', 'stand-in-remote-helper.mjs');

const test = base.extend<object, { service: FakeRemoteService; offeringServer: HsServer }>({
  service: [async ({}, use) => {
    const service = await startFakeRemoteService();
    await use(service);
    await service.close();
  }, { scope: 'worker' }],
  offeringServer: [async ({ service }, use) => {
    const server = await launchServer(
      { 'config.json': baseConfig() },
      // Both helpers named by hand, as an install that ships its own does: without them a Mac, which
      // has none of its own, would say it cannot run remote access and offer nothing.
      { HS_REMOTE_ACCESS: '1', HS_REMOTE_SERVICE_URL: service.url, HS_REMOTE_HELPER_PATH: STAND_IN, HS_RELAY_HELPER_PATH: STAND_IN },
    );
    await use(server);
    await server.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ offeringServer }, use) => {
    await use(offeringServer.baseURL);
  },
});

// One hub for the file, with a password set partway through and kept.
test.use({ isolateFamily: false });
test.describe.configure({ mode: 'serial' });

const linkFile = (server: HsServer) => path.join(server.sandboxDir, 'data', 'remote-access.json');

async function signIn(page: Page): Promise<void> {
  const res = await page.request.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(res.ok()).toBe(true);
}

/** Signed in, on the page, on a hub that is not linked and waiting on nothing. */
async function openFresh(page: Page, server: HsServer, service: FakeRemoteService): Promise<void> {
  await signIn(page);
  await page.request.delete('/api/remote-access/link');
  await page.request.delete('/api/remote-access');
  // What the last case ended with (a code that ran out) is not this case's.
  rmSync(linkFile(server), { force: true });
  service.reset();
  await page.goto(PAGE_URL);
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'intro');
}

/** Nothing the page was sent may hold the hub key or the long code. */
function watchForSecrets(page: Page): () => void {
  const leaks: string[] = [];
  page.on('response', (response) => {
    if (!response.url().includes('/api/')) return;
    void response.text().then((text) => {
      if (/hs[dk]_[A-Za-z0-9_-]{10,}/.test(text)) leaks.push(response.url());
    }, () => {});
  });
  return () => expect(leaks, 'answers that held the hub key or the long code').toEqual([]);
}

test('the sidebar has the row straight above Security, and with no password the page says to set one', async ({ page, service, offeringServer }) => {
  await page.goto('/editor/settings?section=defaults&page=security');
  const rows = page.locator('nav').getByRole('button').filter({ hasText: /^(Security|Home Screens Plus|Network)$/ });
  await expect(rows).toHaveText(['Home Screens Plus', 'Security', 'Network']);

  await page.locator('nav').getByRole('button', { name: 'Home Screens Plus' }).click();
  await expect(page).toHaveURL(/page=remoteAccess/);
  await expect(page.getByRole('heading', { name: 'Home Screens Plus', level: 1 })).toBeVisible();

  const lead = page.getByTestId('remote-access-lead');
  await expect(lead).toContainText("Remote access can't be set up yet");
  await expect(lead).toContainText('Home Screens has no password yet.');
  const notice = page.getByTestId('remote-access-notice-noPassword');
  await expect(notice).toContainText('Set a password first');
  await expect(notice).toContainText('12 characters or more');
  await expect(page.getByTestId('remote-access-get')).toBeDisabled();
  await expect(page.getByTestId('remote-access-have-account')).toBeDisabled();

  // The hub refuses too, and has asked the service nothing and kept nothing.
  const refused = await page.request.post('/api/remote-access/link');
  expect(refused.status()).toBe(409);
  expect((await refused.json()).code).toBe('remoteAccess.blocked');
  expect(service.calls).toEqual([]);
  expect(() => statSync(linkFile(offeringServer))).toThrow();

  // Its one button leads to where a password is set.
  await notice.getByRole('button', { name: 'Set a password' }).click();
  await expect(page).toHaveURL(/page=security/);
});

test('a password that is too short, or one lots of people use, each gets its own words', async ({ page }) => {
  expect((await page.request.post('/api/auth/password', { data: { newPassword: 'mypassword8' } })).ok()).toBe(true);
  await page.goto(PAGE_URL);
  await expect(page.getByTestId('remote-access-notice-shortPassword')).toContainText('Pick a longer password');
  await expect(page.getByTestId('remote-access-get')).toBeDisabled();

  expect((await page.request.post('/api/auth/password', { data: { currentPassword: 'mypassword8', newPassword: 'password1234' } })).ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId('remote-access-notice-commonPassword')).toContainText('Pick a password that is harder to guess');

  // A good one, kept for the rest of the file.
  expect((await page.request.post('/api/auth/password', { data: { currentPassword: 'password1234', newPassword: PASSWORD } })).ok()).toBe(true);
  await page.reload();
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access is off');
  await expect(page.getByTestId('remote-access-get')).toBeEnabled();
  await expect(page.getByTestId('remote-access-have-account')).toBeEnabled();
});

test('a password the hub never saw typed is checked right on the page, with no signing out', async ({ page, offeringServer }) => {
  await signIn(page);
  // The password as a hub from before the note was kept holds it: set, and nothing known about its length.
  const authFile = path.join(offeringServer.sandboxDir, 'data', 'auth.json');
  const state = JSON.parse(readFileSync(authFile, 'utf8'));
  delete state.fitForOutside;
  delete state.unfitForOutside;
  writeFileSync(authFile, JSON.stringify(state));

  await page.goto(PAGE_URL);
  const lead = page.getByTestId('remote-access-lead');
  await expect(lead).toContainText('One quick check before you set up remote access');
  await expect(lead).toContainText('12 characters or more');
  const notice = page.getByTestId('remote-access-notice-unknownPassword');
  await expect(notice).toContainText('Type your password to check it');
  await expect(page.getByTestId('remote-access-get')).toBeDisabled();
  const check = notice.getByRole('button', { name: 'Check password' });
  await expect(check).toBeDisabled();

  // A wrong one is said to be wrong, and nothing moves on.
  await notice.getByLabel('Your Home Screens password').fill('not the password');
  await check.click();
  await expect(notice.getByRole('alert')).toHaveText("That password isn't right.");
  await expect(page.getByTestId('remote-access-get')).toBeDisabled();

  // The right one: the box goes, the page says so, and the buttons work.
  await notice.getByLabel('Your Home Screens password').fill(PASSWORD);
  await notice.getByLabel('Your Home Screens password').press('Enter');
  await expect(page.getByTestId('remote-access-password-passed')).toHaveText('Your password is long enough for remote access.');
  await expect(notice).toHaveCount(0);
  await expect(lead).toContainText('Remote access is off');
  await expect(page.getByTestId('remote-access-get')).toBeEnabled();
});

test('the settings search finds the page', async ({ page }) => {
  await signIn(page);
  await page.goto('/editor/settings?section=defaults&page=screen');
  await page.getByPlaceholder('Search settings…').fill('away from home');
  await expect(page.locator('nav').getByText('Remote access', { exact: true })).toBeVisible();
});

test('linking: the code shows, the website says yes, and the page moves on by itself', async ({ page, service, offeringServer }) => {
  await openFresh(page, offeringServer, service);
  const noSecrets = watchForSecrets(page);

  await page.getByTestId('remote-access-have-account').click();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'code');
  const code = service.codes[0];
  // The name it will go by on the website is the one the page promises.
  expect(code.label).not.toBe('');
  await expect(page.getByText(`This Home Screens will appear on the website as “${code.label}”.`)).toBeVisible();
  await expect(page.getByTestId('remote-access-code')).toContainText(code.userCode);
  await expect(page.getByTestId('remote-access-lead')).toContainText('Linking to your account');
  await expect(page.getByText('Works once, for 30 more minutes.')).toBeVisible();
  await expect(page.getByText('Waiting for you to finish on the website…')).toBeVisible();

  // "Open the website" lands on the website's page with the code filled in.
  const [website] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByTestId('remote-access-open-website').click(),
  ]);
  await expect(website.getByTestId('code')).toHaveText(code.userCode);
  expect(new URL(website.url()).origin).toBe(service.url);
  await website.close();

  // The hub keeps the long code to itself, in a file nobody else can read.
  expect(statSync(linkFile(offeringServer)).mode & 0o777).toBe(0o600);
  expect(readFileSync(linkFile(offeringServer), 'utf8')).toContain(code.deviceCode);

  // The grown-up says yes on the website. Nobody touches this page.
  service.approve();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'chooseAddress', { timeout: 15_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('Linked to your account');
  await expect(page.getByRole('button', { name: 'Choose your address on the website' })).toBeVisible();
  const [hubKey] = [...service.hubKeys];
  const kept = readFileSync(linkFile(offeringServer), 'utf8');
  expect(kept).toContain(hubKey);
  expect(kept).not.toContain(code.deviceCode);
  expect(statSync(linkFile(offeringServer)).mode & 0o777).toBe(0o600);

  // This hub would now turn remote access on by itself, at an address that leads nowhere.
  // Turned off while it waits, it only follows along. remote-access-on.spec.ts has the turning on.
  expect((await page.request.delete('/api/remote-access/on')).status()).toBe(200);
  // The address is chosen on the website; the page follows what the service says.
  service.standing = { subscribed: true, address: 'https://smith.homescreens.example', next: 'setUp' };
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'ready', { timeout: 20_000 });
  await expect(page.getByTestId('remote-access-address')).toHaveText('smith.homescreens.example');

  // Linking again is refused while linked.
  expect((await page.request.post('/api/remote-access/link')).status()).toBe(409);
  noSecrets();
});

test('a subscription that ended shows as stopped, with the way to renew', async ({ page, service }) => {
  await signIn(page);
  service.standing = { subscribed: false, address: 'https://smith.homescreens.example', next: 'subscribe' };
  await page.goto(PAGE_URL);
  // The hub asks the service again within a few seconds, and the page the hub.
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'ended', { timeout: 40_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access has stopped');
  await expect(page.getByTestId('remote-access-lead')).toContainText('Your subscription has ended.');
  await expect(page.getByText('Nothing at home has changed')).toBeVisible();
  // The button lands on the website's own page for renewing, not its front page.
  await expect(page.getByTestId('remote-access-renew')).toBeVisible();
  const [renewing] = await Promise.all([page.context().waitForEvent('page'), page.getByTestId('remote-access-renew').click()]);
  await expect.poll(() => renewing.url()).toBe(`${service.url}/plan`);
  await renewing.close();
});

test('a service that cannot be reached is said plainly, and the link is kept', async ({ page, service, offeringServer }) => {
  await signIn(page);
  service.down = true;
  await page.goto(PAGE_URL);
  await expect(page.getByTestId('remote-access-notice-serviceUnreachable')).toContainText("Can't reach the remote access service", { timeout: 40_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('Home Screens keeps trying.');
  // The sidebar row says it needs a look.
  await expect(page.locator('nav').getByTitle('Home Screens Plus needs attention')).toBeVisible();
  expect(readFileSync(linkFile(offeringServer), 'utf8')).toContain('hsk_');
  service.down = false;
});

test('stop and remove asks first, then unlinks at the service and forgets the key', async ({ page, service, offeringServer }) => {
  await signIn(page);
  await page.goto(PAGE_URL);
  await expect(page.getByTestId('remote-access-remove')).toBeEnabled();
  expect(service.hubKeys.size).toBe(1);

  // Saying no changes nothing.
  await page.getByTestId('remote-access-remove').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Remove Home Screens Plus from this Home Screens?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(service.hubKeys.size).toBe(1);

  await page.getByTestId('remote-access-remove').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'intro');
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access is off');
  expect(service.hubKeys.size).toBe(0);
  expect(service.calls).toContain('POST /v1/hub/unlink');
  expect(readFileSync(linkFile(offeringServer), 'utf8')).not.toContain('hsk_');
});

test('"Get Home Screens Plus" asks for a code and opens the website with it', async ({ page, service, offeringServer }) => {
  await openFresh(page, offeringServer, service);
  const [website] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByTestId('remote-access-get').click(),
  ]);
  await expect(website.getByTestId('code')).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  await expect(page.getByTestId('remote-access-code')).toContainText(service.codes[0].userCode);
  await expect(website.getByTestId('code')).toHaveText(service.codes[0].userCode);
  // The website's tab cannot reach back into the editor.
  expect(await website.evaluate(() => window.opener === null)).toBe(true);
  await website.close();
});

test('cancel stops the waiting and leaves the page as it began', async ({ page, service, offeringServer }) => {
  await openFresh(page, offeringServer, service);
  await page.getByTestId('remote-access-have-account').click();
  await expect(page.getByTestId('remote-access-code')).toBeVisible();

  await page.getByTestId('remote-access-cancel').click();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'intro');
  await expect(page.locator('[data-testid^="remote-access-notice-"]')).toHaveCount(0);

  // The hub told the service, so the code stops working on the website too, and stopped asking about it.
  await expect.poll(() => service.calls.filter((call) => call.endsWith('/v1/link/cancel')).length).toBe(1);
  expect(service.codes.at(-1)?.state).toBe('expired');
  const asksAfterCancel = service.calls.length;
  await page.waitForTimeout(2_500);
  expect(service.calls.length).toBe(asksAfterCancel);
  expect(readFileSync(linkFile(offeringServer), 'utf8')).not.toContain('hsd_');
});

test('a no on the website shows as not linked, with a new code one press away', async ({ page, service, offeringServer }) => {
  await openFresh(page, offeringServer, service);
  await page.getByTestId('remote-access-have-account').click();
  await expect(page.getByTestId('remote-access-code')).toBeVisible();

  service.refuse();
  const notice = page.getByTestId('remote-access-notice-refused');
  await expect(notice).toContainText("Home Screens wasn't linked", { timeout: 15_000 });
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'intro');
  expect(service.hubKeys.size).toBe(0);
});

test('a code that ran out says so, and "Make a new code" shows a new one', async ({ page, service, offeringServer }) => {
  await openFresh(page, offeringServer, service);
  await page.getByTestId('remote-access-have-account').click();
  await expect(page.getByTestId('remote-access-code')).toBeVisible();
  const first = service.codes[0].userCode;

  service.expire();
  const notice = page.getByTestId('remote-access-notice-expired');
  await expect(notice).toContainText('That code expired', { timeout: 15_000 });

  await notice.getByRole('button', { name: 'Make a new code' }).click();
  await expect(page.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'code');
  expect(service.codes).toHaveLength(2);
  await expect(page.getByTestId('remote-access-code')).toContainText(service.codes[1].userCode);
  await expect(page.getByTestId('remote-access-code')).not.toContainText(first);
  await expect(notice).toHaveCount(0);
  await page.getByTestId('remote-access-cancel').click();
});

test('with "Only allow these networks" on, the page sends them to Security to turn it off', async ({ page, service, offeringServer }) => {
  await openFresh(page, offeringServer, service);
  // The test's own address is on the list, so the hub still answers it.
  const saved = await page.request.put('/api/auth/ip-allowlist', {
    data: { allowlist: ['127.0.0.0/8'], bypassAuth: false, restrictAccess: true },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  try {
    await page.reload();
    const notice = page.getByTestId('remote-access-notice-onlyAllowedNetworks');
    await expect(notice).toContainText('Turn off “Only allow these networks” first');
    await expect(notice).toContainText('Settings > Security');
    await expect(page.getByTestId('remote-access-get')).toBeDisabled();
    expect((await page.request.post('/api/remote-access/link')).status()).toBe(409);
    await notice.getByRole('button', { name: 'Open Security' }).click();
    await expect(page).toHaveURL(/page=security/);
  } finally {
    await page.request.put('/api/auth/ip-allowlist', { data: { allowlist: [], bypassAuth: false, restrictAccess: false } });
  }
});
