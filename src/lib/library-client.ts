'use client';

import { editorFetch, isSessionExpired as isSessionExpiredError, sessionExpired } from '@/lib/editor-fetch';
import { readJson, refusalMessage, refusalSentence } from '@/lib/hub-request';
import type { TranslateFn } from '@/i18n/types';
import { refusalFromBody, type RefusalParams } from '@/lib/refusal';
import type { MediaUse } from '@/lib/media-usage';
import { displayCache } from '@/lib/display-cache';
import { PHOTO_SOURCE_MEDIA_PATH } from '@/lib/photo-source';
import { MAX_IMAGE_BYTES, companionsLast, isVideoUpload, liveUploadPairing } from '@/lib/media-formats';
import { downscaleForUpload } from '@/lib/image-downscale';
import { fileNameOf } from '@/lib/media-paths';
import { isUnplayableVideo } from '@/lib/video-codec';

/**
 * Client-side counterpart to `library-files.ts` (the server's filesystem
 * plumbing): the media-library wire shapes and mutations shared by the
 * editor's `useImageLibrary` and the /remote Photos tab.
 */

/** One entry of `GET /api/backgrounds/directories`. */
export interface DirectoryInfo {
  name: string;
  path: string;
  imageCount: number;
}

/** The library-relative path a serve URL points at (its `file=` param,
 *  decoded), or null for anything that is not a library serve URL. */
export function libraryFileFromServeUrl(serveUrl: string): string | null {
  return new URL(serveUrl, 'http://localhost').searchParams.get('file') || null;
}

/** Outcome of one library delete, for every surface that offers one. */
export interface DeleteLibraryResult {
  ok: boolean;
  status: number;
  /** On a 409 the server refused because something still shows the file;
   *  this lists where, so the caller can say so instead of "failed". Empty
   *  for every other outcome. */
  usage: MediaUse[];
}

/**
 * Unique display names of the things still using a file (screens, modules'
 * screens), for a "still in use on X and Y" line. Empty when the server knew
 * only that the file is used, not by what.
 */
export function usageNames(usage: readonly MediaUse[]): string[] {
  return [...new Set(usage.map((use) => use.name).filter((name): name is string => !!name))];
}

/**
 * Delete one library file by its library-relative path (`folder/name`).
 * Splits it into the directory-plus-basename shape the DELETE endpoint
 * expects and folds the response into a `DeleteLibraryResult`. A network
 * failure or an expired session still throws, as `editorFetch` does.
 */
export async function deleteLibraryFile(libraryPath: string): Promise<DeleteLibraryResult> {
  const parts = libraryPath.split('/');
  const basename = parts.pop() || '';
  const directory = parts.join('/');

  const res = await editorFetch('/api/backgrounds', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file: basename, directory: directory || undefined }),
  });
  // 404: it is already gone, which is what was wanted anyway.
  if (res.ok || res.status === 404) return { ok: true, status: res.status, usage: [] };
  if (res.status === 409) {
    const body = (await res.json().catch(() => ({}))) as { usage?: unknown };
    return { ok: false, status: 409, usage: Array.isArray(body.usage) ? body.usage as MediaUse[] : [] };
  }
  return { ok: false, status: res.status, usage: [] };
}

/**
 * Delete a library file given its serve URL
 * (`/api/backgrounds/serve?file=<dir>/<name>`). Returns null without issuing
 * a request when the URL carries no `file` param.
 */
export async function deleteLibraryImage(imageUrl: string): Promise<DeleteLibraryResult | null> {
  const file = libraryFileFromServeUrl(imageUrl);
  if (!file) return null;
  return deleteLibraryFile(file);
}

/**
 * Outcome of a folder or move operation. On failure the hub's refusal code
 * and params ride along (`refusalText` phrases them); `error` is the hub's
 * English sentence, for logs.
 */
export interface LibraryActionResult<T = undefined> {
  ok: boolean;
  status: number;
  error?: string;
  code?: string;
  params?: RefusalParams;
  data?: T;
}

async function libraryAction<T>(url: string, method: string, body: unknown): Promise<LibraryActionResult<T>> {
  const res = await editorFetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await readJson(res)) as T | null;
  if (res.ok) return { ok: true, status: res.status, data: data ?? undefined };
  const refused = refusalFromBody(data, res.status, '');
  return {
    ok: false,
    status: res.status,
    error: refusalMessage(data, '') || undefined,
    ...(refused ? { code: refused.code, ...(refused.params ? { params: refused.params } : {}) } : {}),
  };
}

