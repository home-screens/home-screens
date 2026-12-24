import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { contentRevision } from './content-revision';
import { getDataRoot, withDataTransaction, type TransactionChange } from './data-transaction';
import { fileEtag } from './file-etag';
import { fileSignature } from './file-signature';
import { createJsonStore } from './json-store';
import { logger } from './logger';
import { isRecord } from './member-references/contract';
import { PLUGIN_ID_PATTERN } from './plugin-id';
import { getPluginManifest, sanitizePluginId } from './plugin-utils';
import { getInstalledPlugins } from './plugins';
import {
  IMAGE_HASH_RE,
  PLUGIN_STORAGE_LIMITS,
  dataBytes,
  dataEntriesProblem,
  imageBytes,
  imagesProblem,
  pluginStorageError,
  type PluginDataFile,
  type PluginImagesFile,
  type StoredPluginImage,
} from './plugin-storage-rules';
import type { PluginManifest } from '@/types/plugins';

/**
 * What plugins keep on the hub.
 *
 *   data/plugin-data/<pluginId>/data.json          the plugin's own facts
 *   data/plugin-data/<pluginId>/images.json        its pictures, by key
 *   data/plugin-data/<pluginId>/images/<hash>.webp
 *
 * Outside `data/plugins/`, which an update replaces whole. Both lists go
 * through the data transaction. A picture file is written before the list
 * names it and never changed, so a failed write leaves at most an unnamed
 * file, which `sweepPluginImages` removes.
 */

const log = logger('plugin-storage');

const PLUGIN_DATA_DIR = 'data/plugin-data';

const dataPath = (pluginId: string) => `${PLUGIN_DATA_DIR}/${sanitizePluginId(pluginId)}/data.json`;
const imagesPath = (pluginId: string) => `${PLUGIN_DATA_DIR}/${sanitizePluginId(pluginId)}/images.json`;

function makeStores(pluginId: string) {
  return {
    data: createJsonStore<PluginDataFile>({ path: dataPath(pluginId), defaultValue: { version: 1, entries: {} }, errorHandling: 'throw-corrupt' }),
    images: createJsonStore<PluginImagesFile>({ path: imagesPath(pluginId), defaultValue: { version: 1, images: {} }, errorHandling: 'throw-corrupt' }),
  };
}

const stores = new Map<string, ReturnType<typeof makeStores>>();

function storesFor(pluginId: string) {
  const safeId = sanitizePluginId(pluginId);
  let found = stores.get(safeId);
  if (!found) stores.set(safeId, found = makeStores(safeId));
  return found;
}

/** The file's entries. One that is not in our shape is refused, never read as empty: the next save would replace it. */
function entriesOf(file: PluginDataFile): Record<string, unknown> {
  if (!isRecord(file) || !isRecord(file.entries)) throw new Error('The saved plugin data cannot be read.');
  return file.entries;
}

function imagesOf(file: PluginImagesFile): Record<string, StoredPluginImage> {
  if (!isRecord(file) || imagesProblem(file.images)) throw new Error('The saved plugin picture list cannot be read.');
  return file.images;
}

/** The manifest of an installed, switched on plugin that declares `storage`, or a refusal. */
export async function requireStoragePlugin(pluginId: string): Promise<PluginManifest> {
  const listed = PLUGIN_ID_PATTERN.test(pluginId)
    && (await getInstalledPlugins()).plugins.some((plugin) => plugin.id === pluginId && plugin.enabled);
  const manifest = listed ? await getPluginManifest(pluginId) : null;
  if (!manifest) throw pluginStorageError('not-installed', 'Plugin not installed or not enabled');
  if (!manifest.permissions?.includes('storage')) {
    throw pluginStorageError('no-permission', 'Saving on the hub needs the "storage" permission in the plugin\'s manifest');
  }
  return manifest;
}

// ── Data ─────────────────────────────────────────────────────────────

export interface PluginDataEntry {
  value: unknown;
  /** Names this value. Quoted back as `ifRevision`, a save goes through only while the value is still this one. */
  revision: string;
}

const entryOf = (value: unknown): PluginDataEntry => ({ value, revision: contentRevision(value) });
const valueAt = (entries: Record<string, unknown>, key: string): PluginDataEntry | null => (Object.hasOwn(entries, key) ? entryOf(entries[key]) : null);

