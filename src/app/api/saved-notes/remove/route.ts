import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth, parseJsonBody } from '@/lib/api-utils';
import { readConfig } from '@/lib/config';
import { saveCopyBeforeRemoval } from '@/lib/auto-backup-run';
import { asObject } from '@/lib/todo-api';
import { removeBefore, removeIds } from '@/lib/saved-notes-actions';
import { savedNotesSummary } from '@/lib/saved-notes-api';
import { SavedNotesError, readSavedNotesIndex, sweepSavedNoteFiles, updateSavedNotesIndex } from '@/lib/saved-notes-data';
import { beforeMonth, isMonth } from '@/lib/saved-notes-rules';
import { SAVED_NOTES_LIMITS, type SavedNotesIndex } from '@/types/saved-notes';

export const dynamic = 'force-dynamic';

/** Ten thousand ids of 36 characters, with room to spare. */
const REMOVE_BODY_BYTES = 512 * 1024;

/**
 * POST /api/saved-notes/remove: delete saved notes for good, either
 * `{ ids: [...] }` (one, or the ones picked) or `{ before: 'YYYY-MM' }`
 * (everything posted before that household month). Answers `{ removed }`
 * and the summary. Taking more than one saves a copy of the hub's data
 * first, the way removing a person or a list does, so "cleared out the
 * wrong ones" has a way back.
 */
export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ ids?: unknown; before?: unknown }>(request, { maxBytes: REMOVE_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const fields = asObject(body);
  if (fields instanceof NextResponse) return fields;
  const bad = () => new SavedNotesError(400, 'savedNotes.badRequest', 'Name the saved notes to delete.');
  const timezone = (await readConfig()).settings?.timezone;

  let plan: (index: SavedNotesIndex) => SavedNotesIndex;
  let count: (index: SavedNotesIndex) => number;
  if (fields.before !== undefined) {
    if (fields.ids !== undefined || !isMonth(fields.before)) throw bad();
    const month = fields.before;
    plan = (index) => removeBefore(index, month, timezone);
    count = (index) => beforeMonth(index.notes, month, timezone).length;
  } else {
    const ids = fields.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > SAVED_NOTES_LIMITS.maxNotes * 2 || ids.some((id) => typeof id !== 'string')) throw bad();
    const wanted = new Set(ids as string[]);
    plan = (index) => removeIds(index, [...wanted]);
    count = (index) => index.notes.filter((n) => wanted.has(n.id)).length;
  }

  let removed = 0;
  const run = async () => {
    const index = await updateSavedNotesIndex((current) => {
      const next = plan(current);
      removed = current.notes.length - next.notes.length;
      return next;
    });
    return index;
  };
  const several = count(await readSavedNotesIndex()) > 1;
  const index = several ? await saveCopyBeforeRemoval('notes', run) : await run();
  if (removed > 0) await sweepSavedNoteFiles().catch(() => {});
  return NextResponse.json({ removed, ...savedNotesSummary(index, timezone) });
}, 'Failed to delete the saved notes');
