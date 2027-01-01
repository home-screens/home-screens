import { requirePluginOffered } from '@/lib/plugins';
import { NextResponse } from 'next/server';
import { parseJsonBody, withDisplayAuth } from '@/lib/api-utils';
import { holdsEtag, revalidatedHeaders } from '@/lib/file-etag';
import { createPluginRateLimit } from '@/lib/plugin-rate-limit';
import { listPluginData, pluginDataEtag, readPluginData, removePluginData, requireStoragePlugin, writePluginData } from '@/lib/plugin-storage';
import { PLUGIN_STORAGE_LIMITS, pluginStorageError, requireStorageKey } from '@/lib/plugin-storage-rules';

export const dynamic = 'force-dynamic';

/** Twice what a plugin may keep, so the store's own limit is the one that answers. */
const DATA_BODY_BYTES = 2 * PLUGIN_STORAGE_LIMITS.dataBytes;

type RouteContext = { params: Promise<{ pluginId: string }> };

const writes = createPluginRateLimit();

/**
 * Count one change to the file. Every display runs the same plugin and saves
 * the same things, so a save that finds its value already there is not
 * counted: the limit is there for the SD card, and that save never reaches it.
 */
function countWrite(pluginId: string): void {
  if (!writes.take(pluginId, PLUGIN_STORAGE_LIMITS.dataWritesPerMinute)) {
    throw pluginStorageError('rate-limited', `A plugin can save ${PLUGIN_STORAGE_LIMITS.dataWritesPerMinute} times a minute`);
  }
}

/** `?key=` answers `{ entry }`, null when nothing is saved there. Without it, `{ entries }`, narrowed by `?prefix=`. */
export const GET = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  await requireStoragePlugin(pluginId);
  const asked = request.nextUrl.searchParams;
  const etag = await pluginDataEtag(pluginId, asked.toString());
  if (holdsEtag(request, etag)) return new NextResponse(null, { status: 304, headers: revalidatedHeaders(etag) });
  const body = asked.has('key')
    ? { entry: await readPluginData(pluginId, requireStorageKey(asked.get('key'))) }
    : { entries: await listPluginData(pluginId, asked.get('prefix') ?? '') };
  return NextResponse.json(body, { headers: revalidatedHeaders(etag) });
}, 'Failed to read plugin data');

export const PUT = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  await requireStoragePlugin(pluginId);
  const body = await parseJsonBody<{ key?: unknown; value?: unknown; ifRevision?: unknown }>(request, { maxBytes: DATA_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const key = requireStorageKey(body?.key);
  if (body.value === undefined) throw pluginStorageError('bad-value', 'A value is needed. Remove the key to have none.');
  const { ifRevision } = body;
  if (ifRevision !== undefined && ifRevision !== null && typeof ifRevision !== 'string') {
    throw pluginStorageError('bad-value', 'ifRevision is a revision that was read, or null');
  }
  const { revision } = await writePluginData(pluginId, key, body.value, ifRevision, () => countWrite(pluginId));
  return NextResponse.json({ revision });
}, 'Failed to save plugin data');

export const DELETE = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  await requireStoragePlugin(pluginId);
  await removePluginData(pluginId, requireStorageKey(request.nextUrl.searchParams.get('key')), () => countWrite(pluginId));
  return NextResponse.json({ ok: true });
}, 'Failed to remove plugin data');
