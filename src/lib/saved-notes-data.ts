import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createJsonStore } from './json-store';
import { getDataRoot, withDataTransaction } from './data-transaction';
import { isUuid } from './uuid';
import { drawingProblem } from './note-drawing';
import { readFamilyData } from './family-data';
import { readNotesData } from './notes-data';
import { drawingBytes, mergeRestore, saveFromBoard } from './saved-notes-actions';
import { SavedNotesError } from './saved-notes-errors';
import { drawingsToBackfill, keepsDrawings, textBytes } from './saved-notes-rules';
import { logger } from './logger';
import { NOTES_LIMITS, type Note, type NoteDrawing } from '@/types/notes';
import { SAVED_NOTES_LIMITS, type SavedNote, type SavedNotesIndex } from '@/types/saved-notes';

/**
 * Saved notes on disk.
 *
 * `data/saved-notes/index.json` lists every saved note and goes through the
 * data transaction like every other family store. A drawing's lines sit
 * beside it as `<id>.json`, named by the note's id: written once, before the
 * index names it, and never changed. Keeping the lines out of the index
 * keeps the index small enough to rewrite on every save (about 300 bytes a
 * note) and keeps the journal to text the index holds; an index rolled back
 * or a failed write leaves at most an unnamed file, which
 * `sweepSavedNoteFiles` removes.
 */

const log = logger('saved-notes');

const SAVED_NOTES_DIR = 'data/saved-notes';
export const SAVED_NOTES_INDEX_PATH = `${SAVED_NOTES_DIR}/index.json` as const;

const EMPTY: SavedNotesIndex = { notes: [] };

const store = createJsonStore<SavedNotesIndex>({
  path: SAVED_NOTES_INDEX_PATH,
  defaultValue: EMPTY,
  errorHandling: 'throw-corrupt',
});

export { SavedNotesError } from './saved-notes-errors';

// ── Validation ───────────────────────────────────────────────────────

