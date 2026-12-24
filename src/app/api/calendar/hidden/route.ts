import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { withAuth, withDisplayAuth, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { bumpCalendarRevision } from '@/lib/calendar-revision';
import { requireGrownUp } from '@/lib/grown-up-gate';
import { addHiddenEvent, hiddenEventFrom, hiddenOnShownCalendars } from '@/lib/hidden-events';
import { readHiddenEvents, shownCalendars, updateHiddenEventsData } from '@/lib/hidden-events-data';
import { householdTimezone } from '@/lib/household-day';
import type { HiddenEvent } from '@/types/hidden-events';

export const dynamic = 'force-dynamic';

/** An entry as a page reads it, without the link's fingerprint. */
function answered({ link: _link, ...entry }: HiddenEvent): Omit<HiddenEvent, 'link'> {
  return entry;
}

/**
 * GET /api/calendar/hidden: the events the family chose not to show,
 * `{ hidden: [...] }` in the order they were hidden. For the Hidden events
 * list on the phone and in the editor; a wall never needs it. Those on a
 * calendar that was removed or switched off are kept and left out.
 */
export const GET = withAuth(async () => {
  const data = await readHiddenEvents();
  const calendars = await shownCalendars();
  const listed = calendars ? hiddenOnShownCalendars(data.hidden, calendars) : data.hidden;
  return NextResponse.json({ hidden: listed.map(answered) });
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
  const calendars = await shownCalendars();
  const link = [...(calendars?.links ?? [])].find(([, id]) => id === entry.sourceId)?.[0];
  if (link) entry.link = link;
  let hidden: HiddenEvent = entry;
  await updateHiddenEventsData((data) => {
    const next = addHiddenEvent(data, entry, calendars);
    hidden = next.entry;
    return next.data;
  });
  // The calendar answer is cached by this revision, and every wall follows it.
  bumpCalendarRevision();
  return NextResponse.json({ hidden: answered(hidden) });
}, 'Failed to hide the event');
