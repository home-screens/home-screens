import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { clampPhotoCount, isMediaTypes, parsePhotoSourceParams } from '@/lib/photo-source';
import { listPhotoSource, photoSourceErrorResponse } from '@/lib/photo-sources';
import { artCount } from '@/lib/photo-sources/art';
import { icloudOldLinkLastAdded } from '@/lib/icloud-media';
import { oneDriveFoldersFor } from '@/lib/onedrive-wall';
import { mayListImmichSource } from '@/lib/immich-wall';
import { LIBRARY_REVISION_HEADER, libraryRevision } from '@/lib/library-revision';

export const dynamic = 'force-dynamic';

/**
 * GET /api/photo-source/media?kind=<kind>&<source fields>&count=N&media=photos|videos|both
 *
 * A refresh of pictures for Photo Slideshow and Full-screen Photo, from any
 * photo source, always as MediaListItem[]. The source travels as the flat
 * query `photoSourceParams` writes. Sources that can't play video answer
 * pictures only; a library folder plays all of itself and ignores `count`.
 *
 * `info=count` (art) answers `{ count }`, how many paintings match, instead
 * of pictures. With `w` and `h` (a screen's size) the count keeps to the
 * source's screen-shape filter, as a rotating background does, and `shapes`
 * beside it says how many each choice of that filter would leave.
 * `info=lastAdded` (icloud) answers `{ lastAdded }`: when an old-style album
 * link last had something put in it, or null when that is not known.
 *
 * A library list carries the library revision it reflects, taken before the
 * folder is read, so a wall whose heartbeat names a newer one re-reads it.
 */
export const GET = withDisplayAuth(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const source = parsePhotoSourceParams(params);
  if (!source) return NextResponse.json({ error: 'Unknown photo source' }, { status: 400 });
  if (source.kind === 'onedrive') {
    const folders = await oneDriveFoldersFor(request);
    if (folders && !folders.has(source.folderId)) {
      return NextResponse.json({ error: 'That folder is not on any screen' }, { status: 403 });
    }
  }
  if (source.kind === 'immich' && !(await mayListImmichSource(request, source))) {
    return NextResponse.json({ error: 'That Immich source is not on any screen' }, { status: 403 });
  }
  const info = params.get('info');
  if (info) {
    if (source.kind === 'icloud' && info === 'lastAdded') {
      return NextResponse.json({ lastAdded: await icloudOldLinkLastAdded(source.albumUrl) });
    }
    if (source.kind !== 'art' || info !== 'count') return NextResponse.json({ error: 'Unknown info' }, { status: 400 });
    const w = Number(params.get('w'));
    const h = Number(params.get('h'));
    const canvas = Number.isInteger(w) && Number.isInteger(h) && w >= 100 && h >= 100 && w <= 20_000 && h <= 20_000 ? { w, h } : undefined;
    return NextResponse.json(await artCount(source, canvas));
  }
  const media = params.get('media') ?? 'photos';
  if (!isMediaTypes(media)) return NextResponse.json({ error: 'Invalid media parameter' }, { status: 400 });
  const count = clampPhotoCount(params.get('count'), source.kind);

  const headers: Record<string, string> = {};
  if (source.kind === 'library') headers[LIBRARY_REVISION_HEADER] = libraryRevision();
  try {
    const items = await listPhotoSource(source, count, media);
    return NextResponse.json(items, { headers });
  } catch (error) {
    const explained = photoSourceErrorResponse(error);
    if (explained) return explained;
    throw error;
  }
}, 'Failed to load photos');
