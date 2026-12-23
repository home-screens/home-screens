import { test, expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { launchServer, type HsServer } from '../helpers/server';
import { baseConfig, choreChartModule, makeScreen } from '../helpers/config-fixtures';
import { confirmSheet } from '../helpers/remote';

// "Ask a grown-up first" from end to end, on a hub with a password, which is
// what tells a grown-up from a kid: the setting in the editor, a kid asking on
// the open chores page, and a grown-up answering on the family remote, in the
// editor and from the phone app. Its own server, since it sets a password.

const PASSWORD = 'e2e-ask-first-123';
const at = '2026-01-01T00:00:00.000Z';
const person = (id: string, name: string) => ({ id, name, emoji: '', color: '#f59e0b', createdAt: at, updatedAt: at });
const reward = (id: string, name: string, cost: number) => ({ id, name, emoji: '🍦', cost, description: '', memberIds: [], enabled: true });

let server: HsServer;
let grownUps: BrowserContext;
let kids: BrowserContext;
let phone: { key: string };

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser, playwright }) => {
  server = await launchServer({
    'config.json': baseConfig({ screens: [makeScreen('s1', 'S1', [choreChartModule()])] }),
    'family.json': { members: [person('mia', 'Mia')], migrated: true },
    'rewards.json': { rewards: [reward('trip', 'Ice cream trip', 25), reward('film', 'Pick the film', 5)], balances: { mia: 31 }, redemptions: [], goals: { mia: 'trip' } },
  });
  const viewport = { width: 390, height: 844 };
  grownUps = await browser.newContext({ baseURL: server.baseURL, viewport });
  kids = await browser.newContext({ baseURL: server.baseURL, viewport });
  const headers = { origin: server.baseURL };
  expect((await grownUps.request.post('/api/auth/password', { headers, data: { newPassword: PASSWORD } })).ok()).toBe(true);
  expect((await grownUps.request.post('/api/auth/login', { headers, data: { password: PASSWORD } })).ok()).toBe(true);
  // A sign-in of its own: making the key ends the sign-in it was made with.
  const app = await playwright.request.newContext({ baseURL: server.baseURL, extraHTTPHeaders: headers });
  expect((await app.post('/api/auth/login', { data: { password: PASSWORD } })).ok()).toBe(true);
  phone = await (await app.post('/api/phone/keys', { data: { name: 'Test iPhone', platform: 'ios' } })).json();
  await app.dispose();
});

test.afterAll(async () => {
  await grownUps?.close();
  await kids?.close();
  await server?.stop();
});

const numbers = async (request: APIRequestContext) => await (await request.get('/api/rewards')).json() as { balances: Record<string, number>; redemptions: unknown[]; requests?: Array<{ id: string; status: string }>; goals?: Record<string, string> };

async function openKidRewards(): Promise<Page> {
  const page = await kids.newPage();
  await page.goto('/chores');
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  return page;
}
async function askFor(page: Page, name: string) {
  await page.getByRole('button', { name: new RegExp(name) }).filter({ hasText: /ticket/ }).last().click();
  await expect(confirmSheet(page)).toContainText(`Ask for ${name}?`);
  await confirmSheet(page).getByRole('button', { name: 'Ask', exact: true }).click();
}

