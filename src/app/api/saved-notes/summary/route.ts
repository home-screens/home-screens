import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { readNotesData } from '@/lib/notes-data';
import { readSavedNotesIndex } from '@/lib/saved-notes-data';
import { fullness, keepsDrawings, savedState } from '@/lib/saved-notes-rules';

export const dynamic = 'force-dynamic';

/**
 * GET /api/saved-notes/summary: what the Board page needs to label its Save
 * buttons, without the saved notes themselves: whether drawings are kept,
 * how many notes are saved, how full Saved is, and for each board note that
 * has a copy, whether the copy still matches (`saved`) or the words were
 * edited since (`changed`).
 */
export const GET = withAuth(async () => {
  const [index, board] = await Promise.all([readSavedNotesIndex(), readNotesData()]);
  const byId = new Map(index.notes.map((n) => [n.id, n]));
  const onBoard = board.notes
    .map((note) => ({ id: note.id, state: savedState(note, byId.get(note.id)) }))
    .filter((row) => row.state !== 'none');
  return NextResponse.json({ keepDrawings: keepsDrawings(index), count: index.notes.length, fullness: fullness(index), onBoard });
}, 'Failed to read the saved notes');
