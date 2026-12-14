/**
 * Every image and video format the media library knows, and the size caps
 * uploads and imports are held to. Pure data, so the phone and the editor can
 * check a file before sending it with the same numbers the hub enforces.
 *
 * The upload gate, the folder listings, the served content-type and the usage
 * scan all derive from these two tables, so adding a format here is the whole
 * change (svg once landed in three of four places and folder counts disagreed
 * with folder listings).
 */

export const IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  // JPEG spellings some cameras and sites produce; all are image/jpeg.
  '.jfif': 'image/jpeg',
  '.pjpeg': 'image/jpeg',
  '.pjp': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

export const VIDEO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

function extensionPattern(table: Readonly<Record<string, string>>): RegExp {
  return new RegExp(`\\.(${Object.keys(table).map((ext) => ext.slice(1)).join('|')})$`, 'i');
}

/** Filename tests for library entries (case-insensitive, extension only). */
export const IMAGE_FILE_RE = extensionPattern(IMAGE_MIME_BY_EXT);
export const VIDEO_FILE_RE = extensionPattern(VIDEO_MIME_BY_EXT);

/**
 * The moving half of a Live Photo, written beside its still as
 * `<same name>.live.mov`.
 *
 * It stays an ordinary library video in every other respect: it is listed,
 * counted, backed up, moved and deleted like any other file, and the only
 * thing this name buys is that a slideshow showing the still plays it over
 * the top. Hiding it instead meant every count, size, move, delete and
 * backup needed a special case, and the ones that were missed lost files.
 *
 * The suffix is explicit rather than matching on a shared base name,
 * because a plain camera dump legitimately holds `IMG_1234.JPG` next to
 * `IMG_1234.MOV` as two separate things a household wants shown
 * separately. Pairing those by name would silently swallow the video.
 */
export const LIVE_COMPANION_RE = /\.live\.(mp4|mov)$/i;

/**
 * The companion names a still could have, in the order to look for them.
 *
 * Both containers, because Apple hands these out as QuickTime: a Live Photo
 * clip is H.264 video and AAC audio, which every browser plays, wrapped in a
 * `qt  ` container rather than an MP4 one. Renaming it `.mp4` would make the
 * serve route declare `video/mp4` over QuickTime bytes, so it keeps `.mov`
 * and the type that goes with it. `.mp4` is accepted for anything that does
 * arrive in the other container.
 *
 * Never gate playback on `canPlayType`. Chromium answers `''` for
 * `video/quicktime`, and for it with the codecs spelled out, yet plays the
 * file anyway: it reads the container rather than trusting the declared
 * type. Measured on a Raspberry Pi 5 (Chromium 156, Debian 13) against a
 * real clip served as `video/quicktime` over HTTP, which reached
 * `readyState` 4 at 720x960. A capability check added here later would
 * turn every Live Photo back into a still and read as a pairing bug.
 */
export function liveCompanionsFor(stillName: string): string[] {
  const base = stillName.replace(/\.[^.]+$/, '');
  return [`${base}.live.mov`, `${base}.live.mp4`];
}

/**
 * One pass over a folder's names, giving back a lookup from a still to the
 * clip beside it.
 *
 * The one place the pairing rule lives, so a folder of 840 pictures costs
 * one pass rather than a scan per picture.
 *
 * Keyed on the lowercased name so a clip a Mac wrote as `IMG_1.live.MOV` is
 * found by the same single lookup.
 */
