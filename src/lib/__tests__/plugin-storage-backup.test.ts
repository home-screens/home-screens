import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWriteStream, promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { pipeline } from 'stream/promises';
import sharp from 'sharp';
import { pluginImageEntry } from '../backup-plugin-images';

let dir: string;
let cwd: () => string;
beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'hs-plugin-backup-')));
  cwd = process.cwd;
  process.cwd = () => dir;
  vi.resetModules();
  await fs.mkdir(path.join(dir, 'data/plugins/photos'), { recursive: true });
  await fs.writeFile(path.join(dir, 'data/plugins/photos/manifest.json'), JSON.stringify({ id: 'photos', permissions: ['storage'] }));
  await fs.writeFile(path.join(dir, 'data/plugins/installed.json'), JSON.stringify({ schemaVersion: 1, plugins: [{ id: 'photos', enabled: true, version: '1.0.0', moduleType: 'photos' }] }));
});
afterEach(async () => {
  process.cwd = cwd;
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

const webp = (background: string) => sharp({ create: { width: 8, height: 8, channels: 3, background } }).webp().toBuffer();

async function fill() {
  const storage = await import('../plugin-storage');
  await storage.writePluginData('photos', 'seen', ['a']);
  await storage.storePluginImage('photos', 'a', await webp('red'), { width: 8, height: 8 });
  return storage;
}

async function restore(section: unknown, archive?: string) {
  const { commitDataTransaction, withDataTransaction } = await import('../data-transaction');
  const storage = await import('../plugin-storage');
  const checked = storage.validatePluginStorageSection(section);
  if (typeof checked === 'string') throw new Error(checked);
  if (archive) {
    const { inspectRestoreArchive } = await import('../backup-archive');
    const { stagePluginImages } = await import('../plugin-image-restore');
    expect(await stagePluginImages(archive, (await inspectRestoreArchive(archive, 1e6))!.pluginImages, checked)).toBe(true);
  }
  await withDataTransaction(async () => commitDataTransaction({ kind: 'test', changes: await storage.planPluginStorageRestore(checked) }));
}

async function zip(bundle: unknown) {
  const { composeBackupArchive } = await import('../backup-archive');
  const { pluginImagesInBundle } = await import('../backup-plugin-images');
  const file = path.join(dir, 'backup.zip');
  await pipeline(composeBackupArchive(bundle, [], pluginImagesInBundle(bundle)), createWriteStream(file));
  return file;
}

describe('what plugins saved, in a backup', () => {
  it('is in every bundle, and comes back with its pictures on an empty hub', async () => {
    const storage = await fill();
    const { buildBackupBundle } = await import('../backup-compose');
    const bundle = JSON.parse(JSON.stringify(await buildBackupBundle()));
    const file = await zip(bundle);
    const image = (await storage.listPluginImages('photos')).a;
    await storage.clearPluginStorage('photos');
    await restore(bundle.pluginStorage, file);
    expect((await storage.readPluginData('photos', 'seen'))?.value).toEqual(['a']);
    expect(await storage.listPluginImages('photos')).toEqual({ a: image });
    await fs.access(storage.pluginImageFile('photos', image.hash)!);
  });

  it('does not list a picture whose file did not come along', async () => {
    const storage = await fill();
    const section = await storage.readPluginStorageBackup();
    await storage.clearPluginStorage('photos');
    await restore(section);
    expect((await storage.readPluginData('photos', 'seen'))?.value).toEqual(['a']);
    expect(await storage.listPluginImages('photos')).toEqual({});
  });

  it('puts the data back as it was and never takes a newer picture away', async () => {
    const storage = await fill();
    const section = await storage.readPluginStorageBackup();
    await storage.writePluginData('photos', 'later', 1);
    await storage.storePluginImage('photos', 'b', await webp('blue'), { width: 8, height: 8 });
    await restore(section);
    expect((await storage.listPluginData('photos', '')).map((e) => e.key)).toEqual(['seen']);
    expect(Object.keys(await storage.listPluginImages('photos')).sort()).toEqual(['a', 'b']);
  });

  it('keeps data for a plugin that is not installed yet', async () => {
    const storage = await import('../plugin-storage');
    await restore({ plugins: { later: { entries: { n: 1 }, images: {} } } });
    expect((await storage.readPluginData('later', 'n'))?.value).toBe(1);
  });

  it('leaves out a picture that is not what its name says', async () => {
    const storage = await fill();
    const bundle = { pluginStorage: await storage.readPluginStorageBackup() };
    await fs.writeFile(storage.pluginImageFile('photos', (await storage.listPluginImages('photos')).a.hash)!, '<html>');
    const file = await zip(bundle);
    await storage.clearPluginStorage('photos');
    await restore(bundle.pluginStorage, file);
    expect(await storage.listPluginImages('photos')).toEqual({});
  });

  it('leaves a plugin whose file is damaged out, not the whole backup', async () => {
    const storage = await fill();
    await fs.mkdir(path.join(dir, 'data/plugin-data/broken'), { recursive: true });
    await fs.writeFile(path.join(dir, 'data/plugin-data/broken/data.json'), '{');
    expect(Object.keys((await storage.readPluginStorageBackup())!.plugins)).toEqual(['photos']);
  });

  it('refuses a section that is not ours', async () => {
    const { validatePluginStorageSection } = await import('../plugin-storage');
    for (const bad of [null, {}, { plugins: { '../x': { entries: {}, images: {} } } }, { plugins: { a: { entries: { 'b d': 1 }, images: {} } } }, { plugins: { a: { entries: {}, images: { k: { hash: '../../etc' } } } } }]) {
      expect(typeof validatePluginStorageSection(bad)).toBe('string');
    }
  });

  it('takes only exact names out of a zip', () => {
    const hash = 'a'.repeat(64);
    expect(pluginImageEntry(`plugin-images/photos/${hash}.webp`)).toEqual({ pluginId: 'photos', hash });
    for (const name of [`plugin-images/../${hash}.webp`, `plugin-images/photos/x/${hash}.webp`, 'plugin-images/photos/a.webp', `plugin-images/photos/${hash}.html`, `pictures/photos/${hash}.webp`]) {
      expect(pluginImageEntry(name)).toBeNull();
    }
  });

  it('counts as a change to the household since the last copy', async () => {
    const storage = await fill();
    const before = await storage.pluginStorageSignature();
    await storage.writePluginData('photos', 'seen', ['a', 'b']);
    expect(await storage.pluginStorageSignature()).not.toBe(before);
  });
});
