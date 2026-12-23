import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';
import { withAuth, withDisplayAuth, parseJsonBody } from '@/lib/api-utils';
import { listLibraryFolder, safeLibraryPath, writeLibraryFile } from '@/lib/library-files';
import {
  IMAGE_FILE_RE,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  VIDEO_FILE_RE,
  VIDEO_MIME_TYPES,
} from '@/lib/media-formats';
import { phoneBehind } from '@/lib/auth';
import { addToLibrary, refuseFile } from '@/lib/library-uploads';
import { mintMediaToken } from '@/lib/media-token';
import { updateConfigAtomic } from '@/lib/config';
import { blockedRemovals, scanMediaUsage, type MediaUse } from '@/lib/media-usage';
import { LIBRARY_REVISION_HEADER, bumpLibraryRevision, libraryRevision } from '@/lib/library-revision';
import { referencedRotationFiles, rotationCacheStore } from '@/lib/background-rotation-cache';
import { removeThumbnails } from '@/lib/thumbnails';
import { extensionOf, fileNameOf, folderOf, isRotationFile, serveUrlFor } from '@/lib/media-paths';
import { listLibraryMedia } from '@/lib/photo-sources/library';
import { isMediaTypes } from '@/lib/photo-source';
import { enqueueCommand } from '@/lib/display-commands';
import { clipIndex } from '@/lib/media-formats';
import type { MediaListItem } from '@/types/config';

export const dynamic = 'force-dynamic';

export const GET = withDisplayAuth(async (request: NextRequest) => {
  const directory = request.nextUrl.searchParams.get('directory') || '';
  const media = request.nextUrl.searchParams.get('media');
  if (media && !['photos', 'videos', 'both'].includes(media)) {
    return NextResponse.json({ error: 'Invalid media parameter' }, { status: 400 });
  }

  // `file=` is a point lookup: resolve one known relative path to a
  // single-item MediaListItem[] (always the typed shape, never the legacy
  // string[]) without enumerating (or minting tokens for) its whole
  // directory. Missing or media-filtered files return [] like an empty list.
  const file = request.nextUrl.searchParams.get('file');
  if (file) {
    const resolved = safeLibraryPath(file);
    if (!resolved) {
      return NextResponse.json({ error: 'Invalid file' }, { status: 400 });
    }
    const isVideo = VIDEO_FILE_RE.test(file);
    const isImage = IMAGE_FILE_RE.test(file);
    const matchesMedia = media === 'videos' ? isVideo : media === 'photos' ? isImage : isVideo || isImage;
    if (!matchesMedia) return NextResponse.json([]);
    try {
      if (!(await fs.stat(resolved)).isFile()) return NextResponse.json([]);
    } catch {
      return NextResponse.json([]);
    }
    let url = `/api/backgrounds/serve?file=${encodeURIComponent(file)}`;
    if (isVideo) {
      // Bind the token to the same `file` value the serve route reads back.
      const token = await mintMediaToken(file);
      if (token) url += `&mt=${encodeURIComponent(token)}`;
    }
    const item: MediaListItem = { url, type: isVideo ? 'video' : 'image' };
    return NextResponse.json([item]);
  }

  // Which library revision this list reflects, taken before the folder is
  // read so the list is at least that new.
  const listHeaders = { [LIBRARY_REVISION_HEADER]: libraryRevision() };
  // The same listing a library slideshow plays (photo-sources/library), so
  // the editor's grid and the wall can never disagree about a folder. Live
  // Photos stay unpaired here: the library shows every file it holds, the
  // moving half of a Live Photo included, so it can be seen and deleted.
  const items = await listLibraryMedia(directory, isMediaTypes(media) ? media : 'photos');
  if (!items) return NextResponse.json({ error: 'Invalid directory' }, { status: 400 });
  return NextResponse.json(items, { headers: listHeaders });
}, 'Failed to list backgrounds');