export function clipIndex(names: Iterable<string>): (stillName: string) => string | undefined {
  const byLower = new Map<string, string>();
  // How many stills in this folder would claim each clip. Two pictures can:
  // `a.jpg` and `a.png` both resolve to `a.live.mov`, and on a case-sensitive
  // disk so do `IMG_1.JPG` and `IMG_1.jpg`. There is no way to tell whose
  // moment it was, so a contested clip moves nothing: playing it over both
  // pictures would put one photo's movement over the other's.
  const claims = new Map<string, number>();
  const stills: string[] = [];
  for (const name of names) {
    if (LIVE_COMPANION_RE.test(name)) byLower.set(name.toLowerCase(), name);
    // Only a picture owns a clip. A camera saves IMG_1.JPG beside IMG_1.MOV,
    // and counting that video as a claimant would make the clip contested
    // and leave the photograph without its motion.
    else if (mediaKindOf(name) === 'image') stills.push(name);
  }
  for (const still of stills) {
    for (const candidate of liveCompanionsFor(still)) {
      const key = candidate.toLowerCase();
      if (byLower.has(key)) { claims.set(key, (claims.get(key) ?? 0) + 1); break; }
    }
  }
  return (stillName) => {
    // Only a picture has a clip. A video called IMG_1.MOV would otherwise
    // find IMG_1.live.mov and claim it for no still at all.
    if (mediaKindOf(stillName) !== 'image') return undefined;
    for (const candidate of liveCompanionsFor(stillName)) {
      const key = candidate.toLowerCase();
      const found = byLower.get(key);
      if (found) return (claims.get(key) ?? 0) > 1 ? undefined : found;
    }
    return undefined;
  };
}

/**
 * The renames that pair a folder's Live Photos as an iPhone exports them:
 * `IMG_1234.JPG` beside `IMG_1234.MOV`, which plays as a slide of its own
 * until it is called `IMG_1234.live.mov`. A video is paired only with the one
 * picture of its name that has no clip yet, and never onto a name already
 * taken. Names within one folder.
 */
export function unpairedLiveClips(names: readonly string[]): { from: string; to: string }[] {
  const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');
  const taken = new Set(names.map((name) => name.toLowerCase()));
  const clipFor = clipIndex(names);
  const pictures = new Map<string, string[]>();
  for (const name of names) {
    if (mediaKindOf(name) !== 'image') continue;
    const stem = stemOf(name).toLowerCase();
    pictures.set(stem, [...(pictures.get(stem) ?? []), name]);
  }
  const renames: { from: string; to: string }[] = [];
  // One clip per picture: a second video of its name stays a video.
  const claimed = new Set<string>();
  for (const name of names) {
    const video = /\.(mov|mp4)$/i.exec(name);
    if (!video || LIVE_COMPANION_RE.test(name)) continue;
    const stem = stemOf(name).toLowerCase();
    const owners = pictures.get(stem) ?? [];
    // Two pictures of one name: no way to tell whose moment it was.
    if (owners.length !== 1 || clipFor(owners[0]) || claimed.has(stem)) continue;
    claimed.add(stem);
    const to = `${stemOf(name)}.live.${video[1].toLowerCase()}`;
    if (taken.has(to.toLowerCase())) continue;
    taken.add(to.toLowerCase());
    renames.push({ from: name, to });
  }
  return renames;
}

/**
 * How many of `paths` are pictures with a Live Photo clip beside them, among
 * the library's `allPaths`: the clips that go with them when they are moved
 * or deleted.
 */
export function picturesWithClips(paths: readonly string[], allPaths: readonly string[]): number {
  const folderOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const nameOf = (p: string) => p.slice(p.lastIndexOf('/') + 1);
  const indexes = new Map<string, (stillName: string) => string | undefined>();
  let count = 0;
  for (const p of paths) {
    const folder = folderOf(p);
    let clipFor = indexes.get(folder);
    if (!clipFor) {
      clipFor = clipIndex(allPaths.filter((other) => folderOf(other) === folder).map(nameOf));
      indexes.set(folder, clipFor);
    }
    if (clipFor(nameOf(p))) count += 1;
  }
  return count;
}

/**
 * Files to upload with each Live Photo clip after everything else, so the
 * picture it belongs to has landed (and has its final name) before the clip
 * is sent. Otherwise in the order given.
 */
export function companionsLast<T extends { name: string }>(files: readonly T[]): T[] {
  return [
    ...files.filter((file) => !LIVE_COMPANION_RE.test(file.name)),
    ...files.filter((file) => LIVE_COMPANION_RE.test(file.name)),
  ];
}

/**
 * Keeps a Live Photo's two halves paired when they are uploaded one file at
 * a time. A picture whose name is already taken in the folder is saved under
 * the next free name (`IMG_1234-2.jpg`, two family iPhones both make an
 * IMG_1234), and its clip has to follow it there, or it pairs with the
 * other, unrelated picture or with nothing.
 *
 * Tell it where each picture `landed`; ask `nameFor` before sending a clip.
 */
