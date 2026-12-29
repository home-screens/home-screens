import { existsSync, readFileSync, statSync, writeFileSync } from 'fs';
import { createServer, type Server } from 'net';
import path from 'path';
import { test as base, expect } from '../fixtures';
import { doorCookieForBrowser } from '../helpers/api';
import { startFakeRemoteService, type FakeRemoteService } from '../helpers/fake-remote-service';
import {
  REMOTE_ACCESS_PAGE as PAGE_URL, REMOTE_ACCESS_PASSWORD as PASSWORD,
  doorIsOpen, helperDir, helperNotes, helpersRunning, launchOnHub, linkFile, linkedAndOn, linkedAndReady, readStatus, signIn,
  turnOnFromPage, watchForSecrets, type OnHub,
} from '../helpers/remote-access-on';

/**
 * Settings > Remote access on a linked hub: turning it on for real. The
 * service is the local stand-in, the helper is a stand-in program the hub
 * starts, stops and reads as it would the real one, and the family's address
 * is the hub's own remote door, so every step on the page is a real one.
 *
 * Two steps are not here. Fetching the helper and checking it is the real one
 * only ever download from the one real release address, so they are held to
 * their rules by the unit tests; the two long waits (a helper that never
 * connects, an address that never answers) are in remote-access-on-waits.spec.ts.
 */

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
// One hub for the whole file, so the cases take turns. Each sets the hub up for itself and leans on none before it.
// Turning on for real takes a while, and some cases do it more than once.
test.describe.configure({ mode: 'serial', timeout: 120_000 });

const SWITCH_PART = '[data-field-id="remoteAccess.switch"]';
const NEEDS_A_LOOK = 'nav [title="Home Screens Plus needs attention"]';

const pageState = (page: import('@playwright/test').Page) => page.getByTestId('remote-access-page');
const setUps = (service: FakeRemoteService) => service.calls.filter((call) => call.includes('/v1/hub/set-up')).length;

test('a hub that was just linked turns remote access on by itself once the address is chosen, and a grown-up can still turn it off for good', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  // Linked afresh, with the address still to choose.
  await page.request.delete('/api/remote-access');
  service.reset();
  await page.goto(PAGE_URL);
  await page.getByTestId('remote-access-have-account').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'code');
  await expect(page.getByTestId('remote-access-code-panel')).toContainText('remote access turns on automatically');
  service.approve();
  await expect(pageState(page)).toHaveAttribute('data-state', 'chooseAddress', { timeout: 30_000 });
  expect(await doorIsOpen(hub)).toBe(false);

  // Chosen on the website. Nothing is pressed here from now on.
  service.routesTo = hub.doorPort;
  service.standing = { subscribed: true, address: hub.door, next: 'setUp' };
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 60_000 });
  expect(await doorIsOpen(hub)).toBe(true);
  expect(setUps(service)).toBe(1);

  await page.getByRole('switch', { name: 'Remote access' }).click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'off');
  await page.waitForTimeout(20_000);
  await page.reload();
  await expect(pageState(page)).toHaveAttribute('data-state', 'off');
  expect(await doorIsOpen(hub)).toBe(false);
});