export function pluginDataEtag(pluginId: string, asked: string): Promise<string> {
  return fileEtag([dataPath(pluginId)], asked);
}

export async function readPluginData(pluginId: string, key: string): Promise<PluginDataEntry | null> {
  return valueAt(entriesOf(await storesFor(pluginId).data.read()), key);
}

export async function listPluginData(pluginId: string, prefix: string): Promise<Array<PluginDataEntry & { key: string }>> {
  return Object.entries(entriesOf(await storesFor(pluginId).data.read()))
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]) => ({ key, ...entryOf(value) }));
}

/**
 * Save one value. `ifRevision` names the value the caller read (null for
 * "there was none"); when another display has saved a different one since,
 * nothing is written and the refusal carries the value that is there now.
 * `beforeChange` runs only when the value is a different one, and stops the
 * save by throwing.
 */
export function writePluginData(pluginId: string, key: string, value: unknown, ifRevision?: string | null, beforeChange?: () => void): Promise<PluginDataEntry> {
  return withDataTransaction(async () => {
    // Again under the lock: an uninstall may have finished while this waited.
    await requireStoragePlugin(pluginId);
    const next = entryOf(value);
    await storesFor(pluginId).data.updateAtomic((file) => {
      const entries = entriesOf(file);
      const current = valueAt(entries, key);
      if (ifRevision !== undefined && (current?.revision ?? null) !== ifRevision) {
        throw pluginStorageError('conflict', 'Another display saved a different value first', { current });
      }
      // The same value again costs the SD card nothing.
      if (current?.revision === next.revision) return file;
      beforeChange?.();
      const changed = { ...entries, [key]: value };
      const problem = dataEntriesProblem(changed);
      if (problem) throw pluginStorageError('full', problem);
      return { version: 1, entries: changed };
    });
    return next;
  });
}

/** Remove one value. `beforeChange` runs only when there is one, and stops the removal by throwing. */
export function removePluginData(pluginId: string, key: string, beforeChange?: () => void): Promise<void> {
  return withDataTransaction(async () => {
    await requireStoragePlugin(pluginId);
    await storesFor(pluginId).data.updateAtomic((file) => {
      const entries = entriesOf(file);
      if (!Object.hasOwn(entries, key)) return file;
      beforeChange?.();
      const { [key]: _removed, ...rest } = entries;
      return { version: 1, entries: rest };
    });
  });
}

// ── Picture files ────────────────────────────────────────────────────

function pluginRoot(pluginId: string): string {
  return path.join(getDataRoot(), PLUGIN_DATA_DIR, sanitizePluginId(pluginId));
}

/** Where a stored picture is, or null for a hash or plugin id that is not one of ours. */
export function pluginImageFile(pluginId: string, hash: string): string | null {
  if (!IMAGE_HASH_RE.test(hash) || !PLUGIN_ID_PATTERN.test(pluginId)) return null;
  return path.join(pluginRoot(pluginId), 'images', `${hash}.webp`);
}

export const pluginImageHash = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

async function exists(file: string | null): Promise<boolean> {
  if (!file) return false;
  return fs.access(file).then(() => true, () => false);
}

/** Write one picture durably under its hash. One already there holds the same bytes. */
export async function writePluginImageFile(pluginId: string, hash: string, data: Uint8Array): Promise<void> {
  const target = pluginImageFile(pluginId, hash);
  if (!target) throw new Error('Invalid picture');
  if (await exists(target)) return;
  const dir = path.dirname(target);
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  try {
    const handle = await fs.open(tmp, 'wx', 0o644);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, target);
  } catch (error) {
    await fs.unlink(tmp).catch(() => {});
    throw error;
  }
  const folder = await fs.open(dir, 'r');
  try { await folder.sync(); } finally { await folder.close(); }
}

// ── Pictures ─────────────────────────────────────────────────────────

export async function listPluginImages(pluginId: string): Promise<Record<string, StoredPluginImage>> {
  return imagesOf(await storesFor(pluginId).images.read());
}

async function allImageBytes(): Promise<number> {
  let total = 0;
  for (const id of await pluginsWithStorage()) {
    total += imageBytes(await listPluginImages(id).catch(() => ({})));
  }
  return total;
}

