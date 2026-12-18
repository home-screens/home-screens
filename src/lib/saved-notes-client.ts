import { editorFetch } from './editor-fetch';
import { downloadBlob } from './download';
import { readJson, refusalError, sendJsonWrite } from './hub-request';
import type { SavedNotesSummary } from './saved-notes-api';
import type { SavedState } from './saved-notes-rules';
import type { SavedNote, SavedNoteLook, SavedNoteWithDrawing } from '@/types/saved-notes';

/**
 * The requests behind Saved, for the phone and the editor alike. Both pages
 * draw their own markup; what they ask the hub and how an answer is read is
 * written once here.
 */

export interface SavedNotesPagePayload extends SavedNotesSummary {
  notes: SavedNoteWithDrawing[];
  next?: number;
}

/** What the Board page needs to label its Save buttons. */
export interface SavedBoardSummary {
  keepDrawings: boolean;
  count: number;
  fullness: SavedNotesSummary['fullness'];
  onBoard: { id: string; state: Exclude<SavedState, 'none'> }[];
}

async function getJson<T>(url: string, fallback: string): Promise<T> {
  const res = await editorFetch(url);
  const json = await readJson(res);
  if (!res.ok) throw refusalError(json, res.status, fallback);
  return json as T;
}

export function loadSavedNotesPage(cursor: number, fallback: string): Promise<SavedNotesPagePayload> {
  return getJson(`/api/saved-notes?cursor=${cursor}`, fallback);
}

export function loadSavedBoardSummary(fallback: string): Promise<SavedBoardSummary> {
  return getJson('/api/saved-notes/summary', fallback);
}

export async function sendKeepDrawings(on: boolean, fallback: string): Promise<SavedNotesSummary> {
  return (await sendJsonWrite(editorFetch, { url: '/api/saved-notes', method: 'PATCH', body: { keepDrawings: on } }, fallback)) as SavedNotesSummary;
}

export async function sendSaveBoardNote(noteId: string, fallback: string): Promise<SavedNotesSummary & { saved: SavedNote }> {
  return (await sendJsonWrite(editorFetch, { url: '/api/saved-notes', method: 'POST', body: { noteId } }, fallback)) as SavedNotesSummary & { saved: SavedNote };
}

export async function sendRemoveSaved(what: { ids: string[] } | { before: string }, fallback: string): Promise<SavedNotesSummary & { removed: number }> {
  return (await sendJsonWrite(editorFetch, { url: '/api/saved-notes/remove', method: 'POST', body: what }, fallback)) as SavedNotesSummary & { removed: number };
}

/** What a download takes. Mirrors the export route's query. */
export type SavedDownloadChoice =
  | { what: 'all' }
  | { what: 'year'; year: number }
  | { what: 'before'; month: string }
  | { what: 'ids'; ids: string[] };

function exportQuery(choice: SavedDownloadChoice, look: SavedNoteLook): string {
  const params = new URLSearchParams({ what: choice.what, look });
  if (choice.what === 'year') params.set('year', String(choice.year));
  if (choice.what === 'before') params.set('month', choice.month);
  if (choice.what === 'ids') params.set('ids', choice.ids.join(','));
  return params.toString();
}

export interface SavedDownloadEstimate {
  notes: number;
  drawings: number;
  bytes: number;
  name: string;
}

export function loadDownloadEstimate(choice: SavedDownloadChoice, fallback: string): Promise<SavedDownloadEstimate> {
  return getJson(`/api/saved-notes/export?${exportQuery(choice, 'paper')}&estimate=1`, fallback);
}

/** Where one saved drawing's picture is served. */
export function savedPictureUrl(id: string, look: SavedNoteLook = 'paper', download = false): string {
  return `/api/saved-notes/${encodeURIComponent(id)}/picture?look=${look}${download ? '&download=1' : ''}`;
}

/**
 * Fetch the zip and hand it to the browser as a download, the way a backup
 * is saved. `onProgress` hears a share from 0 to 1, measured against the
 * hub's own guess at the size, so it is a guide and stops short of 1 until
 * the last byte is in. The request has no deadline: a thousand pictures
 * take the hub a while.
 */
export async function downloadSavedNotes(
  choice: SavedDownloadChoice,
  look: SavedNoteLook,
  fallback: string,
  onProgress?: (share: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  const res = await editorFetch(`/api/saved-notes/export?${exportQuery(choice, look)}`, { timeoutMs: null, signal });
  if (!res.ok) throw refusalError(await readJson(res), res.status, fallback);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'saved-notes.zip';
  const expected = Number(res.headers.get('x-saved-notes-bytes')) || 0;
  let blob: Blob;
  if (res.body && onProgress) {
    const reader = res.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      received += value.byteLength;
      if (expected > 0) onProgress(Math.min(0.97, received / expected));
    }
    blob = new Blob(chunks, { type: 'application/zip' });
  } else {
    blob = await res.blob();
  }
  onProgress?.(1);
  downloadBlob(blob, name);
  return name;
}