test('turning on walks the real steps and ends at "on", with the address, and no secret anywhere', async ({ page, playwright, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  const noSecrets = watchForSecrets(page, service);
  await expect(pageState(page)).toHaveAttribute('data-state', 'ready');
  // Where the settings search lands for the switch: here it is the button that turns it on.
  await expect(page.locator(SWITCH_PART)).toContainText('Turn on remote access');
  // This hub was handed its helper, so nothing is fetched and the page does not say it will be.
  await expect(page.getByText('Turning remote access on takes about a minute.')).toBeVisible();
  await expect(page.getByText('about 40 MB')).toHaveCount(0);
  expect(await doorIsOpen(hub)).toBe(false);

  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', /settingUp|on/);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access is on');
  await expect(page.getByTestId('remote-access-lead')).toContainText('from anywhere');

  // The address, with the family remote's beside it.
  const address = hub.door.replace('http://', '');
  await expect(page.getByTestId('remote-access-address')).toHaveText(address);
  const [opened] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('remote-access-open-address').click()]);
  expect(new URL(opened.url()).origin).toBe(hub.door);
  await opened.close();
  await expect(page.getByTestId('remote-access-copy-address')).toHaveText('Copy');
  await expect(page.getByTestId('remote-access-copy-remote')).toHaveText('Copy');
  await expect(page.getByTestId('remote-access-remote-address')).toContainText(`${address}/remote`);
  await expect(page.getByTestId('remote-access-right-now')).toHaveAttribute('data-link', 'connected', { timeout: 15_000 });
  await expect(page.getByTestId('remote-access-right-now')).toContainText('Connected since today');
  await expect(page.getByTestId('remote-access-last-opened')).toContainText('Not since Home Screens last started');
  await expect(page.getByTestId('remote-access-private')).toContainText('Private connection');
  await expect(page.getByRole('switch', { name: 'Remote access' })).toBeChecked();
  await expect(page.locator(SWITCH_PART).getByRole('switch')).toBeVisible();

  // The subscription is said once at the top, and backup storage has its own panel, off until it is turned on.
  await expect(page.getByTestId('plus-plan')).toContainText('Your subscription is active');
  await expect(page.getByTestId('remote-access-manage')).toContainText('Manage on the website');
  const storage = page.getByTestId('plus-storage');
  await expect(storage).toContainText('Backup storage');
  await expect(storage).toContainText('Off');

  // The service was asked to set up once, and the door is open.
  expect(setUps(service)).toBe(1);
  expect(await doorIsOpen(hub)).toBe(true);

  // The helper: handed the secret as a file only it and the hub can read, never as words `ps` shows.
  const secret = service.secrets[0];
  const secretFile = path.join(helperDir(hub), 'secret');
  expect(readFileSync(secretFile, 'utf8').trim()).toBe(secret);
  expect(statSync(secretFile).mode & 0o777).toBe(0o600);
  expect(statSync(helperDir(hub)).mode & 0o777).toBe(0o700);
  const running = helpersRunning(hub);
  expect(running).toHaveLength(1);
  // (The hub names the file by its real path, which on a Mac has a folder in front.)
  expect(running[0].endsWith(secretFile)).toBe(true);
  expect(running[0]).toContain('--token-file ');
  expect(running[0]).toContain('--no-autoupdate');
  // No settings file somebody left on this computer is read.
  expect(running[0]).toContain('--config /dev/null');
  expect(running[0]).toMatch(/--metrics 127\.0\.0\.1:\d+/);
  expect(running[0]).not.toContain(secret);
  const [started] = helperNotes(hub);
  expect(JSON.stringify(started.env)).not.toContain(secret);
  expect(Object.keys(started.env ?? {}).filter((name) => !name.startsWith('__CF')).sort()).toEqual(['HOME', 'NO_AUTOUPDATE', 'PATH']);
  expect(readFileSync(linkFile(hub), 'utf8')).not.toContain(secret);

  // Somebody signs in from outside, through the door: the page says when.
  const outside = await playwright.request.newContext({ baseURL: hub.door, extraHTTPHeaders: { origin: hub.door } });
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  const cookie = (login.headers()['set-cookie'] ?? '').split(';')[0];
  expect((await outside.get('/api/config', { headers: { cookie } })).status()).toBe(200);
  // From outside the page can be read, and nothing can be changed.
  const seen = await outside.get('/api/remote-access', { headers: { cookie } });
  expect(seen.status()).toBe(200);
  expect(await seen.text()).not.toContain(secret);
  expect((await outside.delete('/api/remote-access/on', { headers: { cookie } })).status()).toBe(403);
  expect((await outside.post('/api/remote-access/on', { headers: { cookie } })).status()).toBe(403);
  expect((await outside.delete('/api/remote-access', { headers: { cookie } })).status()).toBe(403);
  await outside.dispose();
  await page.reload();
  await expect(page.getByTestId('remote-access-last-opened')).toContainText(/^Today at /);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  noSecrets();
});

test('the switch closes the address and tells the service, and opens it again on a line made afresh', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  const before = helperNotes(hub).length;

  await page.getByRole('switch', { name: 'Remote access' }).click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access is off');
  await expect(page.getByTestId('remote-access-lead')).toContainText('Your address is off until you turn remote access back on. It is still yours.');
  await expect(page.getByTestId('remote-access-switch-hint')).toContainText('works again a few seconds after you turn this on');
  // Off, the switch gives way to one button that turns it back on.
  await expect(page.getByRole('switch', { name: 'Remote access' })).toHaveCount(0);
  await expect(page.locator(SWITCH_PART)).toContainText('Turn on remote access');
  expect(await doorIsOpen(hub)).toBe(false);
  expect(helpersRunning(hub)).toEqual([]);
  expect(helperNotes(hub).at(-1)).toMatchObject({ event: 'stopped', signal: 'SIGTERM' });
  // The link and the address are kept. The service is told, takes its line down, and the secret for it goes.
  await expect.poll(() => service.calls.filter((call) => call.includes('/v1/hub/cut-off')).length).toBe(1);
  await expect.poll(() => existsSync(path.join(helperDir(hub), 'secret'))).toBe(false);
  expect(service.hubKeys.size).toBe(1);
  expect(service.setUp).toBe(false);

  // From the press on, the helper is on its way: the page never calls that a problem.
  const warned: string[] = [];
  page.on('response', (response) => {
    if (!response.url().includes('/api/remote-access')) return;
    void response.json().then((status: { linked?: { access?: { state: string; link: string; starting: boolean } } }) => {
      const access = status.linked?.access;
      if (access?.state === 'on' && access.link !== 'connected' && !access.starting) warned.push(response.url());
    }, () => {});
  });
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-right-now')).toHaveAttribute('data-link', 'connected', { timeout: 15_000 });
  expect(warned, 'answers that said "on, not connected, and not just starting"').toEqual([]);
  await expect(page.getByTestId('remote-access-notice-notConnected')).toHaveCount(0);
  expect(await doorIsOpen(hub)).toBe(true);
  expect(helpersRunning(hub)).toHaveLength(1);
  expect(helperNotes(hub).length).toBe(before + 2);
  // A second set-up, and the secret that came with it.
  expect(setUps(service)).toBe(2);
  expect(service.secrets).toHaveLength(2);
  expect(existsSync(path.join(helperDir(hub), 'secret'))).toBe(true);
});

