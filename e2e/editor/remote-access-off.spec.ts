import { existsSync } from 'fs';
import path from 'path';
import { test, expect } from '../fixtures';

/**
 * A hub that was not started with HS_REMOTE_ACCESS=1, which is every hub
 * today: there is no Remote access page, nothing about it in the sidebar or
 * the settings search, its routes are not there, and nothing is written.
 * The hub that offers it is in remote-access.spec.ts.
 */

test('there is no Remote access row, and a link to the page lands where any unknown page does', async ({ page }) => {
  await page.goto('/editor/settings?section=defaults&page=security');
  const nav = page.locator('nav');
  await expect(nav.getByRole('button', { name: 'Security' })).toBeVisible();
  await expect(nav.getByText('Remote access')).toHaveCount(0);

  await page.goto('/editor/settings?section=defaults&page=remoteAccess');
  await expect(page).toHaveURL(/page=screen/);
  await expect(page.getByTestId('remote-access-page')).toHaveCount(0);

  // The same place a page that never existed lands.
  await page.goto('/editor/settings?section=defaults&page=noSuchPage');
  await expect(page).toHaveURL(/page=screen/);
});

test('the settings search knows nothing about it', async ({ page }) => {
  await page.goto('/editor/settings?section=defaults&page=screen');
  const search = page.getByPlaceholder('Search settings…');
  await search.fill('remote access');
  await expect(page.locator('nav').getByText('Use Home Screens away from home')).toHaveCount(0);
  await search.fill('away from home');
  await expect(page.locator('nav').getByText('Use Home Screens away from home')).toHaveCount(0);
  // Neither of its two entries, by any of the words either is found by on a hub that offers it.
  for (const words of ['remote access', 'away from home', 'family its own web address', 'close your address', 'when nobody needs it']) {
    await search.fill(words);
    await expect(page.locator('nav').getByText('Use Home Screens away from home'), words).toHaveCount(0);
    await expect(page.locator('nav').getByText('Remote access', { exact: true }), words).toHaveCount(0);
  }
});

test('its routes answer 404, the editor is told nothing, and no file is written', async ({ request, sandboxDir }) => {
  for (const [method, url] of [['GET', '/api/remote-access'], ['DELETE', '/api/remote-access'], ['POST', '/api/remote-access/link'], ['DELETE', '/api/remote-access/link'],
    ['POST', '/api/remote-access/on'], ['DELETE', '/api/remote-access/on']] as const) {
    const res = await request.fetch(url, { method });
    expect(res.status(), `${method} ${url}`).toBe(404);
  }
  const config = await request.get('/api/config');
  expect(config.headers()['x-hub-remote-access']).toBeUndefined();
  expect(existsSync(path.join(sandboxDir, 'data', 'remote-access.json'))).toBe(false);
  expect(existsSync(path.join(sandboxDir, 'data', 'remote-helper'))).toBe(false);
});
