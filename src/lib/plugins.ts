import { isPluginOffered, notOfferedError } from './module-offer-refusal';
import { promises as fs } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { AwaitingPlugin, InstalledPluginsFile, InstalledPlugin, InstalledPluginListing, PluginManifest, RegistryPlugin, PluginRegistry } from '@/types/plugins';
import { deleteAllPluginSecrets } from '@/lib/plugin-secrets';
import { deleteAllPluginAccounts } from '@/lib/plugin-auth';
import { fetchWithTimeout } from '@/lib/api-utils';
import { sanitizePluginId, pluginsDir, pluginDir, getPluginManifest } from '@/lib/plugin-utils';
import { PLUGIN_ID_PATTERN } from '@/lib/plugin-id';
import { MAX_PLUGIN_TARBALL_BYTES } from '@/lib/plugin-limits';
import { createJsonStore } from '@/lib/json-store';
import { SHARED_STATE_KEY_RE, MAX_SHARED_STATE_KEY_LENGTH } from '@/lib/shared-state-types';
import { pluginStatePrefix } from '@/lib/plugin-state-keys';
import { isVersionCompatible, resolveChannel } from '@/lib/plugin-versions';
import { compareSemver } from '@/lib/semver';
import { getPackageVersion } from '@/lib/version';
import { updateConfigAtomic, configRevision as configRevisionOf } from '@/lib/config';
import { contentRevision } from '@/lib/content-revision';
import { removePluginModules } from '@/lib/plugin-modules';

const execFileAsync = promisify(execFile);

const REGISTRY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export { MAX_PLUGIN_TARBALL_BYTES };

// --- Installed plugins ---

// Serialized read-modify-write on installed.json lives in the shared
// json-store queue (prevents TOCTOU races between concurrent installs).
const installedStore = createJsonStore<InstalledPluginsFile>({
  path: 'data/plugins/installed.json',
  defaultValue: { schemaVersion: 1, plugins: [] },
});

// In-memory cache for installed.json (avoids a disk read on every wall heartbeat).
// Keyed on path + mtime + size: same-tick writes can share an mtimeMs, and
// the lazy store path means one cache variable can point at several absolute
// paths (tests swap cwd), so mtime alone cannot prove the data still fresh.
let installedCache: { data: InstalledPluginsFile; mtime: number; size: number; filePath: string } | null = null;

export async function getInstalledPlugins(): Promise<InstalledPluginsFile> {
  try {
    const filePath = installedStore.filePath;
    const stat = await fs.stat(filePath);
    const cached = installedCache;
    if (cached && cached.filePath === filePath && cached.mtime === stat.mtimeMs && cached.size === stat.size) {
      return cached.data;
    }
    const data = await installedStore.read();
    installedCache = { data, mtime: stat.mtimeMs, size: stat.size, filePath };
    return data;
  } catch {
    return { schemaVersion: 1, plugins: [] };
  }
}

/**
 * Throws the hub's refusal when an installed plugin is one its modules file
 * leaves out. A plugin that is not installed passes: its routes already
 * answer for that themselves.
 */
export async function requirePluginOffered(pluginId: string): Promise<void> {
  const wanted = pluginId.toLowerCase();
  const plugin = (await getInstalledPlugins()).plugins.find((p) => p.id.toLowerCase() === wanted);
  if (plugin && !isPluginOffered(plugin.moduleType)) throw notOfferedError(plugin.id);
}

/**
 * The installed list as the plugin manager and the walls read it: each
 * plugin with the name its own manifest gives it. The marketplace list only
 * names the plugins it offers, and may not be reachable at all.
 */
export async function listInstalledPlugins(): Promise<Omit<InstalledPluginsFile, 'plugins'> & { plugins: InstalledPluginListing[] }> {
  const installed = await getInstalledPlugins();
  const plugins = await Promise.all(installed.plugins.map(async (plugin): Promise<InstalledPluginListing> => {
    const name = (await getPluginManifest(plugin.id))?.name;
    const listed: InstalledPluginListing = typeof name === 'string' && name ? { ...plugin, name } : plugin;
    // Its files and settings stay; no surface loads it while it is off.
    return isPluginOffered(plugin.moduleType) ? listed : { ...listed, notOffered: true };
  }));
  return { ...installed, plugins };
}

/** Atomic read-modify-write on installed.json. The mutator gets the freshest
 *  on-disk state (prior queued writes have landed) and must return a NEW
 *  object to persist changes, or its input unchanged to skip the write. */
function updateInstalled(
  mutator: (current: InstalledPluginsFile) => InstalledPluginsFile | Promise<InstalledPluginsFile>,
): Promise<InstalledPluginsFile> {
  return installedStore.updateAtomic(mutator).then((result) => {
    // mtime-based cache invalidation is implicit, but sub-ms writes can
    // collide on mtimeMs: drop the cache explicitly to be safe.
    installedCache = null;
    return result;
  });
}

// --- Plugin bundle ---

export function getPluginBundlePath(pluginId: string): string {
  return path.join(pluginDir(pluginId), 'dist', 'bundle.js');
}

// --- Install/uninstall ---

/**
 * A file tar could not open as an archive: gzip around something that is not
 * a tar, or an archive cut short. Its message names nothing on the hub; tar's
 * own failure carries the command line and the temporary path.
 */
export class NotAPluginArchiveError extends Error {
  constructor() {
    super('This file is not a plugin archive.');
    this.name = 'NotAPluginArchiveError';
  }
}

/** Run tar; an archive it refuses (a non-zero exit) is a `NotAPluginArchiveError`. */
async function runTar(args: string[]): Promise<string> {
  try {
    return (await execFileAsync('tar', args)).stdout;
  } catch (err) {
    // A number is tar's exit status. Anything else (no tar on this machine)
    // is the hub's own trouble and keeps its real cause.
    if (typeof (err as { code?: unknown }).code === 'number') throw new NotAPluginArchiveError();
    throw err;
  }
}

/**
 * Extract a plugin tarball into a temp directory with safety checks.
 * - Rejects tarballs containing `..` path entries (path traversal).
 * - Uses `--strip-components=1` to unwrap the top-level directory.
 *
 * Caller owns cleanup of both the tarball file and the tmp directory.
 */
export async function extractPluginTarball(tarPath: string, tmpDir: string): Promise<void> {
  const listing = await runTar(['-tzf', tarPath]);
  if (listing.split('\n').some((entry) => entry.split('/').includes('..'))) {
    throw new Error('Tarball contains path traversal entries');
  }
  await fs.rm(tmpDir, { recursive: true, force: true });
  await fs.mkdir(tmpDir, { recursive: true });
  await runTar(['-xzf', tarPath, '-C', tmpDir, '--strip-components=1']);
  await assertOnlyPlainFiles(tmpDir);
}