test('a helper the service says is too old: the page says the day and what to update, and the address stays open', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  service.helperFloor = { oldest: '9999.1.0', until: '2027-02-02' };
  await page.goto(PAGE_URL);
  const notice = page.getByTestId('remote-access-notice-helperTooOld');
  await expect(notice).toBeVisible({ timeout: 30_000 });
  // This hub's helper was put on the computer by hand, so a newer Home Screens would not bring a newer one.
  await expect(notice).toContainText('Update cloudflared to keep remote access');
  await expect(notice).toContainText('Update cloudflared on that computer, then restart Home Screens.');
  await expect(notice.getByRole('button')).toHaveCount(0);
  await expect(notice).toContainText('Yours keeps working until February 2, 2027, then your address stops working.');
  // Nothing is closed for it: it is a warning with a date.
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  expect(await doorIsOpen(hub)).toBe(true);
  await expect(page.locator(NEEDS_A_LOOK)).toBeVisible();

  // The service stops saying so (the family updated, or the day moved): the notice goes by itself.
  service.helperFloor = null;
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  await expect(notice).toBeHidden({ timeout: 30_000 });
});

test('a hub restarted while on stops its helper on the way down and comes back on by itself', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  const [was] = helpersRunning(hub);
  const before = helperNotes(hub).length;

  await hub.server.restart();

  // Nobody opens the page or presses anything.
  await expect.poll(() => helperNotes(hub).length, { timeout: 30_000 }).toBe(before + 2);
  // Stopped by the hub on its way down, not left behind, and started again by the hub that came up.
  const since = helperNotes(hub).slice(before);
  expect(since.map((note) => note.event)).toEqual(['stopped', 'started']);
  expect(since[0].signal).toBe('SIGTERM');
  await expect.poll(() => helpersRunning(hub).length).toBe(1);
  expect(helpersRunning(hub)[0]).not.toBe(was);
  await expect.poll(() => doorIsOpen(hub), { timeout: 15_000 }).toBe(true);
  expect(setUps(service)).toBe(1);

  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 15_000 });
  await expect(page.getByTestId('remote-access-right-now')).toHaveAttribute('data-link', 'connected', { timeout: 15_000 });
});

test('a password changed to a short one asks first, then turns remote access off, and it stays off until a grown-up turns it on', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');

  const shorter = 'mypassword8';
  // Without a yes to closing the address, nothing changes at all.
  const asked = await page.request.post('/api/auth/password', { data: { currentPassword: PASSWORD, newPassword: shorter } });
  expect([asked.status(), (await asked.json()).code]).toEqual([409, 'remote_access_would_close']);
  expect(helpersRunning(hub)).toHaveLength(1);
  const changed = await page.request.post('/api/auth/password', { data: { currentPassword: PASSWORD, newPassword: shorter, closeRemoteAccess: true } });
  expect(changed.status(), await changed.text()).toBe(200);
  try {
    // The save answers first, and the address closes straight after.
    await expect.poll(() => helpersRunning(hub).length).toBe(0);
    await expect.poll(() => doorIsOpen(hub)).toBe(false);
    await signIn(page.request, shorter);
    await page.reload();
    await expect(pageState(page)).toHaveAttribute('data-state', 'off');
    await expect(page.getByTestId('remote-access-lead')).toContainText('the password is no longer strong enough for remote access');
    // While the password is in the way the button that turns it on is too.
    await expect(page.getByTestId('remote-access-turn-on')).toBeDisabled();
    expect((await page.request.post('/api/remote-access/on')).status()).toBe(409);
  } finally {
    const back = await page.request.post('/api/auth/password', { data: { currentPassword: shorter, newPassword: PASSWORD } });
    expect(back.status(), await back.text()).toBe(200);
  }

  // A good password again does not turn it back on by itself, and the page stops saying the password is weak.
  await signIn(page.request);
  await page.reload();
  await expect(pageState(page)).toHaveAttribute('data-state', 'off');
  await expect(page.getByTestId('remote-access-lead')).toContainText('The problem has been fixed.');
  await expect(page.getByTestId('remote-access-lead')).not.toContainText('no longer strong enough');
  const notice = page.getByTestId('remote-access-notice-stopped-password');
  await expect(notice).toContainText('Remote access turned itself off');
  await expect(notice).toContainText('Your address, your link and your subscription are all kept');
  expect(helpersRunning(hub)).toEqual([]);
  // The link was never touched.
  expect((await readStatus(page.request)).linked?.step).toBe('ready');

  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  await expect(notice).toHaveCount(0);
});

