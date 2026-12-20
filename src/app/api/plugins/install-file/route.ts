import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import crypto from 'crypto';
import {
  DifferentPluginError,
  inspectPluginTarball,
  installPluginFromFile,
  MAX_PLUGIN_TARBALL_BYTES,
  NotAPluginArchiveError,
} from '@/lib/plugins';
import { withAuth } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { PLUGIN_ID_PATTERN } from '@/lib/plugin-id';

export const dynamic = 'force-dynamic';

const MAX_MB = MAX_PLUGIN_TARBALL_BYTES / (1024 * 1024);

function refuse(status: number, error: string, code: string, params?: Record<string, string | number>) {
  return NextResponse.json({ error, code, ...(params ? { params } : {}) }, { status });
}

const tooBig = () =>
  refuse(413, `That file is too big to be a plugin (over ${MAX_MB} MB).`, 'plugins.tooBig', { max: MAX_MB });

/**
 * Read the uploaded file, stopping at the cap so something huge is dropped
 * while it is still arriving instead of being held whole in memory. The
 * stated length is checked first but never trusted: the count is what stops it.
 */
async function readUpload(request: NextRequest): Promise<Buffer | 'too-big'> {
  const stated = Number(request.headers.get('content-length'));
  if (Number.isFinite(stated) && stated > MAX_PLUGIN_TARBALL_BYTES) return 'too-big';
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PLUGIN_TARBALL_BYTES) {
      await reader.cancel().catch(() => {});
      return 'too-big';
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/**
 * Install a plugin from a file a person uploaded, or with `?check=1` only
 * look inside it. The body is the `.tgz` itself.
 *
 * - `check=1`: answers what the plugin is and what it asks for; installs nothing.
 * - `expect=<pluginId>`: the upload is an update to that plugin, and a file
 *   holding any other plugin is refused.
 * - `sha256=<hex>`: the file that was checked; an install of any other file
 *   is refused, so what gets installed is what was shown.
 */
export const POST = withAuth(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const checkOnly = params.get('check') === '1';
  const expectId = params.get('expect') ?? undefined;
  const expectSha = params.get('sha256')?.toLowerCase();

  if (expectId !== undefined && !PLUGIN_ID_PATTERN.test(expectId)) {
    return NextResponse.json({ error: 'expect must be a plugin id' }, { status: 400 });
  }

  const buffer = await readUpload(request);
  if (buffer === 'too-big') return tooBig();
  // Every gzip file starts with these two bytes. A zip, a picture or an empty
  // upload stops here, before anything is written to the hub's disk.
  const notAPluginFile = () => refuse(400, 'That file is not a .tgz or .tar.gz plugin file.', 'plugins.notAPluginFile');
  if (buffer.length < 3 || buffer[0] !== 0x1f || buffer[1] !== 0x8b) return notAPluginFile();

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  const failure = (err: unknown) => {
    if (err instanceof DifferentPluginError) {
      return refuse(409, err.message, 'plugins.differentPlugin', { found: err.foundName, expected: expectId ?? '' });
    }
    // Gzip around something that is not an archive: the same file as one that is not gzip at all.
    if (err instanceof NotAPluginArchiveError) return notAPluginFile();
    const msg = err instanceof Error ? err.message : 'Install failed';
    if (/already installed/i.test(msg)) return refuse(409, msg, 'plugins.alreadyInstalled');
    if (/needs Home Screens/i.test(msg)) return refuse(400, msg, 'plugins.needsNewerHost');
    // `detail` is the hub's own reason (what is missing from the file), in
    // English for the plugin's author: the editor shows it under the plain
    // sentence only with advanced options (plugin developer mode) on.
    return NextResponse.json({ error: msg, code: 'plugins.notAPluginFile', detail: msg }, { status: 400 });
  };

  if (checkOnly) {
    try {
      const { manifest, installed } = await inspectPluginTarball(buffer);
      if (expectId !== undefined && manifest.id !== expectId) {
        throw new DifferentPluginError(manifest.id, manifest.name, expectId);
      }
      if (installed && installed.source !== 'external') {
        return refuse(
          409,
          `A marketplace plugin with ID '${manifest.id}' is already installed. Uninstall it first to use this file in its place.`,
          'plugins.alreadyInstalled',
        );
      }
      return NextResponse.json({
        ok: true,
        sha256,
        plugin: {
          id: manifest.id,
          name: manifest.name,
          moduleType: manifest.moduleType,
          description: manifest.description,
          author: manifest.author,
          version: manifest.version,
          license: manifest.license,
          permissions: manifest.permissions ?? [],
          secrets: manifest.secrets ?? [],
          requiresConnection: Boolean(manifest.auth),
        },
        installedVersion: installed?.version ?? null,
      });
    } catch (err) {
      return failure(err);
    }
  }

  if (expectSha !== undefined && expectSha !== sha256) {
    return refuse(409, 'That is not the file that was checked. Choose the file again.', 'plugins.fileChanged');
  }

  try {
    const { pluginId, version } = await installPluginFromFile(buffer, { expectId });
    audit({ action: 'plugin_install_file', pluginId, version, sha256 }, request);
    return NextResponse.json({ ok: true, pluginId, version, sha256 });
  } catch (err) {
    return failure(err);
  }
}, 'Failed to install plugin from file');
