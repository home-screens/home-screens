import { describe, it, expect, beforeEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';

// Auth is the only stub; the stores, the tar calls and the plugin checks all
// run for real against the per-worker sandbox `data/`.
vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

import { GET, POST } from '@/app/api/backup/route';
import { PATCH as PATCH_PLUGIN } from '@/app/api/plugins/install/route';
import { writeConfig } from '@/lib/config';
import { getInstalledPlugins, installPluginFromFile, packPluginFolder, setPluginSettings } from '@/lib/plugins';
import { archiveTextBytes, collectPluginBackup, parsePluginBackup, pluginBackupSummary, type PluginBackupSection } from '@/lib/backup-plugins';
import { pluginsLeftOut } from '@/lib/plugin-backup';
import { MAX_PLUGIN_TARBALL_BYTES } from '@/lib/plugin-limits';
import { GET as GET_SUMMARY } from '@/app/api/backup/plugins/route';
import { getLatestSchemaVersion } from '@/lib/migrations';
import { seedDataFile } from '@/test-utils';
import type { ScreenConfiguration } from '@/types/config';

const pluginsRoot = () => path.join(process.cwd(), 'data', 'plugins');

function manifest(id: string, version = '1.0.0') {
  return {
    id,
    name: `${id} name`,
    version,
    description: 'A test plugin',
    author: 'Test',
    license: 'MIT',
    minAppVersion: '0.1.0',
    moduleType: id,
    category: 'general',
    icon: 'puzzle',
    defaultConfig: {},
    defaultSize: { w: 300, h: 200 },
    exports: { component: 'default' },
    settingsSchema: { type: 'object', properties: { host: { type: 'string' } } },
  };
}

/** A plugin folder as an install leaves it, written straight to disk and listed. */
async function install(id: string, version = '1.0.0', bundle = `// ${id} ${version}`): Promise<void> {
  const src = path.join(process.cwd(), 'data', `.src-${id}`, id);
  await fs.mkdir(path.join(src, 'dist'), { recursive: true });
  await fs.writeFile(path.join(src, 'manifest.json'), JSON.stringify(manifest(id, version)));
  await fs.writeFile(path.join(src, 'dist', 'bundle.js'), bundle);
  const { execFileSync } = await import('node:child_process');
  const tarball = path.join(process.cwd(), 'data', `.src-${id}.tar.gz`);
  execFileSync('tar', ['-czf', tarball, '-C', path.dirname(src), id]);
  await installPluginFromFile(await fs.readFile(tarball));
  await fs.rm(path.dirname(src), { recursive: true, force: true });
  await fs.rm(tarball, { force: true });
}

function configWith(...moduleTypes: string[]): ScreenConfiguration {
  return {
    version: getLatestSchemaVersion(),
    screens: [{
      id: 'default',
      name: 'Screen 1',
      modules: moduleTypes.map((type, i) => ({
        id: `m${i}`, type: `plugin:${type}`, position: { x: 0, y: 0 }, size: { w: 100, h: 100 }, zIndex: 1, config: {}, style: {},
      })),
    }],
    settings: { rotationIntervalMs: 30000, displayWidth: 1080, displayHeight: 1920 },
  } as unknown as ScreenConfiguration;
}

async function backup(): Promise<Record<string, unknown>> {
  return (await GET(new NextRequest('http://localhost/api/backup'))).json();
}

async function restore(bundle: unknown) {
  const res = await POST(new NextRequest('http://localhost/api/backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(bundle),
  }));
  return { status: res.status, body: await res.json() };
}

/** A new hub: nothing installed, as after a card is swapped. */
async function wipePlugins(): Promise<void> {
  await fs.rm(pluginsRoot(), { recursive: true, force: true });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await wipePlugins();
  await writeConfig(configWith());
  await seedDataFile('data/chores.json', { chores: [] });
  await seedDataFile('data/family.json', { members: [], migrated: true });
});