/** More entries than any real plugin ships; a tarball past it is refused. */
const MAX_PLUGIN_ENTRIES = 5000;

/**
 * Refuse an extracted plugin that holds anything but ordinary files and
 * folders. The name check above cannot see where a link points, and the
 * routes that serve a plugin's files would follow one out of its folder to
 * any file the hub can read (saved keys, other plugins' sign-ins).
 */
async function assertOnlyPlainFiles(root: string): Promise<void> {
  let seen = 0;
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      if (++seen > MAX_PLUGIN_ENTRIES) throw new Error('Plugin holds too many files');
      const full = path.join(dir, entry.name);
      // lstat, not the dirent alone: a hard link reads as an ordinary file,
      // and its link count is the only thing that gives it away.
      const stat = await fs.lstat(full);
      if (stat.isDirectory()) pending.push(full);
      else if (!stat.isFile() || stat.nlink > 1) {
        throw new Error('Plugin holds a link or special file, which is not allowed');
      }
    }
  }
}

/**
 * Read and validate the manifest + bundle inside an extracted plugin directory.
 * Returns the parsed manifest, or throws a user-friendly error describing
 * exactly what's missing or malformed.
 */
async function validateExtractedPlugin(tmpDir: string): Promise<PluginManifest> {
  const manifestPath = path.join(tmpDir, 'manifest.json');
  const bundlePath = path.join(tmpDir, 'dist', 'bundle.js');

  let raw: string;
  try {
    raw = await fs.readFile(manifestPath, 'utf-8');
  } catch {
    throw new Error(
      'manifest.json is missing. The file must hold one folder with manifest.json and dist/bundle.js inside it.',
    );
  }
  let manifest: PluginManifest;
  try {
    manifest = JSON.parse(raw);
  } catch {
    throw new Error('manifest.json is there, but it is not valid JSON.');
  }
  const manifestError = validateManifest(manifest);
  if (manifestError) {
    throw new Error(`Plugin manifest is invalid: ${manifestError}`);
  }
  // Every way of installing comes through here with the plugin's own
  // manifest in hand, before anything is moved into place.
  if (!isPluginOffered(manifest.moduleType)) throw notOfferedError(manifest.name);
  try {
    await fs.access(bundlePath);
  } catch {
    throw new Error(
      'dist/bundle.js is missing. The file must hold one folder with manifest.json and dist/bundle.js inside it.',
    );
  }
  // Enforce the manifest's own minAppVersion here so every tarball install
  // path (registry, external URL, update swaps) is covered. Fail open when
  // the app version can't be read, matching the registry install route.
  const appVersion = await getPackageVersion().catch(() => undefined);
  if (!isVersionCompatible(manifest, appVersion)) {
    throw new Error(
      `This plugin needs Home Screens ${manifest.minAppVersion} or newer. Update Home Screens first.`,
    );
  }
  return manifest;
}

/** Atomically move an extracted+validated plugin into its final location. */
async function promotePluginDir(tmpDir: string, pluginId: string): Promise<void> {
  const dir = pluginDir(pluginId);
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rename(tmpDir, dir);
}

/** Track in-progress installs to prevent concurrent installs of the same plugin */
const installing = new Set<string>();

/** Track in-progress external installs to prevent concurrent installs of the same URL */
const installingExternal = new Set<string>();

export async function installPlugin(
  registryEntry: RegistryPlugin,
  version: string,
  downloadBuffer: Buffer,
  expectedSha256: string,
): Promise<void> {
  if (installing.has(registryEntry.id)) {
    throw new Error(`Plugin ${registryEntry.id} is already being installed`);
  }

  installing.add(registryEntry.id);
  try {
    // Verify SHA-256
    const hash = crypto.createHash('sha256').update(downloadBuffer).digest('hex');
    if (hash !== expectedSha256) {
      throw new Error(`SHA-256 mismatch: expected ${expectedSha256}, got ${hash}`);
    }

    const safeId = sanitizePluginId(registryEntry.id);
    await fs.mkdir(pluginsDir(), { recursive: true });
    const tmpTarPath = path.join(pluginsDir(), `${safeId}.tar.gz`);
    await fs.writeFile(tmpTarPath, downloadBuffer);

    try {
      const tmpDir = path.join(pluginsDir(), `.tmp-${safeId}`);
      try {
        await extractPluginTarball(tmpTarPath, tmpDir);
        await validateExtractedPlugin(tmpDir);
        await promotePluginDir(tmpDir, registryEntry.id);
      } catch (err) {
        await fs.rm(tmpDir, { recursive: true, force: true });
        throw err;
      }
    } finally {
      await fs.unlink(tmpTarPath).catch(() => {});
    }

    // Re-read manifest from final location for installed.json entry
    const manifest = await getPluginManifest(registryEntry.id);
    if (!manifest) {
      throw new Error('Plugin manifest missing after install');
    }

    // Update installed.json (queued read-modify-write, no TOCTOU)
    await updateInstalled((installed) => {
      const entry: InstalledPlugin = {
        id: registryEntry.id,
        version,
        installedAt: new Date().toISOString(),
        enabled: true,
        moduleType: manifest.moduleType,
      };
      // Installing a beta version opts the plugin into its beta channel,
      // whether that's the registry's plugin-level channel or just this one
      // version's channel (a stable plugin's single beta build). Installing a
      // stable version leaves this unset, which (since entry is freshly built
      // each call) clears any prior beta opt-in.
      const versionRow = registryEntry.versions?.find((v) => v.version === version);
      if (resolveChannel(registryEntry, versionRow) === 'beta') {
        entry.channel = 'beta';
      }
      const plugins = [...installed.plugins];
      const existing = plugins.findIndex((p) => p.id === registryEntry.id);
      if (existing >= 0) {
        // Track the old version so the client-side loader can run config migrations
        const oldVersion = plugins[existing].version;
        if (oldVersion !== version) {
          entry.previousVersion = oldVersion;
        }
        // Settings survive upgrades (the documented InstalledPlugin contract).
        if (plugins[existing].settings) {
          entry.settings = plugins[existing].settings;
        }
        plugins[existing] = entry;
      } else {
        plugins.push(entry);
      }
      return settleAwaiting({ ...installed, plugins }, entry);
    });
  } finally {
    installing.delete(registryEntry.id);
  }
}

/**
 * A plugin a restore was waiting for has just been installed: its row comes
 * off the waiting list, and the settings the backup saved for it become the
 * plugin's own unless it already has some.
 */