test('the password window asks before a password that would close the address is saved, and the sidebar says so at once', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto('/editor/settings?section=defaults&page=security');
  await expect(page.locator(NEEDS_A_LOOK)).toHaveCount(0);
  const shorter = 'mypassword8';
  const fillAndSave = async () => {
    await page.getByPlaceholder('Current password').fill(PASSWORD);
    await page.getByPlaceholder('New password (min 8 characters)').fill(shorter);
    await page.getByPlaceholder('Confirm new password').fill(shorter);
    await page.getByRole('dialog').getByRole('button', { name: 'Change password' }).click();
  };
  const question = page.getByRole('dialog').filter({ hasText: 'Turn remote access off?' });

  try {
    await page.getByRole('button', { name: 'Change password' }).first().click();
    await fillAndSave();
    await expect(question).toContainText('Remote access needs a password of 12 characters or more, and this one is shorter.');
    await expect(question).toContainText('saving it turns off your family\'s address');
    // No: the password is not changed and the address stays open.
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(question).toHaveCount(0);
    expect((await readStatus(page.request)).linked?.access.state).toBe('on');
    expect(helpersRunning(hub)).toHaveLength(1);

    // Yes: saved, the address closes, and the sidebar row asks for a look without the page being opened.
    await fillAndSave();
    await question.getByRole('button', { name: 'Save and turn off the address' }).click();
    await expect(page.getByText('Password changed. Everyone else is signed out.')).toBeVisible();
    await expect(page.locator(NEEDS_A_LOOK)).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => helpersRunning(hub).length).toBe(0);
  } finally {
    await signIn(page.request, shorter).catch(() => {});
    await page.request.post('/api/auth/password', { data: { currentPassword: shorter, newPassword: PASSWORD } });
  }
});

test('removing the password asks first too', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  const asked = await page.request.post('/api/auth/password', { data: { action: 'disable', currentPassword: PASSWORD } });
  expect([asked.status(), (await asked.json()).why]).toEqual([409, 'none']);
  expect((await readStatus(page.request)).linked?.access.state).toBe('on');

  await page.goto('/editor/settings?section=defaults&page=security');
  await page.getByRole('button', { name: 'Turn the password off' }).first().click();
  await page.getByPlaceholder('Current password').fill(PASSWORD);
  await page.getByRole('dialog').getByRole('button', { name: 'Turn it off' }).click();
  const question = page.getByRole('dialog').filter({ hasText: 'Turn remote access off?' });
  await expect(question).toContainText('Remote access can\'t be on without a password.');
  await question.getByRole('button', { name: 'Cancel' }).click();
  expect((await readStatus(page.request)).linked?.access.state).toBe('on');
  expect(helpersRunning(hub)).toHaveLength(1);
});