describe('plugins in a backup', () => {
  it('carries every installed plugin with its files and settings', async () => {
    await install('radar');
    await setPluginSettings('radar', { host: 'radar.local' });
    const bundle = await backup();
    const section = bundle.plugins as PluginBackupSection;
    expect(section.plugins).toHaveLength(1);
    expect(section.plugins[0]).toMatchObject({
      id: 'radar', name: 'radar name', version: '1.0.0', moduleType: 'radar', enabled: true, source: 'external', settings: { host: 'radar.local' },
    });
    expect(section.plugins[0].archive!.length).toBeGreaterThan(20);
  });

  it('has no plugins section when nothing is installed', async () => {
    expect((await backup()).plugins).toBeUndefined();
  });

  it('puts the plugins back on a hub that has none, with their settings', async () => {
    await install('radar', '1.2.0', '// the exact build');
    await setPluginSettings('radar', { host: 'radar.local' });
    await writeConfig(configWith('radar'));
    const bundle = await backup();
    await wipePlugins();

    const { status, body } = await restore(bundle);
    expect(status).toBe(200);
    expect(body.plugins).toEqual({ restored: 1, awaiting: [] });
    const installed = await getInstalledPlugins();
    expect(installed.plugins).toHaveLength(1);
    expect(installed.plugins[0]).toMatchObject({ id: 'radar', version: '1.2.0', enabled: true, source: 'external', settings: { host: 'radar.local' } });
    expect(installed.awaiting).toBeUndefined();
    expect(await fs.readFile(path.join(pluginsRoot(), 'radar', 'dist', 'bundle.js'), 'utf8')).toBe('// the exact build');
    // Nothing left behind from the staging.
    expect((await fs.readdir(pluginsRoot())).filter((name) => name.startsWith('.tmp'))).toEqual([]);
  });

  it('brings back the backup\'s version over a different one, and leaves other plugins alone', async () => {
    await install('radar', '1.0.0', '// old');
    const bundle = await backup();
    await install('radar', '2.0.0', '// new');
    await install('clock');

    const { body } = await restore(bundle);
    expect(body.plugins.restored).toBe(1);
    const installed = await getInstalledPlugins();
    expect(installed.plugins.find((p) => p.id === 'radar')).toMatchObject({ version: '1.0.0' });
    expect(installed.plugins.find((p) => p.id === 'radar')?.previousVersion).toBeUndefined();
    expect(installed.plugins.find((p) => p.id === 'clock')).toBeTruthy();
    expect(await fs.readFile(path.join(pluginsRoot(), 'radar', 'dist', 'bundle.js'), 'utf8')).toBe('// old');
  });

  it('lists a plugin whose files are not in the backup as one to install again', async () => {
    await install('radar');
    await setPluginSettings('radar', { host: 'radar.local' });
    await writeConfig(configWith('radar'));
    const bundle = await backup();
    for (const plugin of (bundle.plugins as PluginBackupSection).plugins) delete plugin.archive;
    await wipePlugins();

    const { body } = await restore(bundle);
    expect(body.plugins).toEqual({ restored: 0, awaiting: [{ moduleType: 'radar', name: 'radar name' }] });
    const installed = await getInstalledPlugins();
    expect(installed.plugins).toEqual([]);
    expect(installed.awaiting).toEqual([
      { moduleType: 'radar', id: 'radar', name: 'radar name', version: '1.0.0', source: 'external', settings: { host: 'radar.local' } },
    ]);

    // Installing it clears the row and hands over the settings the backup saved.
    await install('radar');
    const after = await getInstalledPlugins();
    expect(after.awaiting).toBeUndefined();
    expect(after.plugins[0].settings).toEqual({ host: 'radar.local' });
  });

  it('keeps the hub\'s newer copy when the backup has no files, marked as an update from the backup\'s version', async () => {
    await install('radar', '1.0.0');
    const bundle = await backup();
    for (const plugin of (bundle.plugins as PluginBackupSection).plugins) delete plugin.archive;
    await install('radar', '2.0.0');

    await restore(bundle);
    const radar = (await getInstalledPlugins()).plugins[0];
    expect(radar).toMatchObject({ version: '2.0.0', previousVersion: '1.0.0' });
  });

  it('names the plugin cards of an older backup that listed no plugins', async () => {
    const { body } = await restore({ _type: 'home-screens-backup', _version: 2, config: configWith('garmin', 'garmin', 'radar') });
    expect(body.plugins.awaiting).toEqual([{ moduleType: 'garmin' }, { moduleType: 'radar' }]);
    expect((await getInstalledPlugins()).awaiting).toEqual([{ moduleType: 'garmin' }, { moduleType: 'radar' }]);

    const res = await PATCH_PLUGIN(new NextRequest('http://localhost/api/plugins/install', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ forgetAwaiting: 'garmin' }),
    }));
    expect(res.status).toBe(200);
    expect((await getInstalledPlugins()).awaiting).toEqual([{ moduleType: 'radar' }]);
  });

  it('restores everything else when a plugin\'s files are damaged, and lists that plugin', async () => {
    await install('radar');
    await writeConfig(configWith('radar'));
    const bundle = await backup();
    (bundle.plugins as PluginBackupSection).plugins[0].archive = Buffer.from('not a tarball').toString('base64');
    await wipePlugins();

    const { status, body } = await restore(bundle);
    expect(status).toBe(200);
    expect(body.restored.config).toBe(true);
    expect(body.plugins).toEqual({ restored: 0, awaiting: [{ moduleType: 'radar', name: 'radar name' }] });
    expect((await fs.readdir(pluginsRoot())).filter((name) => name.startsWith('.tmp'))).toEqual([]);
  });

  it('refuses files that hold a different plugin than the entry names', async () => {
    await install('radar');
    await install('clock');
    const bundle = await backup();
    const [radar, clock] = (bundle.plugins as PluginBackupSection).plugins;
    radar.archive = clock.archive;
    delete clock.archive;
    await wipePlugins();

    const { body } = await restore(bundle);
    expect(body.plugins.restored).toBe(0);
    expect((await getInstalledPlugins()).plugins).toEqual([]);
  });

  it('refuses a plugins section that is not a list', async () => {
    const { status } = await restore({ _type: 'home-screens-backup', _version: 2, config: configWith(), plugins: { plugins: 'radar' } });
    expect(status).toBe(400);
  });
});