/** Put a converted picture under `key`, in place of whatever was there. */
export async function storePluginImage(pluginId: string, key: string, data: Uint8Array, size: { width: number; height: number }): Promise<StoredPluginImage> {
  const image: StoredPluginImage = { hash: pluginImageHash(data), ...size, bytes: data.length, savedAt: new Date().toISOString() };
  const replaced = await withDataTransaction(async () => {
    await requireStoragePlugin(pluginId);
    const store = storesFor(pluginId).images;
    const current = imagesOf(await store.read());
    const next = { ...current, [key]: image };
    const { images, imageBytes: ownLimit, allImageBytes: sharedLimit } = PLUGIN_STORAGE_LIMITS;
    if (Object.keys(next).length > images) throw pluginStorageError('full', `A plugin can keep ${images} pictures.`);
    const own = imageBytes(next);
    if (own > ownLimit) throw pluginStorageError('full', 'This plugin\'s pictures are using all of their space.');
    if (await allImageBytes() - imageBytes(current) + own > sharedLimit) {
      throw pluginStorageError('full', 'Plugin pictures are using all of the space they share.');
    }
    await writePluginImageFile(pluginId, image.hash, data);
    await store.write({ version: 1, images: next });
    return Object.hasOwn(current, key);
  });
  if (replaced) await sweepPluginImages(pluginId);
  return image;
}

export async function removePluginImage(pluginId: string, key: string): Promise<void> {
  await withDataTransaction(async () => {
    await requireStoragePlugin(pluginId);
    await storesFor(pluginId).images.updateAtomic((file) => {
      const images = imagesOf(file);
      if (!Object.hasOwn(images, key)) return file;
      const { [key]: _removed, ...rest } = images;
      return { version: 1, images: rest };
    });
    await sweepPluginImages(pluginId);
  });
}

/**
 * Remove every picture file the list no longer names, plus temp files a crash
 * left behind. Inside the transaction, so no save can be between writing its
 * file and naming it. A list that cannot be read removes nothing.
 */
export function sweepPluginImages(pluginId: string): Promise<void> {
  return withDataTransaction(async () => {
    const dir = path.join(pluginRoot(pluginId), 'images');
    const names = await fs.readdir(dir).catch(() => [] as string[]);
    if (names.length === 0) return;
    const keep = new Set(Object.values(await listPluginImages(pluginId)).map((image) => `${image.hash}.webp`));
    await Promise.all(names.filter((name) => !keep.has(name)).map((name) => fs.unlink(path.join(dir, name)).catch(() => {})));
  });
}

export async function sweepAllPluginImages(): Promise<void> {
  for (const id of await pluginsWithStorage()) {
    await sweepPluginImages(id).catch((error) => log.warn(`Could not tidy the pictures of ${id}`, error));
  }
}

// ── What is kept, and letting it go ──────────────────────────────────