/** A saved note's id names a file, so it is held to the shape the board's ids have. */
function validId(id: unknown): id is string {
  return isUuid(id) && id === id.toLowerCase();
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const isTimestamp = (value: unknown) => typeof value === 'string' && !Number.isNaN(Date.parse(value));

/** A restore may bring a hub up to twice its usual limits: what it had plus what the backup holds. */
const RESTORE_HEADROOM = 2;

/**
 * Shape check for an index about to be written whole. Returns a
 * plain-language reason, or null when the shape is sound.
 */
function validateSavedNotesIndex(raw: unknown): string | null {
  if (!isRecord(raw) || !Array.isArray(raw.notes)) return 'Saved notes must be an object with a notes array';
  if (raw.keepDrawings !== undefined && typeof raw.keepDrawings !== 'boolean') return 'Saved notes: keepDrawings must be true or false';
  if (raw.backfilledAt !== undefined && !isTimestamp(raw.backfilledAt)) return 'Saved notes: backfilledAt must be a timestamp';
  if (raw.notes.length > SAVED_NOTES_LIMITS.maxNotes * RESTORE_HEADROOM) return 'Saved notes: too many notes';
  const ids = new Set<string>();
  let bytes = 0;
  for (const [i, entry] of (raw.notes as unknown[]).entries()) {
    const where = `Saved note ${i + 1}`;
    if (!isRecord(entry)) return `${where} must be an object`;
    if (!validId(entry.id)) return `${where} is missing its id`;
    if (ids.has(entry.id)) return `${where} repeats the id of another note`;
    ids.add(entry.id);
    if (entry.kind !== 'drawing' && entry.kind !== 'text') return `${where}: kind must be drawing or text`;
    if (typeof entry.text !== 'string') return `${where} is missing its text`;
    if (entry.kind === 'drawing' ? entry.text !== '' : !entry.text.trim()) return `${where}: a drawing has no text and a typed note has some`;
    if (entry.text.length > NOTES_LIMITS.maxTextLength) return `${where}: text is longer than ${NOTES_LIMITS.maxTextLength} characters`;
    if (entry.authorId !== undefined && (typeof entry.authorId !== 'string' || !entry.authorId)) return `${where}: authorId must be an id`;
    if (entry.authorName !== undefined && (typeof entry.authorName !== 'string' || entry.authorName.length > 200)) return `${where}: authorName must be a name`;
    if (!isTimestamp(entry.postedAt)) return `${where} is missing postedAt`;
    if (!isTimestamp(entry.savedAt)) return `${where} is missing savedAt`;
    if (entry.how !== 'auto' && entry.how !== 'hand') return `${where}: how must be auto or hand`;
    if (typeof entry.bytes !== 'number' || !Number.isFinite(entry.bytes) || entry.bytes < 0) return `${where}: bytes must be a size`;
    bytes += entry.bytes;
  }
  if (bytes > SAVED_NOTES_LIMITS.maxBytes * RESTORE_HEADROOM) return 'Saved notes: more than the space they are allowed';
  return null;
}

// ── Index ────────────────────────────────────────────────────────────

/** Every saved note, as stored. Reads never write. */
export function readSavedNotesIndex(): Promise<SavedNotesIndex> {
  return withDataTransaction(() => store.read());
}

/** Atomic read-modify-write of the index. A mutator returning its input skips the disk. */
export function updateSavedNotesIndex(mutator: (current: SavedNotesIndex) => SavedNotesIndex | Promise<SavedNotesIndex>): Promise<SavedNotesIndex> {
  return withDataTransaction(() => store.updateAtomic(mutator));
}

// ── Lines files ──────────────────────────────────────────────────────

function savedDir(): string {
  return path.join(getDataRoot(), SAVED_NOTES_DIR);
}

/** Where a drawing's lines live, or null for an id that is not one of ours. */
export function savedNoteLinesPath(id: string): string | null {
  return validId(id) ? path.join(savedDir(), `${id}.json`) : null;
}

async function syncDirectory(directory: string): Promise<void> {
  const handle = await fs.open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

/**
 * Write one drawing's lines durably, as compact JSON, and answer the bytes
 * written. Call it before the index names the note.
 */
async function writeSavedNoteLines(id: string, drawing: NoteDrawing): Promise<number> {
  const target = savedNoteLinesPath(id);
  if (!target) throw new SavedNotesError(400, 'savedNotes.badRequest', 'That note cannot be saved.');
  const contents = JSON.stringify(drawing);
  const dir = path.dirname(target);
  await fs.mkdir(dir, { recursive: true });
  const tmp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  const handle = await fs.open(tmp, 'wx', 0o644);
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fs.rename(tmp, target);
  } catch (error) {
    await fs.unlink(tmp).catch(() => {});
    throw error;
  }
  await syncDirectory(dir);
  return Buffer.byteLength(contents);
}

/** One drawing's lines as the text in its file, or null when the file is missing. */
async function readSavedNoteLinesText(id: string): Promise<string | null> {
  const file = savedNoteLinesPath(id);
  if (!file) return null;
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    return null;
  }
}

/** One drawing's lines, or null when the file is missing or cannot be read as a drawing. */
export async function readSavedNoteDrawing(id: string): Promise<NoteDrawing | null> {
  const text = await readSavedNoteLinesText(id);
  if (text === null) return null;
  try {
    const drawing = JSON.parse(text) as unknown;
    return drawingProblem(drawing) ? null : (drawing as NoteDrawing);
  } catch {
    return null;
  }
}

/** The lines of these drawings by id. One whose file is missing is left out. */
export async function readSavedNoteLines(ids: readonly string[]): Promise<Map<string, NoteDrawing>> {
  const out = new Map<string, NoteDrawing>();
  // A handful at a time: a page of 48 must not open 48 files at once on a Pi.
  for (let i = 0; i < ids.length; i += 8) {
    const batch = ids.slice(i, i + 8);
    const drawings = await Promise.all(batch.map(readSavedNoteDrawing));
    batch.forEach((id, n) => { const drawing = drawings[n]; if (drawing) out.set(id, drawing); });
  }
  return out;
}

