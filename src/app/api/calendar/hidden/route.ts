import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { withAuth, withDisplayAuth, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { bumpCalendarRevision } from '@/lib/calendar-revision';
import { requireGrownUp } from '@/lib/grown-up-gate';
import { addHiddenEvent, hiddenEventFrom } from '@/lib/hidden-events';
import { readHiddenEvents, updateHiddenEventsData } from '@/lib/hidden-events-data';
import { householdTimezone } from '@/lib/household-day';
import type { HiddenEvent } from '@/types/hidden-events';

export const dynamic = 'force-dynamic';

/**
 * GET /api/calendar/hidden: the events the family chose not to show,
 * `{ hidden: [...] }` in the order they were hidden. For the Hidden events
 * list on the phone and in the editor; a wall never needs it.
 */
export const GET = withAuth(async () => {
  const data = await readHiddenEvents();
  return NextResponse.json({ hidden: data.hidden });
}, 'Failed to read the hidden events');

/**
 * POST /api/calendar/hidden: stop showing an event, `{ scope, event }`.
 * `scope` is `event` (this day) or `series` (every time a repeating event
 * happens); `event` is the event as the calendar answer carried it. The
 * calendar it is on is never touched. Answers `{ hidden: <entry> }`; hiding
 * what is already hidden answers the entry that was there.
 *
 * A wall may hide too. A home that asks for the grown-up code before an
 * event is removed is asked for it here as well.
 */
export const POST = withDisplayAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ scope?: unknown; event?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const entry = hiddenEventFrom(body ?? {}, randomUUID(), new Date(), await householdTimezone());
  if (!entry) return NextResponse.json({ error: 'scope and event must name a calendar event' }, { status: 400 });
  const refused = await requireGrownUp(request, 'calendar-remove');
  if (refused) return refused;
  let hidden: HiddenEvent = entry;
  await updateHiddenEventsData((data) => {
    const next = addHiddenEvent(data, entry);
    hidden = next.entry;
    return next.data;
  });
  // The calendar answer is cached by this revision, and every wall follows it.
  bumpCalendarRevision();
  return NextResponse.json({ hidden });
}, 'Failed to hide the event');
