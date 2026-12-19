import { NextResponse, type NextRequest } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { hasEditorSession } from '@/lib/auth';
import { bumpCalendarRevision } from '@/lib/calendar-revision';
import { removeHiddenEvent, wallMayShowAgain } from '@/lib/hidden-events';
import { readHiddenEvents, updateHiddenEventsData } from '@/lib/hidden-events-data';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/**
 * DELETE /api/calendar/hidden/:id: show a hidden event again. Answers
 * `{ ok: true }`, also when it was already showing. A phone or the editor
 * may bring anything back; a wall only what was hidden in the last five
 * minutes (its Undo).
 */
export const DELETE = withDisplayAuth(async (request: NextRequest, { params }: Context) => {
  const { id } = await params;
  if (!(await hasEditorSession(request))) {
    const entry = (await readHiddenEvents()).hidden.find((h) => h.id === id);
    if (entry && !wallMayShowAgain(entry, new Date())) {
      return NextResponse.json({ error: 'Show this one again from the phone' }, { status: 403 });
    }
  }
  let changed = false;
  await updateHiddenEventsData((data) => {
    const next = removeHiddenEvent(data, id);
    changed = next !== data;
    return next;
  });
  if (changed) bumpCalendarRevision();
  return NextResponse.json({ ok: true });
}, 'Failed to show the event again');