export function liveUploadPairing() {
  const stemOf = (name: string) => name.replace(/\.[^.]+$/, '');
  // Keyed on the lowercased name the picture was sent as.
  const savedStems = new Map<string, string>();
  return {
    landed(sentName: string, savedName: string): void {
      if (mediaKindOf(sentName) !== 'image') return;
      savedStems.set(stemOf(sentName).toLowerCase(), stemOf(savedName));
    },
    nameFor(fileName: string): string {
      const live = LIVE_COMPANION_RE.exec(fileName);
      if (!live) return fileName;
      const saved = savedStems.get(fileName.slice(0, live.index).toLowerCase());
      return saved ? `${saved}${live[0]}` : fileName;
    },
  };
}

/** MIME types uploads may declare, one per distinct format. */
export const IMAGE_MIME_TYPES: readonly string[] = [...new Set(Object.values(IMAGE_MIME_BY_EXT))];
export const VIDEO_MIME_TYPES: readonly string[] = [...new Set(Object.values(VIDEO_MIME_BY_EXT))];

const VIDEO_ACCEPT = VIDEO_MIME_TYPES.join(',');

/**
 * What a file picker that adds to the library offers. The editor's pickers
 * take any picture (`image/*`). The phone lists its picture types one by
 * one instead, which is what makes an iPhone hand over a HEIC photo as a
 * JPEG; the two spellings are both on purpose.
 */
export const LIBRARY_PICKER_ACCEPT = {
  image: 'image/*',
  video: VIDEO_ACCEPT,
  both: `image/*,${VIDEO_ACCEPT}`,
  phone: `${IMAGE_MIME_TYPES.filter((type) => type !== 'image/svg+xml').join(',')},${VIDEO_ACCEPT}`,
} as const;

/** Whether a picked file is a video, by its declared type or, failing that, its name. */
export function isVideoUpload(file: { type: string; name: string }): boolean {
  return file.type.startsWith('video/') || mediaKindOf(file.name) === 'video';
}

/** Whether a library file is a picture or a video, by its name; null for anything else. */
export function mediaKindOf(fileName: string): 'image' | 'video' | null {
  if (IMAGE_FILE_RE.test(fileName)) return 'image';
  if (VIDEO_FILE_RE.test(fileName)) return 'video';
  return null;
}

/** Size caps shared by uploads and imports. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB per image file
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024; // 200 MB per video file

/** Server-fetched images (iCloud imports, background rotation) get a higher
 *  ceiling than uploads: Apple originals (48 MP photos) legitimately exceed
 *  10 MB. */
export const MAX_IMPORT_IMAGE_BYTES = 50 * 1024 * 1024;

/**
 * Raster pictures and videos a download may be saved as, by the media type a
 * server answered with. SVG is left out on purpose: a picture fetched from
 * another service is only ever a photo, and an SVG from elsewhere could carry
 * script. TIFF, HEIC and BMP are left out because the display can't show
 * them; saving their bytes under `.jpg` gave the wall JPEG headers over TIFF
 * data and a broken picture.
 */
const EXTENSION_BY_CONTENT_TYPE: Readonly<Record<string, string>> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
};

/**
 * The extension to save a download under, from its Content-Type (parameters
 * such as `; charset=binary` ignored), or null when the type is not one the
 * display can show. `kind` limits the answer to pictures or videos.
 */
export function extensionForContentType(contentType: string | null | undefined, kind?: 'image' | 'video'): string | null {
  const mediaType = (contentType ?? '').split(';')[0].trim().toLowerCase();
  const ext = EXTENSION_BY_CONTENT_TYPE[mediaType];
  if (!ext) return null;
  if (kind && !mediaType.startsWith(`${kind}/`)) return null;
  return ext;
}

/** How much of a picture's start `sniffImageContentType` needs. */
export const PICTURE_HEAD_BYTES = 12;

