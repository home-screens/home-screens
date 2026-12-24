import { openBackupRows } from '../helpers/editor';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from '../fixtures';
import type { Page } from '@playwright/test';
import { putConfig } from '../helpers/api';
import { baseConfig, makeScreen, textModule } from '../helpers/config-fixtures';
import {
  MANIFEST,
  seedFixturePlugin,
  pluginModule,
  FIXTURE_PLUGIN_ID,
} from '../helpers/fixture-plugin';

/**
 * Editor › Defaults › Data › Full Backup, the plugins in it.
 *
 * A backup carries each installed plugin's files, so a rebuilt hub gets its
 * plugin cards back with no trip to the plugin list. What it cannot bring
 * back it has to name, in the restore's own words and under Plugins >
 * Installed, where one press installs it again or says it is not needed.
 *
 * Both halves are checked against a real downloaded file and the plugin
 * folder on disk: a restore that reports success while the folder is missing
 * is the failure this feature exists to end.
 */

const DATA_PAGE = '/editor/settings?section=defaults&page=data';
const backupInput = '[data-testid="backup-restore-input"]';
const MINIMAL_TARBALL = path.join(__dirname, '..', 'fixtures', 'plugins', 'e2e-fixture-plugin.tar.gz');

function pluginsDir(sandboxDir: string): string {
  return path.join(sandboxDir, 'data', 'plugins');
}

function pluginScreenConfig() {
  return baseConfig({ screens: [makeScreen('s-plugin', 'Plugin', [pluginModule()])] });
}

/** A backup that lists the fixture plugin but holds none of its files. */
function backupWithoutPluginFiles(extra: Record<string, unknown> = {}) {
  return {
    _type: 'home-screens-backup',
    config: pluginScreenConfig(),
    plugins: {
      plugins: [{
        id: FIXTURE_PLUGIN_ID,
        name: MANIFEST.name,
        version: MANIFEST.version,
        moduleType: FIXTURE_PLUGIN_ID,
        enabled: true,
        ...extra,
      }],
    },
  };
}

async function restoreFile(page: Page, bundle: unknown) {
  await expect(page.locator(backupInput)).toBeAttached();
  await page.locator(backupInput).setInputFiles({
    name: 'home-screens-backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(typeof bundle === 'string' ? bundle : JSON.stringify(bundle)),
  });
  await page.getByRole('dialog', { name: 'Restore this backup?' }).getByRole('button', { name: 'Restore', exact: true }).click();
}

/** Restore a backup whose plugin cannot come back, and read the notice that says so. */
async function restoreWithPluginLeftWaiting(page: Page, bundle: unknown) {
  await page.goto(DATA_PAGE);
  await openBackupRows(page);
  await restoreFile(page, bundle);
  const notice = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Restore finished' });
  await expect(notice).toContainText(`1 plugin needs installing again: ${MANIFEST.name}.`);
  await notice.getByRole('button').last().click();
  await expect(page.getByText('Restore finished. 1 plugin still needs installing again.')).toBeVisible();
}