describe('parsePluginBackup', () => {
  it('drops entries with an id that could leave the plugins folder', () => {
    const entries = parsePluginBackup({ plugins: [
      { id: '../etc', version: '1.0.0', moduleType: 'x' },
      { id: 'ok', version: '1.0.0', moduleType: 'ok' },
      { id: 'ok', version: '2.0.0', moduleType: 'ok' },
      'nonsense',
    ] });
    expect(entries).toEqual([{ id: 'ok', name: 'ok', version: '1.0.0', moduleType: 'ok', enabled: true }]);
  });
});

describe('packPluginFolder', () => {
  it('answers null for a folder that is not a whole plugin, or one past the cap', async () => {
    await fs.mkdir(path.join(pluginsRoot(), 'dev-only'), { recursive: true });
    await fs.writeFile(path.join(pluginsRoot(), 'dev-only', 'manifest.json'), JSON.stringify(manifest('dev-only')));
    expect(await packPluginFolder('dev-only', MAX_PLUGIN_TARBALL_BYTES)).toBeNull();
    await install('radar');
    expect(await packPluginFolder('radar', 16)).toBeNull();
    expect(await packPluginFolder('radar', MAX_PLUGIN_TARBALL_BYTES)).toBeInstanceOf(Buffer);
  });
});

describe('room for the plugins', () => {
  it('backs up a plugin far bigger than a usual one, whole', async () => {
    // 6 MB that does not compress: past the old 5 MB line, well inside what an install accepts.
    const { randomBytes } = await import('node:crypto');
    await install('radar', '1.0.0', randomBytes(6 * 1024 * 1024).toString('base64'));
    const bundle = await backup();
    expect(pluginsLeftOut(bundle)).toEqual([]);
    await wipePlugins();
    const { body } = await restore(bundle);
    expect(body.plugins).toEqual({ restored: 1, awaiting: [] });
  }, 30_000);

  it('lists a plugin without its files when the bundle has no room left, small ones first', async () => {
    const { randomBytes } = await import('node:crypto');
    await install('big', '1.0.0', randomBytes(300_000).toString('hex'));
    await install('small');
    const all = await collectPluginBackup();
    const small = all!.plugins.find((p) => p.id === 'small')!;
    const section = await collectPluginBackup({ budgetBytes: archiveTextBytes(Buffer.from(small.archive!, 'base64').length) + 16 });
    expect(section!.plugins.map((p) => [p.id, !!p.archive])).toEqual([['big', false], ['small', true]]);
    expect(pluginsLeftOut({ plugins: section })).toEqual(['big name']);
  });

  it('answers how many plugins a backup carries and their size', async () => {
    expect(await pluginBackupSummary()).toEqual({ count: 0, bytes: 0 });
    await install('radar', '1.0.0', 'x'.repeat(5000));
    const res = await GET_SUMMARY(new NextRequest('http://localhost/api/backup/plugins'));
    const summary = await res.json();
    expect(summary.count).toBe(1);
    expect(summary.bytes).toBeGreaterThan(5000);
  });
});