test('a save made from outside that closes the address still gets its answer', async ({ playwright, browser, page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  const outside = await playwright.request.newContext({ baseURL: hub.door, extraHTTPHeaders: { origin: hub.door } });
  const login = await outside.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  const cookie = (login.headers()['set-cookie'] ?? '').split(';')[0];

  // Read from outside, the page shows the switch and says why it cannot be pressed.
  const away = await browser.newContext({ baseURL: hub.door });
  await away.addCookies([doorCookieForBrowser(cookie, hub.door)]);
  const awayPage = await away.newPage();
  await awayPage.goto(PAGE_URL);
  await expect(awayPage.getByTestId('remote-access-page')).toHaveAttribute('data-state', 'on');
  await expect(awayPage.getByRole('switch', { name: 'Remote access' })).toBeDisabled();
  await expect(awayPage.getByTestId('remote-access-away')).toContainText('You are away from home');
  await expect(awayPage.getByTestId('remote-access-away')).toContainText('can only be turned on or off at home, on your own Wi-Fi');
  await expect(awayPage.getByTestId('remote-access-switch-hint')).toContainText('Can only be changed at home.');
  await away.close();

  const shorter = 'mypassword8';
  try {
    // The answer comes back through the very door the save is about to close.
    const saved = await outside.post('/api/auth/password', { headers: { cookie }, data: { currentPassword: PASSWORD, newPassword: shorter, closeRemoteAccess: true } });
    expect(saved.status(), await saved.text()).toBe(200);
    expect(await saved.json()).toMatchObject({ ok: true });
    await expect.poll(() => helpersRunning(hub).length).toBe(0);
    await expect.poll(() => doorIsOpen(hub)).toBe(false);
  } finally {
    await outside.dispose();
    await signIn(page.request, shorter).catch(() => {});
    await page.request.post('/api/auth/password', { data: { currentPassword: shorter, newPassword: PASSWORD } });
  }
});

test('Security asks when a save would close the address, whichever of the switch and the list changed', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto('/editor/settings?section=defaults&page=security');
  await page.getByText('Advanced network access', { exact: true }).click();
  await page.getByPlaceholder('192.168.1.0/24').fill('127.0.0.0/8');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const networksSwitch = page.getByRole('switch', { name: 'Only allow these networks' });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const question = page.getByRole('dialog').filter({ hasText: 'Turn remote access off?' });

  try {
    await networksSwitch.click();
    await expect(networksSwitch).toBeChecked();
    // No: nothing is saved and the address stays open.
    await save.click();
    await expect(question).toContainText('“Only allow these networks” and remote access can\'t both be on.');
    await expect(question).toContainText('Saving this turns off your family\'s address');
    await expect(question).toContainText('Your link and your subscription are kept.');
    await question.getByRole('button', { name: 'Cancel' }).click();
    expect((await (await page.request.get('/api/auth/ip-allowlist')).json()).restrictAccess).toBe(false);
    expect(helpersRunning(hub)).toHaveLength(1);

    // Yes: saved, and the address closes.
    await save.click();
    const saved = page.waitForResponse((r) => r.url().includes('/api/auth/ip-allowlist') && r.request().method() === 'PUT' && r.status() === 200);
    await question.getByRole('button', { name: 'Save and turn off the address' }).click();
    await saved;
    await expect.poll(() => helpersRunning(hub).length).toBe(0);
    await expect.poll(() => doorIsOpen(hub)).toBe(false);
    await expect(page.locator(NEEDS_A_LOOK)).toBeVisible({ timeout: 15_000 });

    await page.goto(PAGE_URL);
    await expect(pageState(page)).toHaveAttribute('data-state', 'off');
    await expect(page.getByTestId('remote-access-lead')).toContainText('“Only allow these networks” was turned on, and it can\'t be on at the same time as remote access.');
    await expect(page.getByTestId('remote-access-turn-on')).toBeDisabled();
    // Nothing was unlinked.
    expect((await readStatus(page.request)).linked?.step).toBe('ready');
  } finally {
    await page.request.put('/api/auth/ip-allowlist', { data: { allowlist: [], bypassAuth: false, restrictAccess: false } });
  }

  // With the switch off again the page says what happened and how to go on.
  await page.reload();
  await expect(page.getByTestId('remote-access-notice-stopped-networks')).toContainText('Remote access was turned off by “Only allow these networks”');
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });

  // The switch already on over an empty list closes nothing. Adding a network later is the save that asks.
  await page.request.put('/api/auth/ip-allowlist', { data: { allowlist: [], bypassAuth: false, restrictAccess: true } });
  expect((await readStatus(page.request)).linked?.access.state).toBe('on');
  try {
    await page.goto('/editor/settings?section=defaults&page=security');
    await page.getByText('Advanced network access', { exact: true }).click();
    await page.getByPlaceholder('192.168.1.0/24').fill('127.0.0.0/8');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await save.click();
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Cancel' }).click();
    expect((await (await page.request.get('/api/auth/ip-allowlist')).json()).allowlist).toEqual([]);
    expect(helpersRunning(hub)).toHaveLength(1);
  } finally {
    await page.request.put('/api/auth/ip-allowlist', { data: { allowlist: [], bypassAuth: false, restrictAccess: false } });
  }
});

test('a helper told to send visitors past the door is stopped at once, and the page says why', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  // The service gives the helper routing that leads to the hub's own port, where everyone is taken for someone at home.
  service.helper = 'elsewhere';
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'off', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('Home Screens turned your address off to keep your home safe.');
  const notice = page.getByTestId('remote-access-notice-stopped-badRouting');
  await expect(notice).toContainText('Remote access was turned off to keep your home safe');
  await expect(notice).toContainText('tried to send visitors somewhere other than this Home Screens');
  await expect(notice).toContainText('Please let us know before you turn remote access back on.');
  // Nothing is left running, the door is shut, and the address was never counted as working.
  expect(helpersRunning(hub)).toEqual([]);
  expect(await doorIsOpen(hub)).toBe(false);
  expect(helperNotes(hub).filter((note) => note.event === 'started')).toHaveLength(1);
  expect(JSON.parse(readFileSync(linkFile(hub), 'utf8')).access).toMatchObject({ wanted: false, proved: false, stopped: 'badRouting' });
  await expect(page.locator(NEEDS_A_LOOK)).toBeVisible();
  // It stays off: no helper is started again by itself.
  await page.waitForTimeout(3_000);
  expect(helperNotes(hub).filter((note) => note.event === 'started')).toHaveLength(1);
  await expect(pageState(page)).toHaveAttribute('data-state', 'off');
});