function settleAwaiting(file: InstalledPluginsFile, entry: InstalledPlugin): InstalledPluginsFile {
  const awaiting = file.awaiting ?? [];
  const waited = awaiting.find((row) => row.id === entry.id) ?? awaiting.find((row) => row.moduleType === entry.moduleType);
  if (!waited) return file;
  const rest = awaiting.filter((row) => row !== waited);
  const plugins = waited.settings && !entry.settings
    ? file.plugins.map((p) => (p === entry ? { ...p, settings: waited.settings } : p))
    : file.plugins;
  const { awaiting: _dropped, ...withoutAwaiting } = file;
  return { ...withoutAwaiting, plugins, ...(rest.length > 0 ? { awaiting: rest } : {}) };
}

/**
 * Reject an external install when the target ID is already held by a
 * non-external (marketplace) plugin. Shared by the pre-lock fast-fail and the
 * post-lock TOCTOU recheck so both raise the identical error.
 */
function assertNoMarketplaceCollision(installed: InstalledPluginsFile, pluginId: string): void {
  const existing = installed.plugins.find((p) => p.id === pluginId);
  if (existing && existing.source !== 'external') {
    throw new Error(
      `A marketplace plugin with ID '${pluginId}' is already installed. `
      + `Uninstall it first to replace with an external version.`,
    );
  }
}

/** Where an install from outside the marketplace got its archive. */
type ExternalSource = { kind: 'url'; url: string } | { kind: 'file' };

/** An update was handed an archive that holds some other plugin. */
export class DifferentPluginError extends Error {
  constructor(public readonly foundId: string, public readonly foundName: string, expectedId: string) {
    super(`That file holds ${foundName} (${foundId}), not ${expectedId}.`);
    this.name = 'DifferentPluginError';
  }
}

/**
 * Open a plugin archive and check it, installing nothing: the same extract
 * and manifest checks an install runs, so what a person is shown before they
 * press Install is what the install would accept. Also says what is installed
 * under that id now, if anything.
 */
export async function inspectPluginTarball(
  buffer: Buffer,
): Promise<{ manifest: PluginManifest; installed: InstalledPlugin | undefined }> {
  const tmpSuffix = crypto.randomBytes(8).toString('hex');
  const tmpTarPath = path.join(pluginsDir(), `.tmp-look-${tmpSuffix}.tar.gz`);
  const tmpDir = path.join(pluginsDir(), `.tmp-look-${tmpSuffix}`);
  try {
    await fs.mkdir(pluginsDir(), { recursive: true });
    await fs.writeFile(tmpTarPath, buffer);
    await extractPluginTarball(tmpTarPath, tmpDir);
    const manifest = await validateExtractedPlugin(tmpDir);
    const installed = (await getInstalledPlugins()).plugins.find((p) => p.id === manifest.id);
    return { manifest, installed };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
    await fs.unlink(tmpTarPath).catch(() => {});
  }
}

/** Install a plugin from an archive downloaded from a link a person typed. */
export function installExternalPlugin(
  tarballUrl: string,
  downloadBuffer: Buffer,
): Promise<{ pluginId: string; version: string }> {
  return installExternal({ kind: 'url', url: tarballUrl }, downloadBuffer);
}

/**
 * Install a plugin from an archive a person uploaded. `expectId` is set when
 * the upload is an update to one plugin: an archive holding any other plugin
 * is refused, so an update never installs something else by accident.
 */
export function installPluginFromFile(
  fileBuffer: Buffer,
  options: { expectId?: string } = {},
): Promise<{ pluginId: string; version: string }> {
  return installExternal({ kind: 'file' }, fileBuffer, options.expectId);
}

async function installExternal(
  source: ExternalSource,
  downloadBuffer: Buffer,
  expectId?: string,
): Promise<{ pluginId: string; version: string }> {
  // Two installs of one link at once are refused. Uploads have no link to
  // key on; the per-id lock below is what keeps two of those apart.
  const tarballUrl = source.kind === 'url' ? source.url : null;
  if (tarballUrl !== null) {
    if (installingExternal.has(tarballUrl)) {
      throw new Error(`An install from ${tarballUrl} is already in progress`);
    }
    installingExternal.add(tarballUrl);
  }

  const tmpSuffix = crypto.randomBytes(8).toString('hex');
  const tmpTarPath = path.join(pluginsDir(), `.tmp-ext-${tmpSuffix}.tar.gz`);
  const tmpDir = path.join(pluginsDir(), `.tmp-ext-${tmpSuffix}`);

  try {
    await fs.mkdir(pluginsDir(), { recursive: true });
    await fs.writeFile(tmpTarPath, downloadBuffer);

    await extractPluginTarball(tmpTarPath, tmpDir);
    const manifest = await validateExtractedPlugin(tmpDir);

    if (expectId !== undefined && manifest.id !== expectId) {
      throw new DifferentPluginError(manifest.id, manifest.name, expectId);
    }

    // Fast-fail collision guard before extraction completes its side-effects
    // (the fresh recheck below is what actually protects against overwrites).
    assertNoMarketplaceCollision(await getInstalledPlugins(), manifest.id);

    // Acquire the ID-based lock now that we know the ID
    if (installing.has(manifest.id)) {
      throw new Error(`Plugin ${manifest.id} is already being installed`);
    }
    installing.add(manifest.id);

    try {
      // Re-read installed.json AFTER acquiring the ID lock to close a TOCTOU
      // race: a concurrent marketplace install of the same ID could have
      // completed between the early check and the lock acquisition.
      assertNoMarketplaceCollision(await getInstalledPlugins(), manifest.id);

      await promotePluginDir(tmpDir, manifest.id);

      await updateInstalled((current) => {
        const plugins = [...current.plugins];
        const idx = plugins.findIndex((p) => p.id === manifest.id);
        // An upload over a plugin that came from a link keeps the saved
        // link, so its next update can still come from there.
        const externalUrl = tarballUrl ?? (idx >= 0 ? plugins[idx].externalUrl : undefined);
        const entry: InstalledPlugin = {
          id: manifest.id,
          version: manifest.version,
          installedAt: new Date().toISOString(),
          enabled: true,
          moduleType: manifest.moduleType,
          source: 'external',
          ...(externalUrl !== undefined ? { externalUrl } : {}),
        };
        if (idx >= 0) {
          if (plugins[idx].version !== manifest.version) {
            entry.previousVersion = plugins[idx].version;
          }
          // Settings survive upgrades (the documented InstalledPlugin contract).
          if (plugins[idx].settings) {
            entry.settings = plugins[idx].settings;
          }
          plugins[idx] = entry;
        } else {
          plugins.push(entry);
        }
        return settleAwaiting({ ...current, plugins }, entry);
      });

      return { pluginId: manifest.id, version: manifest.version };
    } finally {
      installing.delete(manifest.id);
    }
  } catch (err) {
    await fs.rm(tmpDir, { recursive: true, force: true });
    throw err;
  } finally {
    await fs.unlink(tmpTarPath).catch(() => {});
    if (tarballUrl !== null) installingExternal.delete(tarballUrl);
  }
}

