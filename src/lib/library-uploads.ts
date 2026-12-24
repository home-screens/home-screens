/** What the picture library takes, and how a new file gets into it: for the upload page and the phone app alike. */
import { promises as fs } from 'fs';
import path from 'path';
import { NextResponse } from 'next/server';
import { libraryRoot, safeLibraryPath, writeLibraryFile } from './library-files';
import { bumpLibraryRevision } from './library-revision';
import {
  IMAGE_FILE_RE,
  IMAGE_MIME_TYPES,
  LIVE_COMPANION_RE,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MEDIA_HEAD_BYTES,
  VIDEO_FILE_RE,
  VIDEO_MIME_TYPES,
  contentMatchesName,
} from './media-formats';
import { ROTATION_FILE_RE } from './media-paths';
import { svgDeclaresSize } from './svg-intrinsic-size';

function sanitizeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * An SVG with no viewBox and no absolute width/height has no shape the
 * browser can scale, so it stretches to whatever box it is painted in (a day
 * cell at "Picture size 40", a screen background). Refuse it with a plain
 * explanation rather than store a picture that only looks right by accident.
 */
async function svgSizeProblem(file: File): Promise<NextResponse | null> {
  if (file.type !== 'image/svg+xml') return null;
  if (svgDeclaresSize(await file.text())) return null;
  return NextResponse.json(
    { error: `${file.name} has no size information. Add a viewBox to the SVG and try again.`, code: 'library.svgNoSize', params: { name: file.name } },
    { status: 400 },
  );
}

/** A file the library does not take, with the refusal code the editor and the phone phrase. */
export async function refuseFile(file: File): Promise<NextResponse | null> {
  const isVideo = VIDEO_MIME_TYPES.includes(file.type);
  const badType = () => NextResponse.json({ error: `Invalid file type: ${file.name}`, code: 'library.badType', params: { name: file.name } }, { status: 400 });
  // The name's ending decides how the file is later handed out, so it has to
  // be a picture or video ending too. The type alone is only what the
  // sender says it is: `page.html` sent as a PNG would be kept as a web page.
  const knownEnding = (isVideo ? VIDEO_FILE_RE : IMAGE_FILE_RE).test(file.name);
  if ((!isVideo && !IMAGE_MIME_TYPES.includes(file.type)) || !knownEnding) return badType();
  if (file.size > (isVideo ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
    return NextResponse.json(
      { error: `File too large: ${file.name} (max ${isVideo ? '200 MB' : '10 MB'})`, code: 'library.tooBig', params: { name: file.name } },
      { status: 413 },
    );
  }
  // The type and the name are both labels; the file's own first bytes say
  // whether it really is a picture or a video.
  const head = new Uint8Array(await file.slice(0, MEDIA_HEAD_BYTES).arrayBuffer());
  if (!contentMatchesName(file.name, head)) return badType();
  return svgSizeProblem(file);
}

/**
 * How the library names the `n`th file that wants to be called `name`:
 * `name-2`, `name-3`... before the extension. A Live Photo clip counts
 * `.live.mov` as its extension, so it becomes `IMG_1234-2.live.mov` and still
 * pairs with `IMG_1234-2.jpg`; `IMG_1234.live-2.mov` would pair with nothing.
 */
export function numberedName(name: string, n: number): string {
  if (n === 1) return name;
  const ext = LIVE_COMPANION_RE.exec(name)?.[0] ?? path.extname(name);
  return `${name.slice(0, name.length - ext.length)}-${n}${ext}`;
}

/** `name`, or the first numbered one that is not taken in `dir`. */
async function freeName(dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = numberedName(name, n);
    try {
      await fs.access(path.join(dir, candidate));
    } catch {
      return candidate;
    }
  }
}

/**
 * Adds files to a library folder ('' for the top), which the caller has
 * checked. Answers their library paths, or the refusal of the first one the
 * library does not take, with none of them added.
 */
export async function addToLibrary(folder: string, files: readonly File[]): Promise<string[] | NextResponse> {
  for (const file of files) {
    const refused = await refuseFile(file);
    if (refused) return refused;
  }

  // The top-level `rotation-` names belong to the background rotation, which
  // prunes anything unreferenced under that prefix; a user file there would
  // be listed nowhere and deleted on the next rotation.
  if (!folder) {
    const reserved = files.find((file) => ROTATION_FILE_RE.test(sanitizeName(file.name)));
    if (reserved) {
      return NextResponse.json(
        { error: `Names starting with "rotation-" are kept for rotating backgrounds. Please rename ${reserved.name} and try again.`, code: 'library.reservedName', params: { name: reserved.name } },
        { status: 400 },
      );
    }
  }

  const dir = folder ? safeLibraryPath(folder) : libraryRoot();
  if (!dir) return NextResponse.json({ error: 'Invalid directory' }, { status: 400 });
  await fs.mkdir(dir, { recursive: true });

  const added: string[] = [];
  for (const file of files) {
    // A name already in the folder keeps its file: screens and slideshows point
    // at it, and a different picture with the same name (two cameras both make
    // IMG_0001.jpg) must not replace it. The new one gets the next free name.
    const name = await freeName(dir, sanitizeName(file.name));
    // Stream to disk in chunks. Parsing the form already holds the one
    // unavoidable in-memory copy; buffering again via arrayBuffer() would
    // peak at 2-3x the file size, enough to OOM a Pi hub on a 200 MB video.
    await writeLibraryFile(path.join(dir, name), file.stream(), VIDEO_MIME_TYPES.includes(file.type) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES);
    added.push(folder ? `${folder}/${name}` : name);
  }
  bumpLibraryRevision();
  return added;
}