/**
 * Overwrite one library file with an upload of the same type. The name (and
 * so every reference to it) stays; the extension must match because the
 * references carry it. Written beside the original and renamed over it, so
 * a display fetching mid-upload sees the old file or the new one, never a
 * partial one.
 */
async function replaceLibraryFile(target: string, files: File[]): Promise<NextResponse> {
  if (files.length !== 1) {
    return NextResponse.json({ error: 'Pick one file to replace with' }, { status: 400 });
  }
  const file = files[0];
  const relativePath = libraryRelativePath(fileNameOf(target), folderOf(target));
  const filePath = relativePath ? safeLibraryPath(relativePath) : null;
  if (!relativePath || !filePath) {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
  }
  try {
    if (!(await fs.stat(filePath)).isFile()) throw new Error('not a file');
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }
  const ext = extensionOf(relativePath);
  if (extensionOf(file.name) !== ext) {
    return NextResponse.json(
      { error: `The new file needs to end in ${ext} like the one it replaces`, code: 'library.replaceKind', params: { ext } },
      { status: 400 },
    );
  }
  const isVideo = VIDEO_MIME_TYPES.includes(file.type);
  const refused = await refuseFile(file);
  if (refused) return refused;
  const maxSize = isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  // Lands under the final name only once whole, so a replaced picture
  // stays whole until the new one is complete.
  await writeLibraryFile(filePath, file.stream(), maxSize);
  await removeThumbnails(relativePath);
  bumpLibraryRevision();
  // The wall keeps a picture in an <img> that never re-requests an unchanged
  // URL, and the config did not change, so nothing else would tell it. A
  // reload makes every display show the new file at once.
  enqueueCommand('all', 'reload');
  return NextResponse.json({ path: serveUrlFor(relativePath) });
}

export const POST = withAuth(async (request: NextRequest) => {
  // Reject oversized uploads before parsing: a genuinely oversized multipart
  // body makes request.formData() throw (surfacing as a 500), so the per-file
  // 413 below never runs for them. Capping the whole body at the video max
  // keeps "max 200 MB" truthful; the few hundred bytes of multipart overhead
  // only shave a byte-exact 200 MB file, which the friendly message still covers.
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_VIDEO_BYTES) {
    return NextResponse.json({ error: 'File too large (max 200 MB)', code: 'library.tooBigAll' }, { status: 413 });
  }

  const formData = await request.formData();
  const directory = (formData.get('directory') as string) || '';

  if (directory && !safeLibraryPath(directory)) {
    return NextResponse.json({ error: 'Invalid directory' }, { status: 400 });
  }

  const files = formData.getAll('file') as File[];

  if (files.length === 0 || !files[0]?.name) {
    return NextResponse.json({ error: 'No file provided' }, { status: 400 });
  }

  // An SVG can hold a script. A phone's own picker leaves them out, so one
  // that comes with a phone's sign-in was not picked by anybody in the family.
  const drawing = files.find((file) => /\.svg$/i.test(file.name) || file.type === 'image/svg+xml');
  if (drawing && await phoneBehind(request)) {
    return NextResponse.json({ error: `Invalid file type: ${drawing.name}`, code: 'library.badType', params: { name: drawing.name } }, { status: 400 });
  }

  // `replace=<library path>` swaps one existing file in place, keeping its
  // name so every screen and module that points at it keeps working.
  const replaceTarget = formData.get('replace');
  if (typeof replaceTarget === 'string' && replaceTarget) {
    return replaceLibraryFile(replaceTarget, files);
  }

  const added = await addToLibrary(directory, files);
  if (added instanceof NextResponse) return added;
  const uploadedPaths = added.map((file) => serveUrlFor(file));

  if (files.length === 1) {
    return NextResponse.json({ path: uploadedPaths[0] }, { status: 201 });
  }

  return NextResponse.json({ paths: uploadedPaths }, { status: 201 });
}, 'Failed to upload background');

