/**
 * The plugins in a backup.
 *
 * Every backup lists the installed plugins (which one, which version, where
 * it came from, on or off, its settings) and carries each one's files, so a
 * new hub gets the same plugins back without the plugin list, a download
 * link that may have died, or a file someone has to find again. The files
 * travel inside the bundle the way the family's icons do, as base64: a
 * plugin is a few hundred kilobytes, and a JSON backup then holds them as
 * well as a zip does. `plugin-backup.ts` is the half the browser reads.
 *
 * A plugin's saved keys and sign-ins are not here. They are in the
 * `credentials` section, and only when the family chose to include it.
 */
import { promises as fs } from 'fs';
import { getInstalledPlugins, getPluginBundlePath, packPluginFolder, type PluginRestoreEntry } from './plugins';
import path from 'path';
import { getPluginManifest, pluginDir } from './plugin-utils';
import { MAX_PLUGIN_TARBALL_BYTES } from './plugin-limits';
import { PLUGIN_ID_PATTERN } from './plugin-id';
import { isRecord } from './member-references/contract';

/**
 * Room kept free in a bundle beside the plugins, for the JSON around them
 * and the wrapper the zip route posts the bundle in.
 */
export const PLUGIN_BACKUP_MARGIN_BYTES = 1024 * 1024;
/** More plugins than any household installs; a longer list is not one we wrote. */
const MAX_PLUGIN_BACKUP_ENTRIES = 200;

/** What `bytes` of packed files take up once they are base64 text in the bundle. */
export function archiveTextBytes(bytes: number): number {
  return Math.ceil(bytes / 3) * 4;
}

export interface PluginBackupEntry extends PluginRestoreEntry {
  /** The plugin's folder, gzipped and base64. Absent when it was too big or could not be read. */
  archive?: string;
}

export interface PluginBackupSection {
  plugins: PluginBackupEntry[];
}

/**
 * The section for an export, or null when no plugin is installed. A dev
 * registration (a manifest with no bundle) is not an install and is left
 * out.
 *
 * Anything an install would accept is backed up: the only limit on one
 * plugin is the install's own. `budgetBytes` is the room the bundle has left
 * before a restore would refuse it as too big; a plugin whose files do not
 * fit in it is still listed, without them, and the caller tells the family.
 * The small ones go in first, so one huge plugin never costs the rest.
 */
export async function collectPluginBackup({ budgetBytes = Infinity }: { budgetBytes?: number } = {}): Promise<PluginBackupSection | null> {
  const installed = await getInstalledPlugins();
  const plugins: PluginBackupEntry[] = [];
  const packed: { entry: PluginBackupEntry; archive: Buffer }[] = [];
  for (const plugin of installed.plugins) {
    const manifest = await getPluginManifest(plugin.id);
    if (!manifest) continue;
    try {
      await fs.access(getPluginBundlePath(plugin.id));
    } catch {
      continue;
    }
    const entry: PluginBackupEntry = {
      id: plugin.id,
      name: manifest.name || plugin.id,
      version: plugin.version,
      moduleType: plugin.moduleType,
      enabled: plugin.enabled,
      ...(plugin.source === 'external' ? { source: 'external' as const } : {}),
      ...(plugin.channel === 'beta' ? { channel: 'beta' as const } : {}),
      ...(plugin.externalUrl ? { externalUrl: plugin.externalUrl } : {}),
      ...(plugin.settings ? { settings: plugin.settings } : {}),
    };
    plugins.push(entry);
    const archive = await packPluginFolder(plugin.id, MAX_PLUGIN_TARBALL_BYTES);
    if (archive) packed.push({ entry, archive });
  }
  let left = budgetBytes;
  for (const { entry, archive } of packed.sort((a, b) => a.archive.length - b.archive.length)) {
    const cost = archiveTextBytes(archive.length);
    if (cost > left) continue;
    left -= cost;
    entry.archive = archive.toString('base64');
  }
  return plugins.length > 0 ? { plugins } : null;
}

/** How many plugins a backup carries and how much room their folders take, for the backup page. */
export async function pluginBackupSummary(): Promise<{ count: number; bytes: number }> {
  const installed = await getInstalledPlugins();
  let count = 0;
  let bytes = 0;
  for (const plugin of installed.plugins) {
    try {
      await fs.access(getPluginBundlePath(plugin.id));
    } catch {
      continue;
    }
    count += 1;
    bytes += await folderBytes(pluginDir(plugin.id));
  }
  return { count, bytes };
}

async function folderBytes(dir: string): Promise<number> {
  let total = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(full);
    else if (entry.isFile()) total += (await fs.stat(full).catch(() => null))?.size ?? 0;
  }
  return total;
}

/**
 * A backup's `plugins` section, checked: the entries a restore may act on,
 * or the sentence for a section that is not one of ours. An entry that is
 * malformed on its own is dropped rather than failing the restore; the
 * family should get their screens back even from a file someone edited.
 */
export function parsePluginBackup(raw: unknown): PluginBackupEntry[] | string {
  if (!isRecord(raw) || !Array.isArray(raw.plugins)) return 'The plugins in this backup cannot be read.';
  if (raw.plugins.length > MAX_PLUGIN_BACKUP_ENTRIES) return 'The plugins in this backup cannot be read.';
  const entries: PluginBackupEntry[] = [];
  const seen = new Set<string>();
  for (const item of raw.plugins as unknown[]) {
    if (!isRecord(item)) continue;
    const { id, name, version, moduleType, enabled, source, channel, externalUrl, settings, archive } = item;
    if (typeof id !== 'string' || !PLUGIN_ID_PATTERN.test(id) || seen.has(id)) continue;
    if (typeof version !== 'string' || typeof moduleType !== 'string' || !moduleType) continue;
    seen.add(id);
    entries.push({
      id,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : id,
      version,
      moduleType,
      enabled: enabled !== false,
      ...(source === 'external' ? { source: 'external' as const } : {}),
      ...(channel === 'beta' ? { channel: 'beta' as const } : {}),
      ...(typeof externalUrl === 'string' && externalUrl ? { externalUrl } : {}),
      ...(isRecord(settings) ? { settings } : {}),
      ...(typeof archive === 'string' && archive ? { archive } : {}),
    });
  }
  return entries;
}

/** An entry's files as bytes, or null when it has none or they are past the cap. */
export function pluginArchiveBytes(entry: PluginBackupEntry): Buffer | null {
  if (!entry.archive) return null;
  // Turn an oversize one away before decoding it. The cap is the install's own.
  if (entry.archive.length > archiveTextBytes(MAX_PLUGIN_TARBALL_BYTES) + 4) return null;
  const bytes = Buffer.from(entry.archive, 'base64');
  return bytes.length > 0 && bytes.length <= MAX_PLUGIN_TARBALL_BYTES ? bytes : null;
}
