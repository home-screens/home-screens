import type { NoteDrawing } from './notes';

/**
 * Saved notes: the keepsakes, stored under `data/saved-notes/` (see
 * `lib/saved-notes-data.ts`).
 *
 * The notes board lets go of a note a week after it leaves the wall. A saved
 * note is a copy that stays until somebody deletes it: every drawing made on
 * the wall is copied here as it is posted (unless **Keep every drawing** is
 * switched off), and any note can be saved by hand from the phone.
 */

export interface SavedNote {
  /** The board note's id, so the board, the wall's Undo and "Save again" find the copy. */
  id: string;
  kind: 'drawing' | 'text';
  /** The words of a typed note. Empty for a drawing, whose lines sit in their own file. */
  text: string;
  /** Who made it, while that person is still in the family. */
  authorId?: string;
  /**
   * Their name when it was saved. Kept after the person is removed from the
   * family, so a child's drawings never turn into "Someone".
   */
  authorName?: string;
  /** When it went up on the board. Saved notes are grouped and named by this. */
  postedAt: string;
  savedAt: string;
  /** `auto`: copied because Keep every drawing was on. `hand`: somebody tapped Save. */
  how: 'auto' | 'hand';
  /** What it costs of the budget: the bytes of its lines file, or of its words. */
  bytes: number;
}

export interface SavedNotesIndex {
  /** Keep every drawing made on the wall. Absent means on. */
  keepDrawings?: boolean;
  /** When the drawings already on the board were copied in, once, after the update. */
  backfilledAt?: string;
  notes: SavedNote[];
}

/** A saved note with its drawing, as the phone and the editor receive one. */
export interface SavedNoteWithDrawing extends SavedNote {
  drawing?: NoteDrawing;
}

/** How much Saved holds. A saved note is never dropped to make room: a full store stops taking new copies. */
export const SAVED_NOTES_LIMITS = {
  maxBytes: 40 * 1024 * 1024,
  maxNotes: 10_000,
  /** The share of either limit at which the pages start saying so. */
  nearlyFull: 0.8,
} as const;

/** The page a downloaded drawing is drawn on. The words for each live in the dictionaries. */
export type SavedNoteLook = 'paper' | 'chalk' | 'marker' | 'card';

/** Every look, in the order the download sheet offers them: Paper, Chalkboard, Whiteboard, Night. */
export const SAVED_NOTE_LOOKS: readonly SavedNoteLook[] = ['paper', 'chalk', 'marker', 'card'];

export const DEFAULT_SAVED_NOTE_LOOK: SavedNoteLook = 'paper';

/** How many saved notes one page of the list carries. */
export const SAVED_NOTES_PAGE_SIZE = 48;