test('routing that changes while remote access is on closes the address within seconds', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  writeFileSync(path.join(helperDir(hub), 'stand-in-reroute'), '');
  await expect.poll(() => helpersRunning(hub).length, { timeout: 15_000 }).toBe(0);
  await expect.poll(() => doorIsOpen(hub)).toBe(false);
  await expect(pageState(page)).toHaveAttribute('data-state', 'off', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-notice-stopped-badRouting')).toBeVisible();
});

test('a hub the service moves under the same address opens again by itself', async ({ page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  const starts = () => helperNotes(hub).filter((note) => note.event === 'started').length;
  const before = starts();

  service.moveHub();
  // Nothing is pressed: the hub asks for a new line and starts a helper on it.
  await expect.poll(() => setUps(service), { timeout: 40_000 }).toBe(2);
  await expect.poll(starts, { timeout: 30_000 }).toBe(before + 1);
  await expect.poll(async () => (await readStatus(page.request)).linked?.access).toMatchObject({ state: 'on', link: 'connected', stopped: null });
  expect(helpersRunning(hub)).toHaveLength(1);
  expect(await doorIsOpen(hub)).toBe(true);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
});

test('an address taken away on the website, and a subscription that ends, each stop the helper and say why', async ({ page, service, hub }) => {
  // The page asks the hub, and the hub the service, at a walk: each change takes up to half a minute to show.
  test.setTimeout(240_000);
  await linkedAndOn(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');

  service.takeAddressAway();
  await expect(pageState(page)).toHaveAttribute('data-state', 'chooseAddress', { timeout: 40_000 });
  expect(helpersRunning(hub)).toEqual([]);
  expect(await doorIsOpen(hub)).toBe(false);

  // With an address again it stays off until a grown-up turns it on, and the page says why.
  service.standing = { subscribed: true, address: hub.door, next: 'setUp' };
  await expect(pageState(page)).toHaveAttribute('data-state', 'off', { timeout: 40_000 });
  await expect(page.getByTestId('remote-access-notice-stopped-closedByService')).toContainText('Your address was turned off on the website');
  expect(helpersRunning(hub)).toEqual([]);
  expect(setUps(service)).toBe(1);

  // Turning it on again gets a new line from the service.
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  expect(setUps(service)).toBe(2);

  service.standing = { subscribed: false, address: hub.door, next: 'subscribe' };
  await expect(pageState(page)).toHaveAttribute('data-state', 'ended', { timeout: 40_000 });
  expect(helpersRunning(hub)).toEqual([]);
  expect(await doorIsOpen(hub)).toBe(false);
  // Renewed: the address opens again by itself, with nothing pressed here.
  service.standing = { subscribed: true, address: hub.door, next: 'setUp' };
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 40_000 });
  await expect(page.getByTestId('plus-plan')).toContainText('Your subscription is active');
  await expect(page.getByTestId('plus-storage')).toBeVisible();
  await expect.poll(() => helpersRunning(hub).length).toBe(1);
  expect(await doorIsOpen(hub)).toBe(true);
});

test('a service that cannot be asked stops at the first step, and "Try again" carries on', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  service.refuseSetUp = { status: 503, code: 'service.unavailable' };
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'failed', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access isn\'t on yet');
  await expect(page.getByTestId('remote-access-step-setUp')).toHaveAttribute('data-step-state', 'failed');
  await expect(page.getByTestId('remote-access-step-fetch')).toHaveCount(0);
  await expect(page.locator(SWITCH_PART)).toContainText('Setting up your address');
  const notice = page.getByTestId('remote-access-notice-failed-unreachable');
  await expect(notice).toContainText('Couldn\'t reach the remote access service');
  // Nothing half-running.
  expect(helpersRunning(hub)).toEqual([]);
  expect(await doorIsOpen(hub)).toBe(false);
  expect(existsSync(path.join(helperDir(hub), 'secret'))).toBe(false);

  // Too many tries has its own words.
  service.refuseSetUp = { status: 429, code: 'request.tooMany' };
  await page.getByTestId('remote-access-try-again').click();
  await expect(page.getByTestId('remote-access-notice-failed-tooMany')).toContainText('Too many tries in a row', { timeout: 30_000 });

  service.refuseSetUp = null;
  await page.getByTestId('remote-access-try-again').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
});