export interface MoveLibraryResult {
  moved: { from: string; to: string }[];
  /** Left behind: each is the last picture a slideshow has to show. */
  kept: { path: string; usage: MediaUse[] }[];
  rewritten: number;
  /** Config revision after the rewrite, so an editor copy can catch up. */
  revision: string;
  /** Config revision the rewrite was applied to. */
  previousRevision: string;
}

/** Move files into a folder ('' for the top level); references follow. */
export function moveLibraryFiles(files: string[], directory: string): Promise<LibraryActionResult<MoveLibraryResult>> {
  return libraryAction('/api/backgrounds/move', 'POST', { files, directory });
}

export interface PairLiveResult {
  /** Each video renamed to its picture's Live Photo clip. */
  paired: { from: string; to: string }[];
  rewritten: number;
  revision: string;
  previousRevision: string;
}

/** Pair a folder's iPhone exports ('' for the top level): each `IMG_1.MOV` beside `IMG_1.JPG` becomes its clip. */
export function pairLiveClips(directory: string): Promise<LibraryActionResult<PairLiveResult>> {
  return libraryAction('/api/backgrounds/pair-live', 'POST', { directory });
}

export function createLibraryFolder(name: string, parent?: string): Promise<LibraryActionResult<{ path: string }>> {
  return libraryAction('/api/backgrounds/directories', 'POST', parent ? { name, parent } : { name });
}

export interface RenameFolderResult {
  from: string;
  to: string;
  rewritten: number;
  revision: string;
  previousRevision: string;
}

/** Rename a folder in place; references to its files follow. */
export function renameLibraryFolder(path: string, name: string): Promise<LibraryActionResult<RenameFolderResult>> {
  return libraryAction('/api/backgrounds/directories', 'PATCH', { path, name });
}

/** Delete an empty folder; the server answers 409 while it holds files. */
export function deleteLibraryFolder(path: string): Promise<LibraryActionResult<{ deleted: string }>> {
  return libraryAction('/api/backgrounds/directories', 'DELETE', { path });
}

/** Outcome of one upload: the new file's serve URL, or the hub's reason. */
export interface UploadLibraryResult {
  ok: boolean;
  status: number;
  /** Serve URL of the stored file. */
  path?: string;
  error?: string;
  /** The hub's refusal code (`library.badType` for a file that is not a picture or video). */
  code?: string;
}

/**
 * Upload one file into a library folder ('' for the top level), reporting
 * bytes sent as they go: `fetch` cannot report upload progress, and a phone
 * sending a 60 MB video needs a real bar. An expired session sends the page
 * to the login screen and rejects with the same error `editorFetch` throws;
 * a dropped connection rejects too.
 */
export function uploadLibraryFile(
  file: File,
  directory: string,
  onProgress?: (sent: number, total: number) => void,
): Promise<UploadLibraryResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/backgrounds');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded, e.total);
    };
    xhr.onload = () => {
      if (xhr.status === 401) {
        reject(sessionExpired());
        return;
      }
      let body: { path?: unknown; error?: unknown; code?: unknown } = {};
      try {
        body = JSON.parse(xhr.responseText) as typeof body;
      } catch {
        // A proxy page or an empty answer: the status says enough.
      }
      const ok = xhr.status >= 200 && xhr.status < 300;
      resolve({
        ok,
        status: xhr.status,
        ...(ok && typeof body.path === 'string' ? { path: body.path } : {}),
        ...(!ok && typeof body.error === 'string' ? { error: body.error } : {}),
        ...(!ok && typeof body.code === 'string' ? { code: body.code } : {}),
      });
    };
    xhr.onerror = () => reject(new Error('Upload failed'));
    xhr.onabort = () => reject(new Error('Upload failed'));
    const form = new FormData();
    form.append('file', file);
    if (directory) form.append('directory', directory);
    xhr.send(form);
  });
}

/**
 * Forget every cached read of the library in this editor tab, after an
 * upload, delete, move or import: the library's own listings and every
 * stream that plays a library folder (the canvas preview of a slideshow).
 * Walls re-read through the library revision on their heartbeat instead.
 */
export function invalidateLibraryReads(): void {
  displayCache.invalidateByPrefix('/api/backgrounds');
  displayCache.invalidateByPrefix(PHOTO_SOURCE_MEDIA_PATH);
}

export interface UploadOutcome {
  /** Serve URLs of the files the hub took, in order. */
  uploaded: string[];
  /** Videos held back because the wall cannot play them (see `isUnplayableVideo`), by name. */
  unplayable: string[];
  /**
   * Every file that did not land, in order: the hub's answer (a refusal code
   * a surface phrases with `uploadFailureText`, which names the file) and
   * status, or nulls when the request never got an answer.
   */
  errors: UploadFailure[];
}

