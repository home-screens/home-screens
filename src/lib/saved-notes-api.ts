import { fullness, groupByMonth, keepsDrawings, roomFor, usedBytes } from './saved-notes-rules';
import { SAVED_NOTES_LIMITS, type SavedNotesIndex } from '@/types/saved-notes';

/**
 * What every Saved answer says about the store as a whole, so the phone and
 * the editor reconcile against the hub in one step after any change.
 */
export interface SavedNotesSummary {
  keepDrawings: boolean;
  count: number;
  usedBytes: number;
  maxBytes: number;
  fullness: 'ok' | 'nearly' | 'full';
  /** About how many more drawings fit. */
  room: number;
  /** How many notes each household month holds, newest month first. */
  months: { month: string; count: number }[];
}

export function savedNotesSummary(index: SavedNotesIndex, timezone?: string): SavedNotesSummary {
  return {
    keepDrawings: keepsDrawings(index),
    count: index.notes.length,
    usedBytes: usedBytes(index.notes),
    maxBytes: SAVED_NOTES_LIMITS.maxBytes,
    fullness: fullness(index),
    room: roomFor(index),
    months: groupByMonth(index.notes, timezone).map((group) => ({ month: group.month, count: group.notes.length })),
  };
}