test('a set-up answer lost on the way is recovered by asking for a new secret', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  service.loseNextSetUpAnswer = true;
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'failed', { timeout: 30_000 });
  await expect(page.getByTestId('remote-access-notice-failed-unreachable')).toBeVisible();
  expect(service.setUp).toBe(true);
  expect(service.secrets, service.calls.join(' | ')).toEqual([]);

  await page.getByTestId('remote-access-try-again').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  expect(service.calls.filter((call) => call.includes('/v1/hub/rotate'))).toHaveLength(1);
  expect(readFileSync(path.join(helperDir(hub), 'secret'), 'utf8').trim()).toBe(service.secrets[0]);
});

test('a door that cannot open is said plainly, and the helper is never started', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  const inTheWay: Server = createServer();
  await new Promise<void>((resolve) => inTheWay.listen(hub.doorPort, '127.0.0.1', resolve));
  try {
    await page.getByTestId('remote-access-turn-on').click();
    await expect(pageState(page)).toHaveAttribute('data-state', 'failed', { timeout: 30_000 });
    await expect(page.getByTestId('remote-access-step-setUp')).toHaveAttribute('data-step-state', 'done');
    await expect(page.getByTestId('remote-access-step-start')).toHaveAttribute('data-step-state', 'failed');
    await expect(page.getByTestId('remote-access-notice-failed-doorTaken')).toContainText('Another program is in the way');
    await expect(page.getByTestId('remote-access-notice-failed-doorTaken')).not.toContainText(/\bport\b/);
    expect(helperNotes(hub)).toEqual([]);
  } finally {
    await new Promise((resolve) => inTheWay.close(resolve));
  }
  await page.getByTestId('remote-access-try-again').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on', { timeout: 30_000 });
  // The set-up it already had was used: the service was not asked twice.
  expect(setUps(service)).toBe(1);
});

test('a helper that will not stay running is given up on, with nothing left behind', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  service.helper = 'exit';
  await page.getByTestId('remote-access-turn-on').click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'failed', { timeout: 40_000 });
  await expect(page.getByTestId('remote-access-step-start')).toHaveAttribute('data-step-state', 'failed');
  await expect(page.getByTestId('remote-access-notice-failed-wontRun')).toContainText('The remote access helper won\'t start');
  expect(helperNotes(hub).filter((note) => note.event === 'started')).toHaveLength(3);
  expect(helpersRunning(hub)).toEqual([]);
  expect(await doorIsOpen(hub)).toBe(false);
});