/**
 * What a raster picture is, read from its first bytes, as the media type a
 * browser would be told; null when they are not one of the formats above.
 * For a server that answers every file as `application/octet-stream` (the
 * newer iCloud shared albums and some picture archives do), where the
 * Content-Type says nothing.
 */
export function sniffImageContentType(head: Uint8Array): string | null {
  const starts = (bytes: readonly number[], at = 0) => bytes.every((byte, i) => head[at + i] === byte);
  const ascii = (text: string, at: number) => starts([...text].map((char) => char.charCodeAt(0)), at);
  if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (ascii('GIF87a', 0) || ascii('GIF89a', 0)) return 'image/gif';
  if (ascii('RIFF', 0) && ascii('WEBP', 8)) return 'image/webp';
  if (ascii('ftypavif', 4) || ascii('ftypavis', 4)) return 'image/avif';
  return null;
}

/** How much of a file's start `contentMatchesName` reads: room for an SVG's XML prologue. */
export const MEDIA_HEAD_BYTES = 16 * 1024;

const ascii = (head: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...head.subarray(at, at + length));

/** HEIF stills (an iPhone's HEIC photos): a picture format the wall cannot show. */
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'mif2']);

/** Top-level QuickTime atoms an older `.mov` can open with instead of `ftyp`. */
const QUICKTIME_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

/**
 * The XML that may stand before an SVG's root element (byte order mark,
 * declaration, comments, doctype), then the root itself.
 */
const SVG_START_RE = /^﻿?\s*(?:<\?[\s\S]*?\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^[>]*(?:\[[\s\S]*?\])?\s*>\s*)*<svg[\s>/]/i;

/**
 * What a file is by its own first bytes: a raster picture, an SVG drawing, a
 * video, or null for anything else (text, a document, a HEIC photo).
 */
function mediaKindOfContent(head: Uint8Array): 'image' | 'svg' | 'video' | null {
  if (head.length >= 12 && ascii(head, 4, 4) === 'ftyp') {
    // An ISO media file: an AVIF picture, a HEIF photo or an MP4 or QuickTime
    // video, told apart by the brands its first box lists.
    const boxEnd = Math.min(head.length, new DataView(head.buffer, head.byteOffset).getUint32(0));
    const brands = [ascii(head, 8, 4)];
    for (let at = 16; at + 4 <= boxEnd; at += 4) brands.push(ascii(head, at, 4));
    if (brands.some((brand) => brand === 'avif' || brand === 'avis')) return 'image';
    if (brands.some((brand) => HEIF_BRANDS.has(brand))) return null;
    return 'video';
  }
  if (head.length >= 8 && QUICKTIME_ATOMS.has(ascii(head, 4, 4))) return 'video';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'video';
  if (sniffImageContentType(head)) return 'image';
  if (SVG_START_RE.test(new TextDecoder().decode(head))) return 'svg';
  return null;
}

/**
 * Whether a file's first bytes are the kind of thing its name says. A file
 * that is not a picture or video at all (a text file renamed `.jpg`) would
 * be kept, then show as a broken tile and a blank wall.
 *
 * The kind has to match, not the exact format: browsers read a picture's or
 * a video's own bytes to draw it, so a WebP a website saved as `.jpg` shows
 * and is let in. An SVG is the exception, drawn only when the browser is
 * told it is one, so an `.svg` must be an SVG and nothing else may claim to be.
 */
export function contentMatchesName(fileName: string, head: Uint8Array): boolean {
  const named = /\.svg$/i.test(fileName) ? 'svg' : mediaKindOf(fileName);
  return named !== null && mediaKindOfContent(head) === named;
}

/**
 * The media type of a picture the display can show: the one its server
 * declared when that names such a picture, otherwise what its first bytes
 * say, otherwise null. The one rule for "what is this download" where the
 * answer is a picture; `identifyDownload` (library-files.ts) applies it to a
 * download that is saved, and the routes that hand bytes straight to a
 * browser apply it to the bytes they hold.
 */
export function pictureContentType(declared: string | null | undefined, head: Uint8Array): string | null {
  if (declared && extensionForContentType(declared, 'image')) return declared;
  return sniffImageContentType(head);
}
