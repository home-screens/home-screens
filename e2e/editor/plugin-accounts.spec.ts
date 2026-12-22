import { promises as fs } from 'fs';
import path from 'path';
import { test, expect } from '../fixtures';
import { getConfig, putConfig, seedFamily } from '../helpers/api';
import { baseConfig, makeScreen } from '../helpers/config-fixtures';
import { autosaved } from '../helpers/editor';
import { FIXTURE_PLUGIN_ID, pluginModule, seedFixturePlugin } from '../helpers/fixture-plugin';
import { writeSandboxFile } from '../helpers/sandbox';

const FAMILY = [
  { id: 'mia', name: 'Mia', color: '#f472b6' },
  { id: 'dad', name: 'Dad', color: '#60a5fa' },
  { id: 'gran', name: 'Grandma', color: '#4ade80' },
];
const signIn = (token: string) => ({ access_token: token, refresh_token: `r-${token}`, token_type: 'Bearer', expiry_date: Date.now() + 86_400_000 });

test('each card shows its own person\'s account, and disconnecting one leaves the other signed in', async ({ page, request, sandboxDir }, testInfo) => {
  seedFixturePlugin(sandboxDir, { auth: { type: 'garmin', perPerson: true, tokenPlacement: 'header', tokenTargetDomains: ['api.example.com'] } });
  seedFamily(sandboxDir, FAMILY);
  writeSandboxFile(sandboxDir, 'plugin-member-tokens.json', { plugins: { [FIXTURE_PLUGIN_ID]: { mia: signIn('mia'), dad: signIn('dad') } } });
  await putConfig(request, baseConfig({
    screens: [makeScreen('s1', 'S1', [
      pluginModule({ memberId: 'mia' }, { id: 'card-mia' }),
      pluginModule({}, { id: 'card-dad', position: { x: 400, y: 0 } }),
    ])],
  }));
  await page.goto('/editor');
  const picker = page.getByLabel('Whose account?');
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await page.locator('[data-module-id="card-mia"]').click();
  await expect(picker).toHaveValue('mia');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await shot('mia');

  await page.locator('[data-module-id="card-dad"]').click();
  await expect(picker).toHaveValue('');
  await expect(picker.locator('option')).toHaveText(['Shared by everyone', 'Mia', 'Dad', 'Grandma (not connected)']);
  await expect(page.getByPlaceholder('Email')).toBeVisible();
  await shot('shared');

  await autosaved(page, async () => { await picker.selectOption('dad'); });
  await expect(page.getByText("This card shows Dad's own account.")).toBeVisible();
  const saved = (await getConfig(request)).screens[0].modules;
  expect(saved.map((m) => (m.config as { memberId?: string }).memberId)).toEqual(['mia', 'dad']);
  await shot('dad');

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByPlaceholder('Email')).toBeVisible();
  await expect(picker.locator('option')).toHaveText(['Shared by everyone', 'Mia', 'Dad (not connected)', 'Grandma (not connected)']);
  await shot('dad-signed-out');
  const left = JSON.parse(await fs.readFile(path.join(sandboxDir, 'data', 'plugin-member-tokens.json'), 'utf-8'));
  expect(Object.keys(left.plugins[FIXTURE_PLUGIN_ID])).toEqual(['mia']);
});
