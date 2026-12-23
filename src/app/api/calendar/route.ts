import type { NextRequest, NextResponse } from 'next/server';
import { hasEditorSession } from '@/lib/auth';
import { cachedProxyRoute } from '@/lib/api-utils';
import { calendarCacheKey, calendarReads, fetchCalendars, prepareCalendarRead } from '@/lib/calendar-read';
import { CALENDAR_REFRESH_MS } from '@/lib/constants';
import { CALENDAR_REVISION_HEADER, calendarRevision } from '@/lib/calendar-revision';

export const dynamic = 'force-dynamic';

const { GET: cachedGET, cache } = cachedProxyRoute({
  auth: 'display',
  ttlMs: CALENDAR_REFRESH_MS,
  shared: calendarReads,
  prepare: (request: NextRequest) => {
    const { searchParams } = request.nextUrl;
    return prepareCalendarRead(
      { calendarIds: searchParams.get('calendarIds'), timeMin: searchParams.get('timeMin'), timeMax: searchParams.get('timeMax') },
      () => hasEditorSession(request),
    );
  },
  cacheKey: calendarCacheKey,
  execute: fetchCalendars,
  errorMessage: 'Failed to fetch calendar events',
});

/**
 * Every answer says which calendar revision it was read at, so a wall whose
 * heartbeat names a newer one re-reads (`useCalendarRefresh`). Taken before
 * the answer is worked out, so it never claims to be newer than the sign-in
 * it was fetched with; a sign-in landing in between costs one extra re-read.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const revision = calendarRevision();
  const res = await cachedGET(request);
  res.headers.set(CALENDAR_REVISION_HEADER, revision);
  return res;
}

/** @internal exported for test cleanup */
export { cache };