export interface UploadFailure {
  body: unknown;
  status: number | null;
  file: string;
}

interface UploadOptions {
  onProgress?: (index: number, total: number) => void;
  /** Put the one file in place of this library file, keeping its name, instead of adding it. */
  replacePath?: string;
}

/**
 * Upload files into one library folder, one request per file so a big video
 * never holds up the rest and each failure names its file. A video the wall
 * cannot play would upload fine and then show as a black slide, so it stays
 * behind and is named in `unplayable` while the rest go. The one upload path
 * of the editor: Settings > Pictures & videos (adding and replacing), the
 * picture picker, and the Image and Video modules' Upload buttons. An
 * expired session rejects with the error `editorFetch` throws.
 */
export async function uploadLibraryFiles(
  files: ArrayLike<File>,
  folder: string,
  { onProgress, replacePath }: UploadOptions = {},
): Promise<UploadOutcome> {
  const outcome: UploadOutcome = { uploaded: [], unplayable: [], errors: [] };
  const ordered = replacePath ? Array.from(files) : companionsLast(Array.from(files));
  const pairing = liveUploadPairing();
  for (let i = 0; i < ordered.length; i++) {
    const picked = ordered[i];
    onProgress?.(i, ordered.length);
    // A picture over the hub's limit is made smaller first, as the phone
    // does with every photo; anything the hub takes as it is goes untouched.
    const sent = !isVideoUpload(picked) && picked.size > MAX_IMAGE_BYTES ? await downscaleForUpload(picked) : picked;
    // A Live Photo clip follows its picture to the name it was saved under.
    const pairedName = replacePath ? sent.name : pairing.nameFor(sent.name);
    const file = pairedName === sent.name ? sent : new File([sent], pairedName, { type: sent.type, lastModified: sent.lastModified });
    if (isVideoUpload(file) && await isUnplayableVideo(file)) {
      outcome.unplayable.push(picked.name);
      continue;
    }
    const formData = new FormData();
    if (replacePath) formData.append('replace', replacePath);
    formData.append('file', file);
    if (folder && !replacePath) formData.append('directory', folder);
    try {
      // A video can take longer than the usual limit to send.
      const res = await editorFetch('/api/backgrounds', { method: 'POST', body: formData, timeoutMs: null });
      const data = (await res.json().catch(() => null)) as { path?: string; paths?: string[]; error?: string } | null;
      if (!res.ok) {
        outcome.errors.push({ body: data, status: res.status, file: picked.name });
      } else if (data?.path) {
        outcome.uploaded.push(data.path);
        const saved = libraryFileFromServeUrl(data.path);
        if (saved) pairing.landed(sent.name, fileNameOf(saved));
      } else if (data?.paths) {
        outcome.uploaded.push(...data.paths);
      }
    } catch (err) {
      if (isSessionExpiredError(err)) throw err;
      outcome.errors.push({ body: null, status: null, file: picked.name });
    }
  }
  if (outcome.uploaded.length > 0) invalidateLibraryReads();
  return outcome;
}

/**
 * Why an upload did not land, in the household's language: the hub's refusal
 * (a file too big, a kind the library does not take) when it named one, else
 * `fallback`. `tCore` reads `core`, which holds `refusals.library.*`.
 */
export function uploadFailureText(error: UploadFailure, tCore: TranslateFn, fallback: string): string {
  return refusalSentence(error.body, tCore) ?? fallback;
}

/** What deleting a batch of library files came to. */
export interface DeleteLibraryFilesResult {
  deleted: string[];
  /** Refused: a screen depends on it, or it is the last picture a slideshow still has. */
  kept: { path: string; usage: MediaUse[] }[];
  /** How many could not be deleted for any other reason. */
  failed: number;
}

/**
 * Delete library files one by one, so each refusal names its file. Cached
 * reads of the library are forgotten when anything went. An expired session
 * rejects with the error `editorFetch` throws.
 */
export async function deleteLibraryFiles(paths: string[]): Promise<DeleteLibraryFilesResult> {
  const result: DeleteLibraryFilesResult = { deleted: [], kept: [], failed: 0 };
  try {
    for (const path of paths) {
      let answer: DeleteLibraryResult;
      try {
        answer = await deleteLibraryFile(path);
      } catch (err) {
        if (isSessionExpiredError(err)) throw err;
        result.failed += 1;
        continue;
      }
      // 409: once the ones before it in this batch are gone, it may be the last one left.
      if (answer.ok) result.deleted.push(path);
      else if (answer.status === 409) result.kept.push({ path, usage: answer.usage });
      else result.failed += 1;
    }
  } finally {
    if (result.deleted.length > 0) invalidateLibraryReads();
  }
  return result;
}
