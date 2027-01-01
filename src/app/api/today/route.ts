import { NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { dayGlance, dayOverview } from '@/lib/day-overview';

export const dynamic = 'force-dynamic';

/**
 * GET /api/today: one whole day for the phone pages' Today page: events,
 * dinner, chores left and the to-dos that are due. `?day=tomorrow` answers
 * for the day after; anything else is today. `?part=more` is the small answer
 * the tab bar asks for every minute: what is going on behind More.
 */
export const GET = withAuth(async (request) => {
  if (request.nextUrl.searchParams.get('part') === 'more') return NextResponse.json(await dayGlance());
  const day = request.nextUrl.searchParams.get('day') === 'tomorrow' ? 'tomorrow' : 'today';
  return NextResponse.json(await dayOverview(day));
}, 'Failed to read today');