/** Every plugin with something kept here, installed or not. */
async function pluginsWithStorage(): Promise<string[]> {
  const entries = await fs.readdir(path.join(getDataRoot(), PLUGIN_DATA_DIR), { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && PLUGIN_ID_PATTERN.test(entry.name)).map((entry) => entry.name).sort();
}

export interface PluginStorageUsage {
  /** Values the plugin has saved. */
  entries: number;
  images: number;
  imageBytes: number;
  /** Data and pictures together. */
  bytes: number;
}

async function usageOf(pluginId: string): Promise<PluginStorageUsage> {
  const { data, images } = storesFor(pluginId);
  const entries = entriesOf(await data.read());
  const pictures = imagesOf(await images.read());
  const count = Object.keys(entries).length;
  const pictureBytes = imageBytes(pictures);
  return {
    entries: count,
    images: Object.keys(pictures).length,
    imageBytes: pictureBytes,
    bytes: (count > 0 ? dataBytes(entries) : 0) + pictureBytes,
  };
}

/**
 * What each plugin keeps, for the plugin manager. A plugin with nothing is
 * left out. One whose files cannot be read is listed with what its folder
 * takes, so it can still be cleared.
 */
export async function pluginStorageUsage(): Promise<Record<string, PluginStorageUsage>> {
  const all: Record<string, PluginStorageUsage> = {};
  for (const id of await pluginsWithStorage()) {
    const usage = await usageOf(id).catch(async () => {
      const files = [dataPath(id), imagesPath(id)].map((file) => fs.stat(path.join(getDataRoot(), file)).then((stat) => stat.size, () => 0));
      return { entries: 0, images: 0, imageBytes: 0, bytes: (await Promise.all(files)).reduce((sum, bytes) => sum + bytes, 0) };
    });
    if (usage.bytes > 0) all[id] = usage;
  }
  return all;
}

export async function hasPluginStorage(pluginId: string): Promise<boolean> {
  return PLUGIN_ID_PATTERN.test(pluginId) && Object.hasOwn(await pluginStorageUsage(), pluginId);
}

/** Everything the plugin kept: for an uninstall, and for "Clear saved data". */
export function clearPluginStorage(pluginId: string): Promise<void> {
  return withDataTransaction(async () => {
    const { data, images } = storesFor(pluginId);
    await data.remove();
    await images.remove();
    await fs.rm(pluginRoot(pluginId), { recursive: true, force: true });
  });
}

/** Where every plugin's lists stand on disk, for telling whether a backup still holds them. */
export async function pluginStorageSignature(): Promise<string> {
  const ids = await pluginsWithStorage();
  const parts = await Promise.all(ids.map(async (id) => `${id}:${await fileSignature(dataPath(id))}:${await fileSignature(imagesPath(id))}`));
  return parts.join(',');
}

// ── Backups ──────────────────────────────────────────────────────────

export interface PluginStorageBackup {
  plugins: Record<string, { entries: Record<string, unknown>; images: Record<string, StoredPluginImage> }>;
}

/**
 * The section every backup carries, or null when no plugin keeps anything.
 * The pictures are named here and travel as files in a backup made with
 * pictures. A plugin whose files cannot be read is left out, so it never
 * costs the family the rest of the backup.
 */
export function readPluginStorageBackup(): Promise<PluginStorageBackup | null> {
  return withDataTransaction(async () => {
    const plugins: PluginStorageBackup['plugins'] = {};
    for (const id of await pluginsWithStorage()) {
      try {
        const entries = entriesOf(await storesFor(id).data.read());
        const images = await listPluginImages(id);
        if (Object.keys(entries).length > 0 || Object.keys(images).length > 0) plugins[id] = { entries, images };
      } catch (error) {
        log.warn(`Left what ${id} saved out of the backup: it cannot be read`, error);
      }
    }
    return Object.keys(plugins).length > 0 ? { plugins } : null;
  });
}

/** Check a backup's section without writing anything. A bad one returns a message. */
export function validatePluginStorageSection(raw: unknown): PluginStorageBackup | string {
  if (!isRecord(raw) || !isRecord(raw.plugins)) return 'The plugin data in this backup cannot be read.';
  const plugins: PluginStorageBackup['plugins'] = {};
  for (const [id, saved] of Object.entries(raw.plugins)) {
    if (!PLUGIN_ID_PATTERN.test(id) || id === '__proto__' || !isRecord(saved)) return 'The plugin data in this backup cannot be read.';
    const problem = dataEntriesProblem(saved.entries) ?? imagesProblem(saved.images);
    if (problem) return `The plugin data in this backup cannot be read: ${problem}`;
    plugins[id] = { entries: saved.entries as Record<string, unknown>, images: saved.images as Record<string, StoredPluginImage> };
  }
  return { plugins };
}

/**
 * The file changes a restore makes, for its own transaction. Each plugin the
 * backup names gets its data as it was; other plugins are left alone. The
 * backup's pictures are added to the hub's, and one is only listed when its
 * file is here: a backup without pictures names files it does not carry.
 */
export async function planPluginStorageRestore(backup: PluginStorageBackup): Promise<TransactionChange[]> {
  const changes: TransactionChange[] = [];
  for (const [id, saved] of Object.entries(backup.plugins)) {
    const { data, images } = storesFor(id);
    const plannedData = await data.planUpdate(() => ({ version: 1, entries: saved.entries }));
    if (plannedData.change) changes.push(plannedData.change);
    const here: Record<string, StoredPluginImage> = {};
    for (const [key, image] of Object.entries(saved.images)) {
      if (await exists(pluginImageFile(id, image.hash))) here[key] = image;
    }
    if (Object.keys(here).length === 0) continue;
    const plannedImages = await images.planUpdate((file) => ({ version: 1, images: { ...imagesOf(file), ...here } }));
    if (plannedImages.change) changes.push(plannedImages.change);
  }
  return changes;
}
