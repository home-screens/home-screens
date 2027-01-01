import { requirePluginOffered } from '@/lib/plugins';
import { NextResponse } from 'next/server';
import { promises as fs } from 'node:fs';
import { withMediaTokenAuth } from '@/lib/api-utils';
import { pluginImageResource } from '@/lib/plugin-image-http';
import { pluginImageFile } from '@/lib/plugin-storage';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ pluginId: string }> };

/** The plugin id in `/api/plugins/images/<pluginId>/serve`. */
const pluginIdIn = (pathname: string): string => decodeURIComponent(pathname.split('/').at(-2) ?? '');

/**
 * One saved picture by its content hash. Always WebP, because that is all the
 * store writes. A hash names exactly one set of bytes, so the browser may
 * keep the answer for good.
 */
export const GET = withMediaTokenAuth<RouteContext>(async (request, ctx) => {
  const { pluginId } = await ctx.params;
  await requirePluginOffered(pluginId);
  const file = pluginImageFile(pluginId, request.nextUrl.searchParams.get('h') ?? '');
  if (!file) return NextResponse.json({ error: 'Invalid picture' }, { status: 400 });
  let data: Buffer;
  try {
    data = await fs.readFile(file);
  } catch {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(data), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}, 'Failed to load the picture', (request) => pluginImageResource(pluginIdIn(request.nextUrl.pathname)));