test('ten wrong passwords from outside pause signing in from there, and the page says so until it is over', async ({ playwright, browser, page, service, hub }) => {
  await linkedAndOn(page.request, hub, service);
  // Somebody away from home who signed in before any of it.
  const away = await playwright.request.newContext({ baseURL: hub.door, extraHTTPHeaders: { origin: hub.door } });
  const login = await away.post('/api/auth/login', { data: { password: PASSWORD } });
  expect(login.status()).toBe(200);
  const cookie = (login.headers()['set-cookie'] ?? '').split(';')[0];

  await page.goto(PAGE_URL);
  await expect(page.getByTestId('remote-access-lead')).toContainText('Remote access is on');
  await expect(page.getByTestId('remote-access-notice-signInPaused')).toHaveCount(0);
  await expect(page.locator(NEEDS_A_LOOK)).toHaveCount(0);

  // Wrong passwords from two addresses, five each: neither is held for itself, and together they are ten.
  const stranger = await playwright.request.newContext({ baseURL: hub.door, extraHTTPHeaders: { origin: hub.door } });
  try {
    for (let i = 0; i < 10; i++) {
      const wrong = await stranger.post('/api/auth/login', {
        headers: { 'x-forwarded-for': i < 5 ? '198.51.100.7' : '203.0.113.99' },
        data: { password: `not the password ${i}` },
      });
      expect(wrong.status(), `wrong try ${i + 1}`).toBe(401);
    }
    // Now even the right password is turned away from outside, from an address that never tried.
    const right = await stranger.post('/api/auth/login', { headers: { 'x-forwarded-for': '192.0.2.200' }, data: { password: PASSWORD } });
    expect(right.status()).toBe(429);

    // At home the page says so: still on, amber, when it starts again, and a count on the sidebar row.
    await page.reload();
    await expect(pageState(page)).toHaveAttribute('data-state', 'on');
    const lead = page.getByTestId('remote-access-lead');
    await expect(lead).toContainText('Remote access is on, but signing in through your address is paused');
    await expect(lead).toContainText(/It starts again at \d{1,2}:\d{2} [AP]M\. Signing in at home still works\./);
    const notice = page.getByTestId('remote-access-notice-signInPaused');
    await expect(notice).toContainText('Too many wrong passwords');
    await expect(notice).toContainText(/typed 10 times in 15 minutes through your address, so signing in through your address is paused until \d{1,2}:\d{2} [AP]M\./);
    await expect(notice).toContainText('anyone already signed in stays signed in');
    await expect(notice.getByRole('button', { name: 'Change password' })).toBeVisible();
    await expect(page.getByTestId('remote-access-sign-in-paused')).toContainText(/Signing in through your address is paused until \d{1,2}:\d{2} [AP]M/);
    await expect(page.locator(NEEDS_A_LOOK)).toBeVisible();
    // Remote access itself is untouched.
    await expect(page.getByRole('switch', { name: 'Remote access' })).toBeChecked();
    expect(helpersRunning(hub)).toHaveLength(1);

    // What the page is told is the time and nothing of who tried.
    const told = await (await page.request.get('/api/remote-access')).text();
    expect(JSON.parse(told).signInPausedUntil).toBeGreaterThan(Date.now());
    for (const visitor of ['198.51.100', '203.0.113', '192.0.2']) expect(told).not.toContain(visitor);

    // What the notice promises is so: signing in at home works, and the one signed in away still is.
    const home = await playwright.request.newContext({ baseURL: hub.server.baseURL });
    expect((await home.post('/api/auth/login', { data: { password: PASSWORD } })).status()).toBe(200);
    await home.dispose();
    expect((await away.get('/api/config', { headers: { cookie } })).status()).toBe(200);

    // Read from outside by that person, the page says the same.
    const awayBrowser = await browser.newContext({ baseURL: hub.door });
    await awayBrowser.addCookies([doorCookieForBrowser(cookie, hub.door)]);
    const awayPage = await awayBrowser.newPage();
    await awayPage.goto(PAGE_URL);
    await expect(awayPage.getByTestId('remote-access-notice-signInPaused')).toContainText('Too many wrong passwords');
    await awayBrowser.close();
  } finally {
    await stranger.dispose();
    await away.dispose();
    // The count is kept in memory, so a hub that starts again starts from none. A pause that runs its
    // quarter of an hour out is held to its rule by the unit tests.
    await hub.server.restart();
  }

  await signIn(page.request);
  await expect.poll(async () => (await readStatus(page.request)).linked?.access.link, { timeout: 40_000 }).toBe('connected');
  await page.reload();
  await expect(pageState(page)).toHaveAttribute('data-state', 'on');
  await expect(page.getByTestId('remote-access-notice-signInPaused')).toHaveCount(0);
  await expect(page.getByTestId('remote-access-sign-in-paused')).toHaveCount(0);
  await expect(page.getByTestId('remote-access-lead')).toContainText('Your family can sign in to the editor');
  await expect(page.locator(NEEDS_A_LOOK)).toHaveCount(0);
});

test('what went wrong with a press is not left on the page once the page has moved on', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  await expect(pageState(page)).toHaveAttribute('data-state', 'ready');
  // Unlinked from another tab: this page has not heard yet, and still offers the button.
  expect((await page.request.delete('/api/remote-access')).status()).toBe(200);
  await page.getByTestId('remote-access-turn-on').click();
  const failure = page.getByTestId('remote-access-failure');
  await expect(failure).toContainText('This Home Screens isn\'t linked to an account yet.');
  await expect(pageState(page)).toHaveAttribute('data-state', 'ready');

  // The page's next read finds the hub not linked, and the words about turning on go with the button they were about.
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await expect(pageState(page)).toHaveAttribute('data-state', 'intro');
  await expect(failure).toHaveCount(0);
});

test('stop and remove says what it does, stops the helper, deletes its secret and unlinks', async ({ page, service, hub }) => {
  await linkedAndReady(page.request, hub, service);
  await page.goto(PAGE_URL);
  await turnOnFromPage(page);
  const noSecrets = watchForSecrets(page, service);

  await expect(page.getByText('It turns off your address, stops the remote access helper and unlinks this Home Screens from your account.')).toBeVisible();
  await page.getByTestId('remote-access-remove').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Your address stops working right away, the remote access helper is stopped and this Home Screens is unlinked from your account.');
  await expect(dialog).toContainText('Your subscription is not cancelled.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(helpersRunning(hub)).toHaveLength(1);

  await page.getByTestId('remote-access-remove').click();
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(pageState(page)).toHaveAttribute('data-state', 'intro', { timeout: 15_000 });
  expect(helpersRunning(hub)).toEqual([]);
  expect(await doorIsOpen(hub)).toBe(false);
  expect(existsSync(helperDir(hub))).toBe(false);
  expect(service.hubKeys.size).toBe(0);
  expect(service.calls.at(-1)).toContain('/v1/hub/unlink');
  noSecrets();
});