test('a grown-up turns it on in the editor', async () => {
  const page = await grownUps.newPage();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/editor/settings?section=defaults&page=family');
  const section = page.getByTestId('reward-ask-section');
  const toggle = section.getByRole('switch', { name: 'Ask a grown-up first' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(section).toContainText('Nobody is asking for anything right now.');
  await expect.poll(async () => numbers(kids.request)).toMatchObject({ askFirst: true });
  await page.close();
});

test('a kid asks, a grown-up says not yet on the family remote, and the kid is told', async ({}, info) => {
  const kid = await openKidRewards();
  await askFor(kid, 'Ice cream trip');
  await expect(kid.getByTestId('reward-news')).toContainText('You asked for this. A grown-up will answer.');
  await expect(kid.getByRole('button', { name: /Ice cream trip/ }).filter({ hasText: /Asked$/ })).toBeDisabled();
  await kid.screenshot({ path: info.outputPath('kid-asked.png'), fullPage: true });
  expect(await numbers(kids.request)).toMatchObject({ balances: { mia: 6 }, redemptions: [], requests: [{ status: 'waiting' }] });

  const grownUp = await grownUps.newPage();
  await grownUp.goto('/remote?tab=chores');
  const tab = grownUp.getByRole('tab', { name: 'Rewards (1)' });
  await tab.click();
  const asking = grownUp.getByTestId('reward-request');
  await expect(asking).toContainText('Mia is asking for Ice cream trip');
  await expect(asking).toContainText('25 tickets. Mia has 31.');
  await grownUp.screenshot({ path: info.outputPath('grown-up-asked.png'), fullPage: true });
  await asking.getByRole('button', { name: 'Not yet' }).click();
  await expect(asking).toHaveCount(0);
  expect(await numbers(kids.request)).toMatchObject({ balances: { mia: 31 }, redemptions: [], goals: { mia: 'trip' } });

  // The open page finds out at its next read, up to 15 seconds later.
  await expect(kid.getByTestId('reward-news')).toContainText('A grown-up said not yet. Your tickets are back.', { timeout: 20_000 });
  await kid.close();
  await grownUp.close();
});

test('two grown-ups answer, and the first answer stands', async ({}, info) => {
  const kid = await openKidRewards();
  await askFor(kid, 'Ice cream trip');
  await expect(kid.getByTestId('reward-news')).toContainText('You asked for this');
  await kid.close();

  const withKey = { headers: { authorization: `Bearer ${phone.key}` } };
  const editor = await grownUps.newPage();
  await editor.setViewportSize({ width: 1440, height: 900 });
  await editor.goto('/editor/settings?section=defaults&page=family');
  const section = editor.getByTestId('reward-ask-section');
  await expect(section.getByTestId('reward-request')).toContainText('Mia is asking for Ice cream trip');
  await section.scrollIntoViewIfNeeded();
  await editor.screenshot({ path: info.outputPath('editor-asked.png') });

  // The app answers while the editor still shows the question.
  const today = await (await kids.request.get('/api/phone/today', withKey)).json();
  expect(today.requests).toMatchObject([{ memberName: 'Mia', rewardName: 'Ice cream trip', cost: 25, balance: 31 }]);
  const said = await kids.request.post(`/api/phone/requests/${today.requests[0].id}`, { ...withKey, data: { answer: 'yes' } });
  expect(await said.json()).toEqual({ request: { id: today.requests[0].id, status: 'yes' } });

  await section.getByRole('button', { name: 'Not yet' }).click();
  await expect(section).toContainText('Somebody already answered this.');
  await expect(section.getByTestId('reward-request')).toHaveCount(0);
  // And a kid cannot answer for themselves.
  expect((await kids.request.post(`/api/rewards/requests/${today.requests[0].id}`, { headers: { origin: server.baseURL }, data: { answer: 'yes' } })).status()).toBe(401);
  const after = await numbers(kids.request);
  expect(after.balances).toEqual({ mia: 6 });
  expect(after.redemptions).toHaveLength(1);
  await editor.close();
});

test('a signed-in grown-up still gets a reward at once', async () => {
  const page = await grownUps.newPage();
  await page.goto('/remote?tab=chores');
  await page.getByRole('tab', { name: 'Rewards', exact: true }).click();
  await page.getByRole('button', { name: /Pick the film/ }).filter({ hasText: /ticket/ }).last().click();
  await confirmSheet(page).getByRole('button', { name: /Redeem/ }).click();
  await expect.poll(async () => (await numbers(kids.request)).redemptions.length).toBe(2);
  expect((await numbers(kids.request)).balances).toEqual({ mia: 1 });
  await page.close();
});