// --- Plugins in a backup ---

/**
 * One installed plugin's folder as a gzipped archive, the same shape an
 * install takes (one top folder holding manifest.json and dist/bundle.js),
 * so a restore can hand it to the checks every install runs. Null for a
 * folder that is not a whole plugin (a dev registration has no bundle) or
 * one that packs to more than `maxBytes`.
 */
export async function packPluginFolder(pluginId: string, maxBytes: number): Promise<Buffer | null> {
  const dir = pluginDir(pluginId);
  try {
    await fs.access(path.join(dir, 'manifest.json'));
    await fs.access(path.join(dir, 'dist', 'bundle.js'));
  } catch {
    return null;
  }
  try {
    const { stdout } = await execFileAsync('tar', ['-czf', '-', '-C', pluginsDir(), path.basename(dir)], {
      encoding: 'buffer',
      maxBuffer: maxBytes,
      // Keeps macOS tar from adding `._name` companion files.
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    return stdout;
  } catch {
    return null;
  }
}

/** What a backup says about one plugin, as far as putting it back needs. */
export interface PluginRestoreEntry {
  id: string;
  name: string;
  version: string;
  moduleType: string;
  enabled: boolean;
  source?: 'external';
  channel?: 'beta';
  externalUrl?: string;
  settings?: Record<string, unknown>;
}

/** A backup's plugin, extracted and checked, waiting for the restore to commit. */
export interface StagedPluginRestore {
  entry: PluginRestoreEntry;
  manifest: PluginManifest;
  tmpDir: string;
}

/**
 * Extract and check one plugin archive from a backup, installing nothing.
 * The checks are the ones every install runs. Null when the archive cannot
 * be used on this hub (damaged, another plugin's files, needs a newer Home
 * Screens): the restore goes on and the plugin is listed as still needed.
 */
export async function stagePluginRestore(entry: PluginRestoreEntry, archive: Buffer): Promise<StagedPluginRestore | null> {
  const tmpSuffix = crypto.randomBytes(8).toString('hex');
  const tmpTarPath = path.join(pluginsDir(), `.tmp-restore-${tmpSuffix}.tar.gz`);
  const tmpDir = path.join(pluginsDir(), `.tmp-restore-${tmpSuffix}`);
  try {
    await fs.mkdir(pluginsDir(), { recursive: true });
    await fs.writeFile(tmpTarPath, archive);
    await extractPluginTarball(tmpTarPath, tmpDir);
    const manifest = await validateExtractedPlugin(tmpDir);
    if (manifest.id !== entry.id) throw new Error(`holds ${manifest.id}`);
    return { entry, manifest, tmpDir };
  } catch {
    await fs.rm(tmpDir, { recursive: true, force: true });
    return null;
  } finally {
    await fs.unlink(tmpTarPath).catch(() => {});
  }
}

export async function discardStagedPlugins(staged: readonly StagedPluginRestore[]): Promise<void> {
  await Promise.all(staged.map((s) => fs.rm(s.tmpDir, { recursive: true, force: true }).catch(() => {})));
}

export interface PluginRestoreReport {
  /** Names of the plugins whose files the backup put back. */
  restored: string[];
  /** Plugins the restored setup expects that this hub still does not hold. */
  awaiting: AwaitingPlugin[];
}

/**
 * Finish the plugin half of a restore, once the data is committed.
 *
 * A staged plugin takes its folder and the record the backup had for it: a
 * restore means the backup's contents, so its version replaces whatever was
 * installed and no update step is owed (the restored screens were saved with
 * that version). A listed plugin without usable files keeps the copy this
 * hub has, with the backup's settings and on/off state; when the hub's copy
 * is newer, it is marked as an update from the backup's version so the
 * restored cards are brought up to it. Everything else the backup listed,
 * and every plugin card on the restored screens with no plugin behind it,
 * goes on the waiting list. Plugins the backup never mentioned are left
 * alone: nothing is ever uninstalled by a restore.
 */
export async function applyPluginRestore(
  staged: readonly StagedPluginRestore[],
  entries: readonly PluginRestoreEntry[],
  usedModuleTypes: readonly string[],
): Promise<PluginRestoreReport> {
  const placed = new Map<string, StagedPluginRestore>();
  for (const item of staged) {
    if (installing.has(item.entry.id)) {
      await fs.rm(item.tmpDir, { recursive: true, force: true }).catch(() => {});
      continue;
    }
    installing.add(item.entry.id);
    try {
      await promotePluginDir(item.tmpDir, item.entry.id);
      placed.set(item.entry.id, item);
    } catch {
      await fs.rm(item.tmpDir, { recursive: true, force: true }).catch(() => {});
    } finally {
      installing.delete(item.entry.id);
    }
  }

  let awaiting: AwaitingPlugin[] = [];
  await updateInstalled((current) => {
    const plugins = [...current.plugins];
    awaiting = [];
    for (const entry of entries) {
      const idx = plugins.findIndex((p) => p.id === entry.id);
      const item = placed.get(entry.id);
      const carried = {
        ...(entry.channel ? { channel: entry.channel } : {}),
        ...(entry.settings ? { settings: entry.settings } : {}),
      };
      if (item) {
        const record: InstalledPlugin = {
          id: entry.id,
          version: item.manifest.version,
          installedAt: new Date().toISOString(),
          enabled: entry.enabled,
          moduleType: item.manifest.moduleType,
          ...(entry.source ? { source: entry.source } : {}),
          ...(entry.externalUrl ? { externalUrl: entry.externalUrl } : {}),
          ...carried,
        };
        if (idx >= 0) plugins[idx] = record;
        else plugins.push(record);
      } else if (idx >= 0) {
        const { settings: _settings, previousVersion, ...kept } = plugins[idx];
        const newerHere = compareSemver(kept.version, entry.version) > 0;
        plugins[idx] = {
          ...kept,
          enabled: entry.enabled,
          ...(entry.settings ? { settings: entry.settings } : {}),
          ...(newerHere ? { previousVersion: entry.version } : previousVersion ? { previousVersion } : {}),
        };
      } else if (isPluginOffered(entry.moduleType)) {
        // A plugin this hub's modules file leaves out is not waited for: installing it would be refused.
        awaiting.push({
          moduleType: entry.moduleType,
          id: entry.id,
          name: entry.name,
          version: entry.version,
          source: entry.source ?? 'marketplace',
          ...(entry.externalUrl ? { externalUrl: entry.externalUrl } : {}),
          ...carried,
        });
      }
    }
    const known = new Set([...plugins.map((p) => p.moduleType), ...awaiting.map((row) => row.moduleType)]);
    for (const moduleType of usedModuleTypes) {
      if (known.has(moduleType) || !isPluginOffered(moduleType)) continue;
      known.add(moduleType);
      awaiting.push({ moduleType });
    }
    const { awaiting: _previous, ...rest } = current;
    return { ...rest, plugins, ...(awaiting.length > 0 ? { awaiting } : {}) };
  });
  return { restored: [...placed.values()].map((item) => item.manifest.name), awaiting };
}

/** Take one row off the waiting list: the family does not want that plugin back. */
export async function forgetAwaitingPlugin(moduleType: string): Promise<void> {
  await updateInstalled((current) => {
    const rest = (current.awaiting ?? []).filter((row) => row.moduleType !== moduleType);
    if (rest.length === (current.awaiting ?? []).length) return current;
    const { awaiting: _dropped, ...file } = current;
    return { ...file, ...(rest.length > 0 ? { awaiting: rest } : {}) };
  });
}

export interface UninstallResult {
  /** The plugin's raw module type, when the hub knew it. */
  moduleType: string | null;
  /** The new config revision when modules came off screens, else null. */
  configRevision: string | null;
  /** The revision of the config they were taken off, read in the same write. */
  previousConfigRevision: string | null;
}

export async function uninstallPlugin(pluginId: string): Promise<UninstallResult> {
  // Its modules come off every screen first, so a config write that fails
  // leaves the plugin installed and the screens as they were, never a wall of
  // empty "needs its plugin" boxes.
  const moduleType = (await getInstalledPlugins()).plugins.find((p) => p.id === pluginId)?.moduleType
    ?? (await getPluginManifest(pluginId))?.moduleType
    ?? null;
  let configRevision: string | null = null;
  let previousConfigRevision: string | null = null;
  if (moduleType) {
    let changed = false;
    const next = await updateConfigAtomic((config) => {
      const stripped = removePluginModules(config, moduleType);
      changed = stripped !== config;
      if (changed) previousConfigRevision = configRevisionOf(config);
      return stripped;
    });
    if (changed) configRevision = configRevisionOf(next);
  }

  // Secrets and auth tokens live outside the plugin directory (upgrades wipe
  // that dir wholesale), but we still clear them explicitly so an uninstall
  // doesn't leave per-plugin credentials behind.
  await deleteAllPluginSecrets(pluginId);
  await deleteAllPluginAccounts(pluginId);

  const dir = pluginDir(pluginId);
  await fs.rm(dir, { recursive: true, force: true });

  await updateInstalled((installed) => ({
    ...installed,
    plugins: installed.plugins.filter((p) => p.id !== pluginId),
  }));

  return { moduleType, configRevision, previousConfigRevision };
}

export async function clearPreviousVersion(pluginId: string): Promise<void> {
  await updateInstalled((installed) => {
    const plugin = installed.plugins.find((p) => p.id === pluginId);
    if (!plugin || !plugin.previousVersion) return installed; // no-op, skip write
    return {
      ...installed,
      plugins: installed.plugins.map((p) => {
        if (p.id !== pluginId) return p;
        const { previousVersion: _dropped, ...rest } = p;
        return rest;
      }),
    };
  });
}

export async function setPluginEnabled(pluginId: string, enabled: boolean): Promise<void> {
  await updateInstalled((installed) => {
    const plugin = installed.plugins.find((p) => p.id === pluginId);
    if (!plugin) throw new Error(`Plugin ${pluginId} not found`);
    return {
      ...installed,
      plugins: installed.plugins.map((p) => (p.id === pluginId ? { ...p, enabled } : p)),
    };
  });
}

// --- Plugin-level settings (manifest settingsSchema values) ---

const MAX_SETTINGS_JSON_BYTES = 32 * 1024;

/** Read a plugin's stored settings ({} when unset or plugin unknown). */
export async function getPluginSettings(pluginId: string): Promise<Record<string, unknown>> {
  const installed = await getInstalledPlugins();
  const plugin = installed.plugins.find((p) => p.id === pluginId);
  return plugin?.settings ?? {};
}

/**
 * Does a value satisfy a `settingsSchema` property type?
 *
 * Shared by the supplied-value check and the manifest-default seeding so the
 * two cannot diverge: a seeded default that skipped this check would write a
 * value the schema forbids straight into installed.json.
 */
function matchesSchemaType(type: string, value: unknown): boolean {
  switch (type) {
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'array': return Array.isArray(value);
    case 'object': return typeof value === 'object' && value !== null && !Array.isArray(value);
    default: return false;
  }
}

/**
 * Validate + persist plugin-level settings. Unknown keys (not declared in the
 * manifest's `settingsSchema`) are dropped; declared keys are type-checked
 * against the schema property type. Returns the sanitized object that was
 * stored. Throws when the plugin isn't installed or declares no settings.
 */
export async function setPluginSettings(
  pluginId: string,
  settings: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  // Manifest read + validation run INSIDE the queued mutator so a concurrent
  // plugin upgrade can't land between validation and persistence; the schema
  // we validate against is the one on disk at write time.
  let sanitized: Record<string, unknown> = {};
  await updateInstalled(async (installed) => {
    const plugin = installed.plugins.find((p) => p.id === pluginId);
    if (!plugin) throw new Error(`Plugin ${pluginId} not found`);

    const manifest = await getPluginManifest(pluginId);
    if (!manifest) throw new Error(`Plugin ${pluginId} not found`);
    const schema = manifest.settingsSchema;
    if (!schema?.properties) {
      throw new Error(`Plugin ${pluginId} does not declare settings`);
    }

    sanitized = {};
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (!(key in settings)) {
        // Seed the manifest default rather than dropping the key. The settings
        // form renders `value ?? prop.default`, so a user sees the default
        // filled in and saves without touching it, and the payload then has no
        // such key. Skipping it stored nothing for that field, while the form
        // reported "Saved", so the plugin read `undefined` for every setting it
        // had declared a default for. Only defaulted fields are affected; a
        // field with no declared default stays absent, as before.
        // Done here rather than in the form so the SDK writer is covered too.
        //
        // Type-checked like any supplied value: a manifest is third-party input,
        // and `{type:'string', default: 0}` would otherwise persist a number
        // into installed.json where the schema promises a string. A bad default
        // is the plugin author's mistake, not the user's, so it is skipped
        // rather than thrown: the save still succeeds without it.
        if (prop.default !== undefined && matchesSchemaType(prop.type, prop.default)) {
          sanitized[key] = prop.default;
        }
        continue;
      }
      const value = settings[key];
      if (!matchesSchemaType(prop.type, value)) {
        throw new Error(`Setting "${key}" must be a ${prop.type}`);
      }
      sanitized[key] = value;
    }
    if (JSON.stringify(sanitized).length > MAX_SETTINGS_JSON_BYTES) {
      throw new Error('Settings payload too large');
    }

    return {
      ...installed,
      plugins: installed.plugins.map((p) =>
        p.id === pluginId ? { ...p, settings: sanitized } : p,
      ),
    };
  });
  return sanitized;
}

// --- Dev plugin registration ---

/**
 * Register a dev plugin server-side so the proxy can find its manifest.
 * Writes the manifest to disk and adds/updates an installed.json entry.
 */
export async function registerDevPlugin(manifest: PluginManifest): Promise<void> {
  if (!isPluginOffered(manifest.moduleType)) throw notOfferedError(manifest.name);
  const safeId = sanitizePluginId(manifest.id);
  const dir = pluginDir(safeId);

  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(
    path.join(dir, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf-8',
  );

  // Add/update installed.json entry
  await updateInstalled((installed) => {
    const entry: InstalledPlugin = {
      id: manifest.id,
      version: manifest.version,
      installedAt: new Date().toISOString(),
      enabled: true,
      moduleType: manifest.moduleType,
    };
    const plugins = [...installed.plugins];
    const existing = plugins.findIndex((p) => p.id === manifest.id);
    if (existing >= 0) {
      // Settings survive re-registration: a dev iteration must not wipe the
      // values the developer just saved through the plugin manager.
      if (plugins[existing].settings) {
        entry.settings = plugins[existing].settings;
      }
      // Nothing a wall runs was replaced (its bundle stays on the dev server),
      // and a new time would make every wall reload its plugins each time the
      // developer opens the editor.
      entry.installedAt = plugins[existing].installedAt;
      plugins[existing] = entry;
    } else {
      plugins.push(entry);
    }
    return { ...installed, plugins };
  });
}

// --- Plugin hash (for display change detection) ---

export async function getPluginHash(): Promise<string> {
  const installed = await getInstalledPlugins();
  // Deliberately excludes settings: a settings save must NOT trigger the full
  // bundle-reload path (which remounts every plugin on every display and
  // cold-starts every provider's fetch loop). Settings ride the same
  // /api/plugins/installed payload and are diffed separately by useLiveConfig,
  // which pushes them into the plugin store without a reload.
  // The install time stands for the files: every install and restore writes a
  // new one, so a rebuilt bundle under the same version number still counts as
  // a change, without reading any bundle on a path every wall polls.
  const content = installed.plugins
    // A plugin the hub's modules file leaves out is marked, so a wall left
    // open across a restart with a changed file loads or drops it. Nothing is
    // added for one that is offered, so a hub with no file keeps its hash.
    .map((p) => `${p.id}:${p.version}:${p.enabled}:${p.installedAt}${isPluginOffered(p.moduleType) ? '' : ':off'}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(content).digest('hex').slice(0, 16);
}

const installedRevisions = new WeakMap<InstalledPluginsFile, string>();

/**
 * A revision of the whole installed list, for the wall's heartbeat: a wall
 * reads `/api/plugins/installed` again only when this moves. Unlike
 * `getPluginHash` it covers settings, because that read is also how a wall
 * picks up a plugin settings save. Memoized per cached file object.
 */
export async function getInstalledRevision(): Promise<string> {
  const installed = await getInstalledPlugins();
  let revision = installedRevisions.get(installed);
  if (!revision) {
    revision = contentRevision(installed);
    installedRevisions.set(installed, revision);
  }
  return revision;
}

// --- Manifest validation ---

const OAUTH2_FLOWS = new Set(['authorization_code', 'device_code', 'client_credentials', 'password']);

/** A header name the token may ride in: plain token characters, and never one the connection owns. */
const TOKEN_HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
const RESERVED_TOKEN_HEADERS = new Set(['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'cookie']);
/** The word before the token: short, printable, no spaces at the edges. Empty sends the token alone. */
const TOKEN_PREFIX = /^(?:[\x21-\x7e](?:[\x20-\x7e]{0,30}[\x21-\x7e])?)?$/;
/** A request field name for the password flow. */
const PASSWORD_FIELD_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

function isGarminDomain(domain: string): boolean {
  return domain === 'garmin.com' || domain.endsWith('.garmin.com');
}

/** Validate the optional `auth` field. `m` is the whole manifest (auth rules
 *  cross-reference `secrets` and `allowedDomains`). Returns a plain-language
 *  problem description, or null when valid. */
function validateAuthConfig(m: Record<string, unknown>): string | null {
  const auth = m.auth as Record<string, unknown>;
  if (!auth || typeof auth !== 'object' || Array.isArray(auth)) {
    return '"auth" must be an object.';
  }
  const allowedDomains = Array.isArray(m.allowedDomains) ? (m.allowedDomains as string[]) : [];
  if (auth.perPerson !== undefined && typeof auth.perPerson !== 'boolean') {
    return '"auth.perPerson" must be true or false.';
  }

  if (auth.type === 'garmin') {
    // The flow is fixed and host-implemented; extra fields signal a
    // misauthored manifest, so reject rather than silently ignore.
    if (Object.keys(auth).some((key) => key !== 'type' && key !== 'perPerson')) {
      return 'Garmin auth is host-implemented: "auth" must contain only { "type": "garmin" } and, optionally, "perPerson".';
    }
    // Token injection only fires on garmin.com hosts; a manifest without one
    // declared could never receive the token it asked for.
    if (!allowedDomains.some(isGarminDomain)) {
      return 'Garmin auth requires "allowedDomains" to include garmin.com (or a *.garmin.com host): the token is only injected on those hosts.';
    }
    return null;
  }

  if (auth.type !== 'oauth2') {
    return `"auth.type" must be "oauth2" or "garmin" (got ${JSON.stringify(auth.type)}).`;
  }
  if (typeof auth.flow !== 'string' || !OAUTH2_FLOWS.has(auth.flow)) {
    return `"auth.flow" must be one of ${[...OAUTH2_FLOWS].map((f) => `"${f}"`).join(', ')} (got ${JSON.stringify(auth.flow)}).`;
  }
  if (typeof auth.tokenUrl !== 'string' || !auth.tokenUrl) {
    return '"auth.tokenUrl" is required and must be a non-empty string.';
  }
  const passwordFlow = auth.flow === 'password';
  if (auth.perPerson && (passwordFlow || auth.flow === 'client_credentials')) {
    return `"auth.perPerson" does not apply to the "${auth.flow}" flow: it signs in with the plugin's saved keys, which are the same for everyone.`;
  }
  if (auth.flow !== 'client_credentials' && !passwordFlow && (typeof auth.authorizationUrl !== 'string' || !auth.authorizationUrl)) {
    return `"auth.authorizationUrl" is required for the "${auth.flow}" flow and must be a non-empty string.`;
  }
  if (!Array.isArray(auth.scopes) || !auth.scopes.every((s: unknown) => typeof s === 'string')) {
    return '"auth.scopes" must be an array of strings.';
  }
  // A username and password sign-in often has no scopes at all.
  if (auth.scopes.length === 0 && !passwordFlow) {
    return '"auth.scopes" must be a non-empty array of strings.';
  }
  if (auth.tokenPlacement !== 'header' && auth.tokenPlacement !== 'query') {
    return `"auth.tokenPlacement" must be "header" or "query" (got ${JSON.stringify(auth.tokenPlacement)}).`;
  }
  if (auth.tokenPlacement === 'query' && (typeof auth.tokenParamName !== 'string' || !auth.tokenParamName)) {
    return '"auth.tokenParamName" is required when "auth.tokenPlacement" is "query".';
  }
  if (auth.tokenHeaderName !== undefined) {
    if (auth.tokenPlacement !== 'header') {
      return '"auth.tokenHeaderName" only applies when "auth.tokenPlacement" is "header".';
    }
    if (typeof auth.tokenHeaderName !== 'string' || !TOKEN_HEADER_NAME.test(auth.tokenHeaderName)
      || RESERVED_TOKEN_HEADERS.has(auth.tokenHeaderName.toLowerCase())) {
      return `"auth.tokenHeaderName" must be a header name such as "X-Auth-Token" (got ${JSON.stringify(auth.tokenHeaderName)}).`;
    }
  }
  if (auth.tokenPrefix !== undefined) {
    if (auth.tokenPlacement !== 'header') {
      return '"auth.tokenPrefix" only applies when "auth.tokenPlacement" is "header".';
    }
    if (typeof auth.tokenPrefix !== 'string' || !TOKEN_PREFIX.test(auth.tokenPrefix)) {
      return `"auth.tokenPrefix" must be a short word such as "Bearer" or "Token", or "" to send the token alone (got ${JSON.stringify(auth.tokenPrefix)}).`;
    }
  }
  if (auth.tokenRequestFormat !== undefined) {
    if (!passwordFlow) return '"auth.tokenRequestFormat" only applies to the "password" flow.';
    if (auth.tokenRequestFormat !== 'form' && auth.tokenRequestFormat !== 'json') {
      return `"auth.tokenRequestFormat" must be "form" or "json" (got ${JSON.stringify(auth.tokenRequestFormat)}).`;
    }
  }
  if (auth.passwordFields !== undefined) {
    if (!passwordFlow) return '"auth.passwordFields" only applies to the "password" flow.';
    const fields = auth.passwordFields as Record<string, unknown> | null;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) {
      return '"auth.passwordFields" must be an object with "username" and "password" field names.';
    }
    for (const name of ['username', 'password']) {
      const value = fields[name];
      if (value !== undefined && (typeof value !== 'string' || !PASSWORD_FIELD_NAME.test(value))) {
        return `"auth.passwordFields.${name}" must be a plain field name (got ${JSON.stringify(value)}).`;
      }
    }
  }

  // Client credentials must reference keys the plugin actually declares;
  // otherwise the editor has no input to collect them with.
  const secretKeys = new Set(
    Array.isArray(m.secrets) ? (m.secrets as Array<{ key?: unknown }>).map((s) => s?.key) : [],
  );
  const authSecrets = auth.secrets as Record<string, unknown> | undefined;
  if (!authSecrets || typeof authSecrets !== 'object') {
    return '"auth.secrets" is required and must name the secret keys holding the OAuth client credentials.';
  }
  for (const name of ['username', 'password']) {
    const key = authSecrets[name];
    if (passwordFlow ? typeof key !== 'string' || !secretKeys.has(key) : key !== undefined) {
      return passwordFlow
        ? `"auth.secrets.${name}" (${JSON.stringify(key)}) must match the "key" of an entry in the manifest's "secrets" array.`
        : `"auth.secrets.${name}" only applies to the "password" flow.`;
    }
  }
  // A password sign-in may have no app to name; every other flow has one.
  const clientIdOptional = passwordFlow && authSecrets.clientId === undefined;
  if (!clientIdOptional && (typeof authSecrets.clientId !== 'string' || !secretKeys.has(authSecrets.clientId))) {
    return `"auth.secrets.clientId" (${JSON.stringify(authSecrets.clientId)}) must match the "key" of an entry in the manifest's "secrets" array.`;
  }
  if (authSecrets.clientSecret !== undefined
    && (typeof authSecrets.clientSecret !== 'string' || !secretKeys.has(authSecrets.clientSecret))) {
    return `"auth.secrets.clientSecret" (${JSON.stringify(authSecrets.clientSecret)}) must match the "key" of an entry in the manifest's "secrets" array.`;
  }

  // tokenTargetDomains is REQUIRED and must be a non-empty subset of
  // allowedDomains: the plugin author names exactly which hosts receive the
  // bearer, so it never fans out to an unrelated allowed host (e.g. a CDN),
  // and a missing declaration is caught here rather than silently injecting
  // nothing at runtime.
  if (!Array.isArray(auth.tokenTargetDomains) || auth.tokenTargetDomains.length === 0) {
    return '"auth.tokenTargetDomains" is required and must be a non-empty array naming which allowed domains receive the access token.';
  }
  const declared = new Set(allowedDomains);
  // findIndex, not find: a literal `undefined` element must still be caught,
  // and find() would return it indistinguishably from "no match".
  const rogueIdx = auth.tokenTargetDomains.findIndex((d: unknown) => typeof d !== 'string' || !declared.has(d));
  if (rogueIdx !== -1) {
    return `"auth.tokenTargetDomains" includes ${JSON.stringify(auth.tokenTargetDomains[rogueIdx])}, which is not one of the manifest's "allowedDomains".`;
  }
  return null;
}

/**
 * Validate a plugin manifest. Returns a plain-language description of the
 * first problem found (surfaced to plugin installers and authors, who are
 * not necessarily developers), or null when the manifest is valid.
 * NOTE the polarity: a truthy return means INVALID.
 */
export function validateManifest(manifest: unknown): string | null {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return 'The manifest must be a JSON object.';
  }
  const m = manifest as Record<string, unknown>;
  // ID must match the on-disk-directory format. Without this check, a manifest
  // ID like "foo/bar" would survive validation, then collide with "foobar"
  // after sanitizePluginId: letting an external install overwrite another
  // plugin's directory inside promotePluginDir.
  if (typeof m.id !== 'string' || !PLUGIN_ID_PATTERN.test(m.id)) {
    return `"id" is required and may only use letters, numbers, hyphens, and underscores (got ${JSON.stringify(m.id)}).`;
  }
  if (typeof m.name !== 'string' || !m.name) {
    return '"name" is required and must be a non-empty string.';
  }
  if (typeof m.version !== 'string') {
    return `"version" is required and must be a string (got ${JSON.stringify(m.version)}).`;
  }
  if (typeof m.moduleType !== 'string' || !m.moduleType) {
    return '"moduleType" is required and must be a non-empty string.';
  }
  if (typeof m.category !== 'string' || !m.category) {
    return '"category" is required and must be a non-empty string.';
  }
  if (m.secrets !== undefined) {
    if (!Array.isArray(m.secrets)) {
      return '"secrets" must be an array.';
    }
    for (const s of m.secrets) {
      if (!s || typeof s !== 'object') {
        return 'Every entry in "secrets" must be an object with "key", "label", and "required" fields.';
      }
      if (typeof s.key !== 'string' || !/^[a-z0-9_-]+$/i.test(s.key)) {
        return `Every "secrets" entry needs a "key" using only letters, numbers, hyphens, and underscores (got ${JSON.stringify(s.key)}).`;
      }
      if (typeof s.label !== 'string' || !s.label) {
        return `The "secrets" entry "${s.key}" needs a non-empty "label".`;
      }
      if (typeof s.required !== 'boolean') {
        return `The "secrets" entry "${s.key}" needs a "required" field that is true or false.`;
      }
    }
  }
  if (m.allowedDomains !== undefined) {
    if (!Array.isArray(m.allowedDomains) || !m.allowedDomains.every((d: unknown) => typeof d === 'string')) {
      return '"allowedDomains" must be an array of strings.';
    }
  }
  if (m.auth !== undefined) {
    const authError = validateAuthConfig(m);
    if (authError) return authError;
  }
  // Validate optional settingsSchema: same declarative shape as configSchema.
  // Light structural check only; the PUT settings path type-checks values.
  if (m.settingsSchema !== undefined) {
    const s = m.settingsSchema as Record<string, unknown> | null;
    if (!s || typeof s !== 'object' || s.type !== 'object'
      || !s.properties || typeof s.properties !== 'object' || Array.isArray(s.properties)) {
      return '"settingsSchema" must be an object schema: { "type": "object", "properties": { ... } }.';
    }
  }
  // Validate optional providesState array. Keys are declared un-prefixed;
  // registration prefixes them with `plugin:<id>:`, so check the charset
  // against the raw key and the length cap against the prefixed key.
  if (m.providesState !== undefined) {
    if (!Array.isArray(m.providesState)) {
      return '"providesState" must be an array.';
    }
    const prefix = pluginStatePrefix(m.id);
    for (const p of m.providesState) {
      if (!p || typeof p !== 'object') {
        return 'Every entry in "providesState" must be an object with "key" and "label" fields.';
      }
      const entry = p as Record<string, unknown>;
      if (typeof entry.key !== 'string' || !SHARED_STATE_KEY_RE.test(entry.key)) {
        return `Every "providesState" entry needs a "key" using only lowercase letters, numbers, dots, colons, hyphens, and underscores (got ${JSON.stringify(entry.key)}).`;
      }
      if (prefix.length + entry.key.length > MAX_SHARED_STATE_KEY_LENGTH) {
        return `The "providesState" key "${entry.key}" is too long: "${prefix}${entry.key}" exceeds the ${MAX_SHARED_STATE_KEY_LENGTH}-character limit.`;
      }
      if (typeof entry.label !== 'string' || !entry.label) {
        return `The "providesState" entry "${entry.key}" needs a non-empty "label".`;
      }
      if (entry.sampleValues !== undefined
        && (!Array.isArray(entry.sampleValues) || !entry.sampleValues.every((v: unknown) => typeof v === 'string'))) {
        return `The "providesState" entry "${entry.key}" has a "sampleValues" that is not an array of strings.`;
      }
    }
  }
  return null;
}

