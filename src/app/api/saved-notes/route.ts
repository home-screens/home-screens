import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { readConfig } from '@/lib/config';
import { withDataTransaction } from '@/lib/data-transaction';
import { readNotesData } from '@/lib/notes-data';
import { asObject } from '@/lib/todo-api';
import { setKeepDrawings } from '@/lib/saved-notes-actions';
import { savedNotesSummary } from '@/lib/saved-notes-api';
import { SavedNotesError, readSavedNoteLines, readSavedNotesIndex, saveBoardNote, updateSavedNotesIndex } from '@/lib/saved-notes-data';
import { sortSaved } from '@/lib/saved-notes-rules';
import { SAVED_NOTES_PAGE_SIZE, type SavedNoteWithDrawing } from '@/types/saved-notes';

export const dynamic = 'force-dynamic';

const MAX_PAGE = 96;

async function householdZone(): Promise<string | undefined> {
  return (await readConfig()).settings?.timezone;
}

/**
 * GET /api/saved-notes?cursor=&limit=48: the saved notes, newest first, a
 * page at a time, each drawing with its lines; plus how full Saved is and
 * how many notes each month holds. `next` is the cursor of the page after
 * this one, absent on the last. Session only: a wall never reads Saved.
 */
export const GET = withAuth(async (request: NextRequest) => {
  const params = request.nextUrl.searchParams;
  const cursor = Math.max(0, Math.floor(Number(params.get('cursor') ?? 0)) || 0);
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.floor(Number(params.get('limit') ?? SAVED_NOTES_PAGE_SIZE)) || SAVED_NOTES_PAGE_SIZE));
  const [index, timezone] = await Promise.all([readSavedNotesIndex(), householdZone()]);
  const page = sortSaved(index.notes).slice(cursor, cursor + limit);
  const lines = await readSavedNoteLines(page.filter((n) => n.kind === 'drawing').map((n) => n.id));
  const notes: SavedNoteWithDrawing[] = page.map((note) => {
    const drawing = lines.get(note.id);
    return drawing ? { ...note, drawing } : note;
  });
  const next = cursor + page.length < index.notes.length ? cursor + page.length : undefined;
  return NextResponse.json({ ...savedNotesSummary(index, timezone), notes, ...(next !== undefined ? { next } : {}) });
}, 'Failed to read the saved notes');

/** PATCH /api/saved-notes: `{ keepDrawings }`, the Keep every drawing switch. Answers the summary. */
export const PATCH = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ keepDrawings?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const fields = asObject(body);
  if (fields instanceof NextResponse) return fields;
  const index = await updateSavedNotesIndex((current) => setKeepDrawings(current, fields.keepDrawings));
  return NextResponse.json(savedNotesSummary(index, await householdZone()));
}, 'Failed to change the saved notes');

/**
 * POST /api/saved-notes: `{ noteId }`, save a note from the board by hand.
 * The copy is made from the board on the hub, never from the request, so
 * nothing can be saved that was not on the board. Saving a note again
 * replaces its copy with the note as it reads now. Answers `{ saved }` and
 * the summary.
 */
export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ noteId?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const fields = asObject(body);
  if (fields instanceof NextResponse) return fields;
  const noteId = fields.noteId;
  if (typeof noteId !== 'string' || !noteId) throw new SavedNotesError(400, 'savedNotes.badRequest', 'Name the note to save.');
  return withDataTransaction(async () => {
    const note = (await readNotesData()).notes.find((n) => n.id === noteId);
    if (!note) throw new SavedNotesError(404, 'savedNotes.notFound', 'That note is no longer on the board.');
    const saved = await saveBoardNote(note, 'hand');
    return NextResponse.json({ saved, ...savedNotesSummary(await readSavedNotesIndex(), await householdZone()) });
  });
}, 'Failed to save the note');
