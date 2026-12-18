import { SavedNotesError } from './saved-notes-errors';
import { beforeMonth, isMonth, textBytes, usedBytes } from './saved-notes-rules';
import { SAVED_NOTES_LIMITS, type SavedNote, type SavedNotesIndex } from '@/types/saved-notes';
import type { Note } from '@/types/notes';

/**
 * What each action does to Saved, as pure functions over the index. The
 * routes run them inside `updateSavedNotesIndex`; the phone's optimistic
 * layer mirrors them, so what a parent sees before the request lands is what
 * the store holds after it.
 */

/** The bytes a drawing's lines take in their file: compact JSON, as the store writes it. */
export function drawingBytes(drawing: NonNullable<Note['drawing']>): number {
  return textBytes(JSON.stringify(drawing));
}

function full(): SavedNotesError {
  return new SavedNotesError(409, 'savedNotes.full', 'Saved notes is full. Download older ones, then clear them out to make room.');
}

/**
 * Copy a board note into Saved. A note already saved is replaced by the note
 * as it reads now ("Save again"), keeping its place. A full store refuses:
 * a saved note is never dropped to make room for another.
 */
export function saveFromBoard(
  index: SavedNotesIndex,
  note: Pick<Note, 'id' | 'text' | 'drawing' | 'authorId' | 'createdAt'>,
  authorName: string | undefined,
  how: SavedNote['how'],
  now: Date,
): { index: SavedNotesIndex; saved: SavedNote } {
  const existing = index.notes.find((n) => n.id === note.id);
  const bytes = note.drawing ? drawingBytes(note.drawing) : textBytes(note.text);
  const others = existing ? index.notes.filter((n) => n.id !== note.id) : index.notes;
  if (others.length >= SAVED_NOTES_LIMITS.maxNotes || usedBytes(others) + bytes > SAVED_NOTES_LIMITS.maxBytes) throw full();
  const saved: SavedNote = {
    id: note.id,
    kind: note.drawing ? 'drawing' : 'text',
    text: note.drawing ? '' : note.text,
    ...(note.authorId ? { authorId: note.authorId } : {}),
    ...(authorName ? { authorName } : {}),
    postedAt: note.createdAt,
    savedAt: now.toISOString(),
    // A copy the switch made stays one the wall's Undo may take back.
    how: existing?.how === 'auto' ? 'auto' : how,
    bytes,
  };
  const notes = existing ? index.notes.map((n) => (n.id === note.id ? saved : n)) : [...index.notes, saved];
  return { index: { ...index, notes }, saved };
}

/** Delete these saved notes. Ids that are not there are skipped; the same index back means nothing went. */
export function removeIds(index: SavedNotesIndex, ids: readonly string[]): SavedNotesIndex {
  const drop = new Set(ids);
  const notes = index.notes.filter((n) => !drop.has(n.id));
  return notes.length === index.notes.length ? index : { ...index, notes };
}

/** Clear out everything posted before `month` (`YYYY-MM`) in the household's zone. */
export function removeBefore(index: SavedNotesIndex, month: unknown, timezone?: string): SavedNotesIndex {
  if (!isMonth(month)) throw new SavedNotesError(400, 'savedNotes.badRequest', 'Pick a month to clear out before.');
  return removeIds(index, beforeMonth(index.notes, month, timezone).map((n) => n.id));
}

export function setKeepDrawings(index: SavedNotesIndex, on: unknown): SavedNotesIndex {
  if (typeof on !== 'boolean') throw new SavedNotesError(400, 'savedNotes.badRequest', 'Keep every drawing must be on or off.');
  if ((index.keepDrawings !== false) === on && index.keepDrawings !== undefined) return index;
  return { ...index, keepDrawings: on };
}

/**
 * What a restore leaves in Saved: every note the backup carries, and every
 * note the hub has that the backup lacks. Where both hold a note, the
 * backup's copy wins. A restore adds, it never takes away: replacing would
 * let last month's backup delete this month's drawings. The switch comes
 * back with the backup when the backup says either way.
 */
export function mergeRestore(index: SavedNotesIndex, incoming: SavedNotesIndex): SavedNotesIndex {
  const theirs = new Map(incoming.notes.map((n) => [n.id, n]));
  const kept = index.notes.map((n) => theirs.get(n.id) ?? n);
  const have = new Set(index.notes.map((n) => n.id));
  const added = incoming.notes.filter((n) => !have.has(n.id));
  const keepDrawings = incoming.keepDrawings ?? index.keepDrawings;
  const backfilledAt = index.backfilledAt ?? incoming.backfilledAt;
  return {
    ...(keepDrawings !== undefined ? { keepDrawings } : {}),
    ...(backfilledAt !== undefined ? { backfilledAt } : {}),
    notes: [...kept, ...added],
  };
}