/**
 * Remove every lines file the index no longer names, plus temp files a crash
 * left behind. Runs after removals and at boot, inside the transaction so no
 * save can be between writing its file and naming it.
 */
export function sweepSavedNoteFiles(): Promise<void> {
  return withDataTransaction(async () => {
    const { notes } = await store.read();
    const keep = new Set(notes.filter((n) => n.kind === 'drawing').map((n) => `${n.id}.json`));
    keep.add('index.json');
    let names: string[];
    try {
      names = await fs.readdir(savedDir());
    } catch {
      return;
    }
    await Promise.all(names
      .filter((name) => (name.endsWith('.json') && !keep.has(name)) || name.endsWith('.tmp'))
      .map((name) => fs.unlink(path.join(savedDir(), name)).catch(() => {})));
  });
}

// ── Saving from the board ────────────────────────────────────────────

async function authorNameOf(authorId: string | undefined): Promise<string | undefined> {
  if (!authorId) return undefined;
  const family = await readFamilyData();
  return family.members.find((member) => member.id === authorId)?.name;
}

type BoardNote = Pick<Note, 'id' | 'text' | 'drawing' | 'authorId' | 'createdAt'>;

/**
 * Copy one board note into Saved: its lines file first, then the index.
 * Throws `SavedNotesError` when the store is full.
 */
export function saveBoardNote(note: BoardNote, how: SavedNote['how'], now = new Date()): Promise<SavedNote> {
  return withDataTransaction(async () => {
    if (!validId(note.id)) throw new SavedNotesError(400, 'savedNotes.badRequest', 'That note cannot be saved.');
    const authorName = await authorNameOf(note.authorId);
    let saved: SavedNote | undefined;
    await store.updateAtomic(async (index) => {
      // The pure rule decides (and refuses a full store) before a file is written.
      const result = saveFromBoard(index, note, authorName, how, now);
      if (note.drawing) await writeSavedNoteLines(note.id, note.drawing);
      saved = result.saved;
      return result.index;
    });
    return saved!;
  });
}

/**
 * The copy a drawing posted on the wall gets while Keep every drawing is on.
 * Answers whether a copy was made. Never throws: a full store or a failed
 * write must not fail the post, which has already landed on the board.
 */
export async function keepPostedDrawing(note: BoardNote, now = new Date()): Promise<boolean> {
  if (!note.drawing) return false;
  try {
    return await withDataTransaction(async () => {
      if (!keepsDrawings(await store.read())) return false;
      await saveBoardNote(note, 'auto', now);
      return true;
    });
  } catch (error) {
    if (!(error instanceof SavedNotesError)) log.warn('Could not keep a copy of a drawing', error);
    return false;
  }
}

/** Remove the copy the switch made of `id`, for the wall's Undo. A copy saved by hand stays. */
export async function removeAutoCopy(id: string): Promise<void> {
  await updateSavedNotesIndex((index) => {
    const copy = index.notes.find((n) => n.id === id);
    if (!copy || copy.how !== 'auto') return index;
    return { ...index, notes: index.notes.filter((n) => n.id !== id) };
  });
  const file = savedNoteLinesPath(id);
  if (file) await withDataTransaction(async () => {
    const { notes } = await store.read();
    if (!notes.some((n) => n.id === id)) await fs.unlink(file).catch(() => {});
  });
}

/**
 * Once, on the first start after the update: copy in every drawing still on
 * the board or in its Gone group, so the week before the update is kept too.
 * Does nothing while the switch is off, and stamps the index when it has
 * run, so a later start never repeats it. Stops quietly at a full store.
 */
export function backfillSavedDrawings(now = new Date()): Promise<number> {
  return withDataTransaction(async () => {
    const index = await store.read();
    if (index.backfilledAt || !keepsDrawings(index)) return 0;
    const board = await readNotesData();
    let copied = 0;
    for (const note of drawingsToBackfill(board.notes, index)) {
      try {
        await saveBoardNote(note, 'auto', now);
        copied += 1;
      } catch (error) {
        if (error instanceof SavedNotesError && error.code === 'savedNotes.full') break;
        log.warn('Could not keep a copy of a drawing from the board', error);
      }
    }
    await store.updateAtomic((current) => ({ ...current, backfilledAt: now.toISOString() }));
    if (copied > 0) log.info(`Kept ${copied} drawings that were already on the board`);
    return copied;
  });
}

