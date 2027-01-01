import { test, expect, type BrowserContext } from '@playwright/test';
import { launchServer, type HsServer } from '../helpers/server';
import { baseConfig, choreChartModule, makeScreen, textModule } from '../helpers/config-fixtures';
import { buildModuleInstance } from '../helpers/module-fixtures';

// A hub whose modules file leaves out the chore modules and ESPN, from end to
// end: what the wall is sent and asks for, what the editor shows and keeps,
// what the hub refuses and what the phone leaves out. Its own server, since
// the file is read once, when the hub starts.

let server: HsServer;
let context: BrowserContext;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  const sports = { ...buildModuleInstance('sports'), id: 'sports-1', position: { x: 0, y: 900 } };
  server = await launchServer({
    'config.json': baseConfig({ screens: [makeScreen('s1', 'S1', [textModule('Still here'), choreChartModule(), sports])] }),
    'modules.json': { version: 1, modules: { except: ['chore-chart', 'fullscreen-chore-chart'] }, sources: { except: ['espn'] } },
  });
  context = await browser.newContext({ baseURL: server.baseURL });
});

test.afterAll(async () => {
  await context?.close();
  await server?.stop();
});

test('the wall is sent no card that is off, draws none and asks for none of its data', async () => {
  const page = await context.newPage();
  const asked: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/api\/(chores|sports|standings)/.test(pathname)) asked.push(pathname);
  });
  await page.goto('/display?preview=1');
  await expect(page.getByText('Still here')).toBeVisible();
  await expect(page.locator('[data-module-type="chore-chart"]')).toHaveCount(0);
  await expect(page.locator('[data-module-type="sports"]')).toHaveCount(0);
  // Long enough for a module that had been mounted to make its first request.
  await page.waitForTimeout(1500);
  expect(asked).toEqual([]);

  const sent = await (await context.request.get('/api/config?display=__default__')).json() as { screens: Array<{ modules: Array<{ type: string }> }> };
  expect(sent.screens[0].modules.map((mod) => mod.type)).toEqual(['text']);
  await page.close();
});

test('the hub refuses a service that is off', async () => {
  const answer = await context.request.get('/api/sports?leagues=nfl');
  expect(answer.status()).toBe(403);
  expect((await answer.json()).code).toBe('module.notOffered');
});

test('the editor names the card, does not list the module, and a save keeps the card', async () => {
  const page = await context.newPage();
  await page.goto('/editor');
  const box = page.locator('[data-module-type="chore-chart"]').getByTestId('module-turned-off');
  await expect(box).toContainText('Turned off on this Home Screens');
  await expect(page.getByRole('button', { name: 'Chore Chart', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Clock', exact: true })).toBeVisible();

  await page.locator('[data-module-type="chore-chart"]').click();
  await expect(page.getByTestId('property-panel-turned-off')).toContainText('Its settings are kept');
  await expect(page.getByRole('button', { name: 'Remove from this screen' })).toBeVisible();

  // The editor saves the whole document back: the cards that are off must be in it.
  const whole = await (await context.request.get('/api/config')).json() as { screens: Array<{ modules: Array<{ type: string }> }> };
  expect(whole.screens[0].modules.map((mod) => mod.type)).toEqual(['text', 'chore-chart', 'sports']);
  expect((await context.request.put('/api/config', { headers: { origin: server.baseURL }, data: whole })).ok()).toBe(true);
  const after = await (await context.request.get('/api/config')).json() as typeof whole;
  expect(after.screens[0].modules.map((mod) => mod.type)).toEqual(['text', 'chore-chart', 'sports']);
  await page.close();
});

test('the phone has no Chores tab, and the kids page says chores are off', async () => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/remote?tab=chores');
  await expect(page.getByRole('button', { name: 'Calendar', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Chores', exact: true })).toHaveCount(0);
  await page.goto('/chores');
  await expect(page.getByText('Chores are turned off on this Home Screens.')).toBeVisible();
  await page.close();
});