// --- External registry fetch + cache ---

let registryCache: { data: PluginRegistry; fetchedAt: number } | null = null;
/** After a refresh that failed: when to ask again. Until then the last good list is served without asking. */
let registryRetryAt = 0;
/** How long a list that could not be refreshed is served before the next try. */
const REGISTRY_RETRY_MS = 60 * 1000;

const DEFAULT_REGISTRY_URL = 'https://raw.githubusercontent.com/home-screens/home-screens-plugins/main/plugins.json';

/**
 * The plugin list, at most five minutes old while it can be fetched.
 *
 * When a refresh fails (a DNS blip, a filter that blocks the address) the
 * last list that loaded is served instead, however old: a panel that was
 * showing plugins a moment ago must not turn into "couldn't reach the plugin
 * list" because one request failed. Only a hub that has never had a list
 * since it started throws, and the panel says so.
 */
export async function fetchRegistry(registryUrl?: string): Promise<PluginRegistry> {
  const now = Date.now();
  if (registryCache && (now - registryCache.fetchedAt < REGISTRY_CACHE_TTL_MS || now < registryRetryAt)) {
    return registryCache.data;
  }

  const url = registryUrl ?? DEFAULT_REGISTRY_URL;
  try {
    // Fetched over the Pi's WiFi, so a single transient blip would otherwise
    // surface as "Registry fetch failed" in the Plugin Store. Retry/backoff
    // comes from the shared wrapper.
    const res = await fetchWithTimeout(url);
    if (!res.ok) throw new Error(`Registry fetch failed: ${res.status}`);
    const data = (await res.json()) as PluginRegistry;
    registryCache = { data, fetchedAt: now };
    registryRetryAt = 0;
    return data;
  } catch (error) {
    if (!registryCache) throw error;
    // Each failed try can take the wrapper's whole retry time, so the next
    // few asks get the kept list at once.
    registryRetryAt = Date.now() + REGISTRY_RETRY_MS;
    return registryCache.data;
  }
}

/** Test seam. */
export function __resetRegistryCacheForTests(): void {
  registryCache = null;
  registryRetryAt = 0;
}
