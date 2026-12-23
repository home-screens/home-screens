import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { installPlugin, uninstallPlugin, setPluginEnabled, clearPreviousVersion, fetchRegistry, forgetAwaitingPlugin, getInstalledPlugins, MAX_PLUGIN_TARBALL_BYTES, type UninstallResult } from '@/lib/plugins';
import { clearPluginStorage, hasPluginStorage } from '@/lib/plugin-storage';
import { saveCopyBeforeRemoval } from '@/lib/auto-backup-run';
import { withAuth, parseJsonBody } from '@/lib/api-utils';
import { isVersionCompatible } from '@/lib/plugin-versions';
import { getPackageVersion } from '@/lib/version';
import { audit } from '@/lib/audit';
import { fetchWithAllowedRedirects, type FetchRedirectFailure } from '@/lib/guarded-fetch';

export const dynamic = 'force-dynamic';

/** Why the hub could not fetch a listed plugin, for the details under the message. */
function downloadProblem(url: string, reason: FetchRedirectFailure): string {
  switch (reason) {
    case 'too-large': return `${url} is too big to be a plugin`;
    case 'blocked':
    case 'not-allowed': return `${url} leads to an address the hub does not fetch from`;
    case 'too-many-redirects':
    case 'invalid-url': return `${url} does not lead to a file`;
    case 'timeout': return `${url} took too long to answer`;
    default: return `Could not reach ${url}`;
  }
}

/** Install a plugin from the registry */
export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ pluginId?: string; version?: string }>(request);
  if (body instanceof NextResponse) return body;
  const { pluginId, version } = body;
  if (!pluginId || !version) {
    return NextResponse.json({ error: 'pluginId and version are required' }, { status: 400 });
  }

  const registry = await fetchRegistry();
  const entry = registry.plugins.find((p) => p.id === pluginId);
  if (!entry) {
    return NextResponse.json({ error: 'Plugin not found in registry' }, { status: 404 });
  }

  const versionEntry = entry.versions.find((v) => v.version === version);
  if (!versionEntry) {
    return NextResponse.json({ error: 'Version not found' }, { status: 404 });
  }

  // The store UI already hides incompatible versions; this is the enforcement point.
  // If the app version can't be read, skip the check rather than block installs.
  const appVersion = await getPackageVersion().catch(() => undefined);
  if (!isVersionCompatible(versionEntry, appVersion)) {
    return NextResponse.json(
      { error: 'This plugin version needs a newer Home Screens. Update Home Screens first.', code: 'plugins.needsNewerHost' },
      { status: 400 },
    );
  }

  // The list names the address, so it is fetched the way a pasted link is:
  // every hop checked (GitHub answers a release with a redirect), nothing on
  // the home network reachable, and read against a cap.
  const { downloadUrl } = versionEntry;
  const download = await fetchWithAllowedRedirects(downloadUrl, {
    allowHosts: ['*'],
    maxHops: 5,
    maxBytes: MAX_PLUGIN_TARBALL_BYTES,
    timeoutMs: 60_000,
    // A download that fails for a moment is tried again, as before.
    retries: 2,
  });
  if (!download.ok || download.status < 200 || download.status >= 300) {
    const detail = download.ok ? `${downloadUrl} returned HTTP ${download.status}` : downloadProblem(downloadUrl, download.reason);
    return NextResponse.json({ error: 'Failed to download plugin', code: 'plugins.downloadFailed', detail }, { status: 502 });
  }
  const buffer = Buffer.from(download.body.buffer, download.body.byteOffset, download.body.byteLength);

  await installPlugin(entry, version, buffer, versionEntry.sha256);
  audit({ action: 'plugin_install', pluginId, version }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to install plugin');

/**
 * Uninstall, and let go of what the plugin saved on the hub. When it saved
 * something, a backup is made first, as for any other removal of the
 * household's data; it does not hold the plugin's pictures.
 */
async function uninstallWithStorage(pluginId: string): Promise<UninstallResult> {
  const run = async () => {
    const result = await uninstallPlugin(pluginId);
    await clearPluginStorage(pluginId);
    return result;
  };
  return (await hasPluginStorage(pluginId)) ? saveCopyBeforeRemoval('plugin data', run) : run();
}

/** Uninstall a plugin */
export const DELETE = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ pluginId?: string }>(request);
  if (body instanceof NextResponse) return body;
  const { pluginId } = body;
  if (!pluginId) {
    return NextResponse.json({ error: 'pluginId is required' }, { status: 400 });
  }

  // The editor brings its copy of the screens along with the modules that
  // came off them (see removePluginModules and adoptHubRewrite), or its next
  // save would be refused as a conflict and "Keep mine" would put them back.
  const { moduleType, configRevision, previousConfigRevision } = await uninstallWithStorage(pluginId);
  audit({ action: 'plugin_uninstall', pluginId }, request);
  return NextResponse.json({
    ok: true,
    ...(configRevision ? { moduleType, configRevision, previousConfigRevision } : {}),
  });
}, 'Failed to uninstall plugin');

/**
 * Update a plugin: enable/disable or clear previousVersion after migration.
 * `forgetAwaiting` instead takes one plugin off the list a restore left of
 * plugins to install again, named by its module type (the one thing every
 * row has).
 */
export const PATCH = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{
    pluginId?: string;
    enabled?: boolean;
    clearPrevVersion?: boolean;
    forgetAwaiting?: string;
  }>(request);
  if (body instanceof NextResponse) return body;
  const { pluginId, enabled, clearPrevVersion, forgetAwaiting } = body;
  if (typeof forgetAwaiting === 'string' && forgetAwaiting) {
    // What the backup held for it goes too: nothing is left that could use it.
    const file = await getInstalledPlugins();
    const unwanted = file.awaiting?.find((row) => row.moduleType === forgetAwaiting)?.id;
    await forgetAwaitingPlugin(forgetAwaiting);
    if (unwanted && !file.plugins.some((plugin) => plugin.id === unwanted)) await clearPluginStorage(unwanted);
    return NextResponse.json({ ok: true });
  }
  if (!pluginId) {
    return NextResponse.json({ error: 'pluginId is required' }, { status: 400 });
  }

  if (typeof enabled === 'boolean') {
    await setPluginEnabled(pluginId, enabled);
  }
  if (clearPrevVersion) {
    await clearPreviousVersion(pluginId);
  }
  return NextResponse.json({ ok: true });
}, 'Failed to update plugin');
