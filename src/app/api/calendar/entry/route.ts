import { NextResponse } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { calendarEntryInfo, entryInfoForModule } from '@/lib/calendar-event-writes';

export const dynamic = 'force-dynamic';

/**
 * GET: what the phone and the wall need to offer adding events
 * (`CalendarEntryInfo`): whether it is on, where Google's sign-in stands,
 * the calendars a new event can go on with their names and colors, the
 * usual length and the household's clock.
 *
 * `?module=<id>` narrows the calendars to the ones that calendar module
 * shows, for the phone's form when a wall's "Type on your phone" code opened
 * it. An id the config does not have answers as with no `module`.
 */
export const GET = withDisplayAuth(async (request) => {
  const info = await calendarEntryInfo();
  const moduleId = request.nextUrl.searchParams.get('module');
  return NextResponse.json(moduleId ? await entryInfoForModule(info, moduleId.slice(0, 120)) : info);
}, 'Failed to read calendar settings');