/**
 * The library-relative path a DELETE body names, in the exact spelling the
 * inventory and the usage scan use (`folder/name`, no empty or dot segments),
 * or null when the directory carries a traversal or an absolute prefix. The
 * usage check keys on this string, so it must be the same string the
 * filesystem resolves; a trailing slash or `./` in `directory` would
 * otherwise slip a referenced file past the guard.
 */
function libraryRelativePath(file: string, directory: string | undefined): string | null {
  const segments = (directory ?? '').split('/').filter((seg) => seg !== '' && seg !== '.');
  if (segments.some((seg) => seg === '..')) return null;
  const base = path.basename(file);
  if (!base || base === '.' || base === '..') return null;
  return [...segments, base].join('/');
}

export const DELETE = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ file?: unknown; directory?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  const { file, directory } = body;
  if (!file || typeof file !== 'string') {
    return NextResponse.json({ error: 'file parameter required' }, { status: 400 });
  }
  if (directory != null && typeof directory !== 'string') {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
  }

  const relativePath = libraryRelativePath(file, directory ?? undefined);
  const filePath = relativePath ? safeLibraryPath(relativePath) : null;
  if (!relativePath || !filePath) {
    return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
  }

  try {
    await fs.access(filePath);
  } catch {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }

  // Refuse to delete a file a screen still depends on (a background, a day
  // rule, a single-photo module) or the last picture a slideshow has to
  // show: a stale page or a quick edit must never blank a screen. The rest
  // of a slideshow's pictures can go; the wall skips a picture that vanishes.
  // The check and the unlink run inside the queued config update, so an
  // editor save adding a reference, or a second delete emptying the same
  // slideshow, cannot land between them.
  const outcome: { refusal?: MediaUse[]; clip?: string } = {};
  await updateConfigAtomic(async (config) => {
    // The whole folder, not just this file: a slideshow's last picture is
    // only "last" relative to the others still in it.
    const known = new Set([relativePath, ...await listLibraryFolder(folderOf(relativePath))]);
    const usage = scanMediaUsage(config, known);
    const blocking = blockedRemovals(usage, [relativePath], 'delete').get(relativePath);
    if (blocking) {
      outcome.refusal = blocking;
      return config;
    }
    // Rotation files are owned by the background rotation, which records them
    // in its own cache rather than in the config. One a screen is showing right
    // now must survive too; the rotation prunes the rest itself.
    if (isRotationFile(relativePath)) {
      const referenced = referencedRotationFiles(await rotationCacheStore.read());
      if (referenced.has(relativePath)) {
        outcome.refusal = [{ kind: 'rotation', configPath: 'rotation' }];
        return config;
      }
    }
    await fs.unlink(filePath);
    // A Live Photo's clip is its picture's movement: left behind, it played
    // as a three-second video slide. It goes too, unless a screen uses it
    // as a video of its own.
    const folder = folderOf(relativePath);
    const clipName = clipIndex([...known].map(fileNameOf))(path.basename(relativePath));
    const clip = clipName ? (folder ? `${folder}/${clipName}` : clipName) : null;
    const clipPath = clip ? safeLibraryPath(clip) : null;
    if (clip && clipPath && !blockedRemovals(usage, [clip], 'delete').has(clip)) {
      await fs.unlink(clipPath).catch(() => { /* already gone */ });
      outcome.clip = clip;
    }
    return config;
  });
  if (outcome.refusal) {
    return NextResponse.json({ error: 'in use', usage: outcome.refusal }, { status: 409 });
  }

  await removeThumbnails(relativePath);
  if (outcome.clip) await removeThumbnails(outcome.clip);
  bumpLibraryRevision();
  return NextResponse.json({ deleted: path.basename(relativePath), ...(outcome.clip ? { clip: path.basename(outcome.clip) } : {}) });
}, 'Failed to delete background');