// ── Backup ───────────────────────────────────────────────────────────

/**
 * The `savedNotes` section of a backup bundle: the index, and each
 * drawing's lines as the compact text its file holds (a bundle is printed
 * with indents, which would spread a drawing's numbers over thousands of
 * lines).
 */
export interface SavedNotesBackup {
  index: SavedNotesIndex;
  lines: Record<string, string>;
}

/** The section for an export, or null when nothing was ever saved and the switch was never touched. */
export function readSavedNotesBackup(): Promise<SavedNotesBackup | null> {
  return withDataTransaction(async () => {
    const index = await store.read();
    if (index.notes.length === 0 && index.keepDrawings === undefined) return null;
    const lines: Record<string, string> = {};
    for (const note of index.notes) {
      if (note.kind !== 'drawing') continue;
      const text = await readSavedNoteLinesText(note.id);
      if (text !== null) lines[note.id] = text;
    }
    // A drawing whose lines are missing has nothing to restore; leave it out.
    return { index: { ...index, notes: index.notes.filter((n) => n.kind !== 'drawing' || lines[n.id] !== undefined) }, lines };
  });
}

export interface VerifiedSavedNotes {
  index: SavedNotesIndex;
  drawings: Map<string, NoteDrawing>;
}

/**
 * Check a backup's Saved section without writing anything: the index's
 * shape, and every drawing against the rule the board holds a drawing to,
 * so a hand-edited backup cannot land a bad one. Sizes are counted again
 * from what is really there. A bad section returns a message.
 */
export function validateSavedNotesSection(raw: unknown): VerifiedSavedNotes | string {
  if (!isRecord(raw) || !isRecord(raw.lines)) return 'Saved notes need their list and their drawings.';
  const invalid = validateSavedNotesIndex(raw.index);
  if (invalid) return invalid;
  const index = raw.index as SavedNotesIndex;
  const drawings = new Map<string, NoteDrawing>();
  const notes: SavedNote[] = [];
  for (const note of index.notes) {
    const clean: SavedNote = {
      id: note.id,
      kind: note.kind,
      text: note.text,
      ...(note.authorId ? { authorId: note.authorId } : {}),
      ...(note.authorName ? { authorName: note.authorName } : {}),
      postedAt: note.postedAt,
      savedAt: note.savedAt,
      how: note.how,
      bytes: textBytes(note.text),
    };
    if (note.kind === 'drawing') {
      const text = raw.lines[note.id];
      if (typeof text !== 'string') return 'A saved drawing in this backup is missing its lines.';
      let drawing: unknown;
      try { drawing = JSON.parse(text); } catch { return 'A saved drawing in this backup is damaged.'; }
      const problem = drawingProblem(drawing);
      if (problem) return `A saved drawing in this backup is damaged: ${problem}`;
      const lines = (drawing as NoteDrawing).lines.map((line) => ({ c: line.c, w: line.w, p: [...line.p] }));
      drawings.set(note.id, { lines });
      clean.bytes = drawingBytes({ lines });
    }
    notes.push(clean);
  }
  return {
    index: {
      ...(index.keepDrawings !== undefined ? { keepDrawings: index.keepDrawings } : {}),
      ...(index.backfilledAt !== undefined ? { backfilledAt: index.backfilledAt } : {}),
      notes,
    },
    drawings,
  };
}

/**
 * The index a restore leaves behind: the hub's saved notes with the
 * backup's added (`mergeRestore`). Call inside the restore's transaction:
 * the lines files are written here, unnamed until the journal commits the
 * index, and the answer is the after-image for the restore's plan.
 */
export async function planSavedNotesRestore(verified: VerifiedSavedNotes): Promise<SavedNotesIndex> {
  for (const [id, drawing] of verified.drawings) await writeSavedNoteLines(id, drawing);
  return mergeRestore(await store.read(), verified.index);
}