async function openInstalledPlugins(page: Page) {
  await page.goto('/editor');
  await page.getByRole('button', { name: 'Plugins' }).click();
  const dialog = page.getByRole('dialog', { name: 'Plugins' });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** A loopback server handing out the fixture plugin's tarball, the way a plugin's own link would. */
async function serveFixtureTarball(): Promise<{ origin: string; close: () => Promise<void> }> {
  const bytes = readFileSync(MINIMAL_TARBALL);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': String(bytes.length) });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

// Other specs on this worker seed the fixture plugin onto disk. Every case
// here starts from a hub with no plugins and nothing waiting, and leaves it so.
test.beforeEach(({ sandboxDir }) => {
  rmSync(pluginsDir(sandboxDir), { recursive: true, force: true });
});
test.afterEach(({ sandboxDir }) => {
  rmSync(pluginsDir(sandboxDir), { recursive: true, force: true });
});

test('a backup carries the plugin, and a restore on a hub without it puts it back', async ({ page, request, sandboxDir }) => {
  seedFixturePlugin(sandboxDir);
  await putConfig(request, pluginScreenConfig());
  await page.goto(DATA_PAGE);
  await openBackupRows(page);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save a backup' }).click();
  const raw = await readFile(await (await downloadPromise).path(), 'utf8');

  const bundle = JSON.parse(raw);
  expect(bundle.plugins.plugins).toHaveLength(1);
  expect(bundle.plugins.plugins[0]).toMatchObject({
    id: FIXTURE_PLUGIN_ID,
    name: MANIFEST.name,
    version: MANIFEST.version,
    enabled: true,
  });
  // The files themselves, not only the name: a gzip, base64.
  expect(Buffer.from(bundle.plugins.plugins[0].archive, 'base64').subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));

  // The rebuilt hub: no plugins, and other screens.
  rmSync(pluginsDir(sandboxDir), { recursive: true, force: true });
  await putConfig(request, baseConfig({ screens: [makeScreen('s-other', 'Other', [textModule('OTHER')])] }));
  await page.goto(DATA_PAGE);
  await openBackupRows(page);

  await restoreFile(page, raw);
  await expect(page.getByText('Restore finished. Everything from that backup is back.')).toBeVisible();

  expect(existsSync(path.join(pluginsDir(sandboxDir), FIXTURE_PLUGIN_ID, 'dist', 'bundle.js'))).toBe(true);
  const listed = await (await request.get('/api/plugins/installed')).json();
  expect(listed.plugins.map((p: { id: string }) => p.id)).toEqual([FIXTURE_PLUGIN_ID]);
  expect(listed.awaiting ?? []).toEqual([]);

  // And the card draws on the wall again.
  await page.goto('/display?screen=s-plugin&preview=1');
  await expect(page.locator('[data-plugin-marker="e2e"]')).toHaveText('E2E PLUGIN');
});

test('a plugin the backup could not bring back is named, and its link installs it again', async ({ page, request, sandboxDir }) => {
  const tarball = await serveFixtureTarball();
  try {
    await restoreWithPluginLeftWaiting(page, backupWithoutPluginFiles({
      source: 'external',
      externalUrl: `${tarball.origin}/plugin.tar.gz`,
    }));

    // The wall says which plugin the card is waiting for, by name.
    await page.goto('/display?screen=s-plugin&preview=1');
    await expect(page.getByText(`This card needs its plugin again: ${MANIFEST.name}.`, { exact: false })).toBeVisible();

    // Plugins opens on Installed by itself while something is waiting.
    const dialog = await openInstalledPlugins(page);
    const waiting = dialog.getByTestId('plugins-awaiting');
    await expect(waiting).toContainText('Plugins to install again');
    const row = waiting.getByTestId('plugins-awaiting-row');
    await expect(row).toContainText(MANIFEST.name);
    await expect(row).toContainText(`v${MANIFEST.version}`);

    await row.getByRole('button', { name: 'Install from its link' }).click();
    await expect(waiting).toBeHidden();
    // A plugin from a link is listed by its own name, as after any install.
    await expect(dialog.getByText('E2E Fixture Plugin', { exact: true })).toBeVisible();

    expect(existsSync(path.join(pluginsDir(sandboxDir), FIXTURE_PLUGIN_ID, 'dist', 'bundle.js'))).toBe(true);
    const listed = await (await request.get('/api/plugins/installed')).json();
    expect(listed.plugins.map((p: { id: string }) => p.id)).toEqual([FIXTURE_PLUGIN_ID]);
    expect(listed.awaiting ?? []).toEqual([]);
  } finally {
    await tarball.close();
  }
});

test('"Not needed" takes a waiting plugin off the list for good', async ({ page, request }) => {
  await restoreWithPluginLeftWaiting(page, backupWithoutPluginFiles());

  const dialog = await openInstalledPlugins(page);
  const row = dialog.getByTestId('plugins-awaiting-row');
  // With no link and no plugin list entry, the only way back is the file.
  await expect(row.getByRole('button', { name: /Install from file/ })).toBeVisible();

  await row.getByRole('button', { name: 'Not needed' }).click();
  await expect(dialog.getByTestId('plugins-awaiting')).toBeHidden();

  const listed = await (await request.get('/api/plugins/installed')).json();
  expect(listed.awaiting ?? []).toEqual([]);
  expect(listed.plugins).toEqual([]);

  // It stays gone the next time Plugins is opened.
  const again = await openInstalledPlugins(page);
  await expect(again.getByTestId('plugins-awaiting')).toHaveCount(0);
});
