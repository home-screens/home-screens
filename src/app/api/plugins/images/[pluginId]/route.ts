import { requirePluginOffered } from '@/lib/plugins';
import { NextResponse } from 'next/server';
import { parseJsonBody, withDisplayAuth } from '@/lib/api-utils';
import { pluginImageAnswer, pluginImageUrls } from '@/lib/plugin-image-http';
import { savePluginImage, type SaveImageRequest } from '@/lib/plugin-image-save';
import { listPluginImages, removePluginImage, requireStoragePlugin } from '@/lib/plugin-storage';
import { pluginStorageError, requireStorageKey } from '@/lib/plugin-storage-rules';

export const dynamic = 'force-dynamic';

/** An address with a long signature, its headers and the names of saved keys. */
const SAVE_BODY_BYTES = 32 * 1024;

type RouteContext = { params: Promise<{ pluginId: string }> };

export const GET = withDisplayAuth<RouteContext>(async (_request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  await requireStoragePlugin(pluginId);
  return NextResponse.json({ images: await pluginImageUrls(pluginId, await listPluginImages(pluginId)) });
}, 'Failed to list plugin pictures');

/** Download a picture and keep it under `key`. A key that has one already answers it, unless `replace` is true. */
export const POST = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  await requireStoragePlugin(pluginId);
  const body = await parseJsonBody<Partial<SaveImageRequest> & { key?: unknown; replace?: unknown }>(request, { maxBytes: SAVE_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const key = requireStorageKey(body?.key);
  if (typeof body.url !== 'string' || !body.url) throw pluginStorageError('bad-value', 'url is required');
  const image = await savePluginImage(pluginId, key, { ...body, url: body.url }, body.replace === true);
  return NextResponse.json({ image: await pluginImageAnswer(pluginId, key, image) });
}, 'Failed to save the picture');

export const DELETE = withDisplayAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  await requireStoragePlugin(pluginId);
  await removePluginImage(pluginId, requireStorageKey(request.nextUrl.searchParams.get('key')));
  return NextResponse.json({ ok: true });
}, 'Failed to remove the picture');
