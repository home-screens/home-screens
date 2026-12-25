/**
 * The household's calendars, read once for everybody: `/api/calendar` (the
 * walls, the phone's pages, the editor) and the phone app's `today` share one
 * cache and one call in flight.
 */
import { NextResponse } from 'next/server';
import { readConfig } from '@/lib/config';
import { createSharedRead, errorResponse, SetupError } from '@/lib/api-utils';
import { applyCalendarOverrides, renameSourceStatus } from '@/lib/calendar-overrides';
import { applyHiddenEvents } from '@/lib/hidden-events';
import { readHiddenEvents } from '@/lib/hidden-events-data';
import { compareEventStarts, householdDayStart } from '@/lib/calendar-utils';
import { CALENDAR_FETCH_MAX_EVENTS, CALENDAR_MAX_WINDOW_MS, CALENDAR_REFRESH_MS, DEFAULT_CALENDAR_DAYS_AHEAD } from '@/lib/constants';
import { fetchHolidayEvents } from '@/lib/holidays';
import { budgetEvents, mergeSourceStatus, recordSourceStatus, withSavedEvents, type SourceFetchResult } from '@/lib/calendar-source-status';
import type { CalendarEvent, CalendarSettings, CalendarSourceStatus, ICalSource, ICloudSource } from '@/types/config';
import { entryCalendarIds, stampEditable } from '@/lib/calendar-write';
import { logger } from '@/lib/logger';
import { googleCalendarTokenStore } from '@/lib/google-token-stores';
import { calendarRevision } from '@/lib/calendar-revision';
import { googleAccountName, googleCalendarIdList } from '@/lib/calendar-sources';
import { todayMayHaveChanged } from '@/lib/today-changes';
import { readFamilyData } from '@/lib/family-data';
import { serverTranslate } from '@/i18n/server-translate';
import { familyBirthdayEvents } from '@/lib/family-birthdays';
import { dropDuplicateBirthdays } from '@/lib/birthday-duplicates';
import type { FamilyMember } from '@/types/family';

const log = logger('calendar');

/** Per-source `messageKey` for a Google calendar whose sign-in is missing or expired. */
const GOOGLE_NOT_SIGNED_IN = 'googleNotSignedIn';

/** The `/api/calendar` payload: merged events plus per-source health. */
export interface CalendarPayload {
  events: CalendarEvent[];
  sourceStatus: CalendarSourceStatus[];
  /**
   * Set when the Google calendars come through Home Screens' own Google app,
   * whose quota every such hub shares: a wall stops asking while it sleeps
   * and asks again when it wakes. Households on their own app keep polling
   * around the clock, as they always have.
   */
  pauseWhileAsleep?: true;
}

interface CalendarParams {
  calendarIds: string[];
  icalSources: ICalSource[];
  icloudSources: ICloudSource[];
  holidayCountry: string | undefined;
  hideDeclined: boolean;
  timeMin: string;
  timeMax: string;
  timezone: string | undefined;
  icalKey: string;
  icloudKey: string;
  /** `calendarRevision()` when the request came in: a sign-in or disconnect starts a new cache entry. */
  revision: string;
  /** Which calendars take new events; a change to it bumps the revision. */
  eventEntry: CalendarSettings['eventEntry'];
  /** The household's own names and colours; a change to them bumps the revision. */
  calendarOverrides: CalendarSettings['calendarOverrides'];
  /** The people with a birthday, which the hub turns into a calendar itself; a change to them bumps the revision. */
  birthdayPeople: BirthdayPerson[];
  /** "Family birthdays" in the household's language. */
  birthdayCalendarName: string;
}

/** The birthday calendar's name as the household reads it, since the phone shows a calendar's name as it arrives. */
async function birthdayCalendarNameIn(locale: string | undefined): Promise<string> {
  const key = 'calendar.familyBirthdays';
  try {
    const name = (await serverTranslate(locale ?? 'en-US', 'modules'))(key);
    return name === key ? 'Family birthdays' : name;
  } catch {
    return 'Family birthdays';
  }
}

type BirthdayPerson = Pick<FamilyMember, 'id' | 'name' | 'color' | 'birthday'>;

/**
 * The family members who have a birthday. A family list that cannot be read
 * is no reason to lose every other calendar, so it reads as nobody.
 */
async function readBirthdayPeople(): Promise<BirthdayPerson[]> {
  try {
    return (await readFamilyData()).members.filter((member) => member.birthday).map(({ id, name, color, birthday }) => ({ id, name, color, birthday }));
  } catch (error) {
    log.warn('Could not read the family list for its birthdays', error);
    return [];
  }
}

/**
 * Just under the walls' poll, so each wall still gets fresh events every poll
 * while walls and the editor asking within the same few minutes share one
 * fetch. Any longer and a lone wall would get the previous poll's answer every
 * other time. Anyone asking while a refresh is already running gets the
 * previous copy rather than waiting behind it.
 */
export const calendarReads = createSharedRead<CalendarPayload>(CALENDAR_REFRESH_MS - 30_000, CALENDAR_REFRESH_MS);

/**
 * What a read of the calendars is of. With nothing asked for it is the
 * household's own: the calendars it picked, over its own days ahead.
 * `anyCalendar` is the editor previewing one that is ticked but not saved.
 */
export async function prepareCalendarRead(
  asked: { calendarIds?: string | null; timeMin?: string | null; timeMax?: string | null } = {},
  anyCalendar: () => Promise<boolean> = async () => false,
): Promise<CalendarParams> {
  let config;
  try {
    config = await readConfig();
  } catch (error) {
    throw errorResponse(error, 'Failed to read config');
  }

  const configuredIds = googleCalendarIdList(config.settings.calendar);
  const calendarIdsParam = asked.calendarIds;
  const requested = calendarIdsParam ? calendarIdsParam.split(',').filter(Boolean) : configuredIds;
  // A wall reads only the calendars the household picked. Its key is on
  // any device that loads /display, and the Google sign-in can see more
  // than the family put on the wall (a parent's own calendars on the same
  // account). The editor may preview a calendar ticked but not yet saved.
  const calendarIds = (await anyCalendar())
    ? requested
    : requested.filter((id) => configuredIds.includes(id));

  const icalSources = (config.settings.calendar.icalSources ?? []).filter(s => s.enabled);
  const icloudSources = (config.settings.calendar.icloudSources ?? []).filter(s => s.enabled);
  const holidayCountry = config.settings.calendar.holidayCountry;
  const hideDeclined = config.settings.calendar.hideDeclined ?? false;
  const daysAhead = config.settings.calendar.daysAhead ?? DEFAULT_CALENDAR_DAYS_AHEAD;
  const calendarOverrides = config.settings.calendar.calendarOverrides;

  const timezone = config.settings.timezone;

  const now = new Date();
  // The default window opens at the start of the household's today, not
  // at now: the sources test all-day rows against it, and a start of "now"
  // ends today's all-day events, birthdays and holidays early wherever the
  // hub's clock and the household's day disagree (a UTC Pi dropped them
  // from 7 pm in Chicago). List views hide finished rows themselves, and
  // budgetEvents keeps what ended today apart from the upcoming budget.
  const todayStartMs = householdDayStart(now, 0, timezone).getTime();
  // It closes at the end of the household's day `daysAhead` days out. Both
  // bounds are midnights, so the cache key holds all day: walls leave
  // timeMax off exactly so it does (getCalendarFetchWindow), and assume
  // this default reaches at least startOfDay(now) + daysAhead.
  const defaultEndMs = householdDayStart(now, daysAhead + 1, timezone).getTime();
  // Optional window overrides (displays widen the window for month/week
  // grid views). Unparseable values fall back to the defaults, and both
  // are re-serialized so cache keys stay canonical.
  const parseTimeParam = (value: string | null | undefined): number | null => {
    if (!value) return null;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  };
  const defaultWindowMs = daysAhead * 86400000;
  const timeMinMs = parseTimeParam(asked.timeMin) ?? todayStartMs;
  let timeMaxMs = parseTimeParam(asked.timeMax) ?? defaultEndMs;
  if (timeMaxMs <= timeMinMs) timeMaxMs = timeMinMs + defaultWindowMs;
  if (timeMaxMs - timeMinMs > CALENDAR_MAX_WINDOW_MS) timeMaxMs = timeMinMs + CALENDAR_MAX_WINDOW_MS;
  const timeMin = new Date(timeMinMs).toISOString();
  const timeMax = new Date(timeMaxMs).toISOString();

  const icalKey = icalSources.map(s => `${s.id}:${s.color}:${s.url}:${s.myEmail ?? ''}`).join(',');
  const icloudKey = icloudSources.map(s => `${s.id}:${s.color}:${s.kind}:${s.url}`).join(',');

  // Without it in the key, the "needs to sign in again" answer from just
  // before a sign-in kept being handed out for the rest of its TTL.
  const revision = calendarRevision();

  const eventEntry = config.settings.calendar.eventEntry;
  const birthdayPeople = await readBirthdayPeople();
  const birthdayCalendarName = birthdayPeople.length > 0 ? await birthdayCalendarNameIn(config.settings.locale) : '';
  return { birthdayCalendarName, calendarIds, icalSources, icloudSources, holidayCountry, hideDeclined, timeMin, timeMax, timezone, icalKey, icloudKey, revision, eventEntry, calendarOverrides, birthdayPeople };
}

// The birthday calendar's name is in the key so a change of language is not answered from before it.
export const calendarCacheKey = ({ calendarIds, icalKey, icloudKey, holidayCountry, hideDeclined, timeMin, timeMax, timezone, revision, birthdayCalendarName }: CalendarParams) =>
  `g:${[...calendarIds].sort().join(',')};i:${icalKey};ic:${icloudKey};h:${holidayCountry ?? ''};hd:${hideDeclined};${timeMin}:${timeMax};tz:${timezone ?? ''};r:${revision};b:${birthdayCalendarName}`;

/** Asks every source at once. A refusal, never an empty calendar, when none of them answered. */
export async function fetchCalendars(asked: CalendarParams): Promise<CalendarPayload | NextResponse> {
  const answer = await fetchSources(asked);
  if (!(answer instanceof NextResponse)) {
    todayMayHaveChanged({
      calendarIds: asked.calendarIds, timeMin: asked.timeMin, timeMax: asked.timeMax, key: calendarCacheKey(asked),
      events: answer.events, sourcesAnswered: answer.sourceStatus.every((source) => source.ok),
    });
  }
  return answer;
}

async function fetchSources({ calendarIds, icalSources, icloudSources, holidayCountry, hideDeclined, timeMin, timeMax, timezone, eventEntry, calendarOverrides, birthdayPeople, birthdayCalendarName }: CalendarParams): Promise<CalendarPayload | NextResponse> {
  if (calendarIds.length === 0 && icalSources.length === 0 && icloudSources.length === 0 && !holidayCountry && birthdayPeople.length === 0) {
    return NextResponse.json(
      { error: 'No calendars configured. Add a Google account, iCloud account, or ICS feed in editor settings.' },
      { status: 400 },
    );
  }

  // Fetch the four source families concurrently: each already isolates
  // its own sources internally, so one slow ICS feed must not stall the
  // Google/iCloud round trips. A family is "ok" only when at least one of
  // its sources actually succeeded (the fetchers isolate per-source
  // failures and resolve regardless), so the all-failed guard below still
  // fires when every configured source is down.
  const windowStart = new Date(timeMin);
  const windowEnd = new Date(timeMax);
  interface FamilyOutcome { events: CalendarEvent[]; results: SourceFetchResult[]; ok: boolean }
  const NO_FAMILY: FamilyOutcome = { events: [], results: [], ok: false };

  // One shape for every family: fetch, substitute saved events on BOTH the
  // success and failure paths (withSavedEvents must run on both; that
  // invariant lives here rather than in four hand-written copies), and on
  // a family-level throw (auth, network) fail every source in it. The
  // thrown error reaches `failAll` so a family can classify it.
  const runFamily = async (
    fetchFamily: () => Promise<{ events: CalendarEvent[]; results: SourceFetchResult[] }>,
    failAll: (error: unknown) => SourceFetchResult[],
    logMessage: string,
  ): Promise<FamilyOutcome> => {
    try {
      const { events, results } = await fetchFamily();
      return { events: withSavedEvents(events, results, windowStart, windowEnd, timezone), results, ok: results.some((r) => r.ok) };
    } catch (error) {
      log.error(logMessage, error);
      const failed = failAll(error);
      return { events: withSavedEvents([], failed, windowStart, windowEnd, timezone), results: failed, ok: false };
    }
  };

  const [google, ical, icloud, holidays] = await Promise.all([
    !calendarIds.length ? NO_FAMILY : runFamily(
      // Lazy, like the other families: a household without Google Calendar
      // never loads the Google client library.
      async () => (await import('@/lib/google-calendar')).fetchCalendarEvents(calendarIds, timeMin, timeMax, hideDeclined),
      // A person's own calendar is named by the part of their address
      // before the @, as the editor does; a calendar whose id is only a
      // code gets no name here, never the code. A missing or
      // expired sign-in (SetupError) gets its own key so the display can
      // show the sign-in card instead of an outage badge.
      (error) => calendarIds.map((id): SourceFetchResult => ({
        id,
        name: googleAccountName(id),
        ok: false,
        ...(error instanceof SetupError
          ? { error: 'Google Calendar needs to sign in again', messageKey: GOOGLE_NOT_SIGNED_IN }
          : { error: "Couldn't reach Google Calendar", messageKey: 'googleUnreachable' }),
      })),
      'Google Calendar fetch failed',
    ),
    !icalSources.length ? NO_FAMILY : runFamily(
      // Lazy-import so the route still works when node-ical isn't installed
      async () => (await import('@/lib/ical-calendar')).fetchICalEvents(icalSources, timeMin, timeMax, timezone, hideDeclined),
      () => icalSources.map((s): SourceFetchResult =>
        ({ id: s.id, name: s.name, ok: false, error: 'Could not reach the link', messageKey: 'linkUnreachable' })),
      'ICS calendar fetch failed',
    ),
    !icloudSources.length ? NO_FAMILY : runFamily(
      // Lazy-import so the route still works when tsdav isn't installed
      async () => {
        const { fetchICloudEvents } = await import('@/lib/caldav-calendar');
        const { listICloudAccounts } = await import('@/lib/icloud-accounts');
        return fetchICloudEvents(icloudSources, await listICloudAccounts(), timeMin, timeMax, timezone, hideDeclined);
      },
      () => icloudSources.map((s): SourceFetchResult =>
        ({ id: s.id, name: s.name, ok: false, error: "Couldn't reach iCloud", messageKey: 'icloudUnreachable' })),
      'iCloud calendar fetch failed',
    ),
    !holidayCountry ? NO_FAMILY : runFamily(
      async () => ({
        events: await fetchHolidayEvents(holidayCountry, timeMin, timeMax, timezone),
        results: [{ id: 'holidays', name: 'Public Holidays', ok: true }],
      }),
      () => [{ id: 'holidays', name: 'Public Holidays', ok: false, error: "Couldn't load the holiday list", messageKey: 'holidaysFailed' }],
      'Holiday fetch failed',
    ),
  ]);
  const sourceResults: SourceFetchResult[] = [
    ...google.results, ...ical.results, ...icloud.results, ...holidays.results,
  ];

  // If every attempted source failed AND nothing could be substituted from
  // the saved events, return an error instead of caching empty:
  // useFetchData keeps the last-good body on a failed response. When saved
  // events exist, the 200 payload is the richer answer: accurate per-source
  // statuses plus the kept rows the display badges as not updating. A
  // sign-in problem is the other exception: the display needs the
  // per-source statuses to show its sign-in card, and a kept last-good
  // body would hide the problem behind aging events.
  // The family's birthdays are the hub's own and always answer, so a
  // household with them never reaches this refusal.
  const birthdays = familyBirthdayEvents(birthdayPeople, timeMin, timeMax, timezone, birthdayCalendarName || undefined);
  if (!google.ok && !ical.ok && !icloud.ok && !holidays.ok && birthdayPeople.length === 0) {
    const anySaved =
      google.events.length || ical.events.length || icloud.events.length || holidays.events.length;
    const needsSignIn = sourceResults.length > 0 && sourceResults.every((r) => r.messageKey === GOOGLE_NOT_SIGNED_IN);
    if (!anySaved && !needsSignIn) {
      return errorResponse(null, 'Failed to fetch calendar events') as NextResponse;
    }
  }

  const sourceStatus = renameSourceStatus(mergeSourceStatus(sourceResults, Date.now()), calendarOverrides);
  recordSourceStatus(sourceStatus);

  // The household's own names and colours, applied once over the merged
  // list rather than inside each source's fetch, which keeps the provider
  // clients free of settings they have no other reason to know about. Not
  // part of the cache key: a change bumps the calendar revision, which is.
  const named = applyCalendarOverrides(
    dropDuplicateBirthdays([...google.events, ...ical.events, ...icloud.events, ...holidays.events, ...birthdays]),
    calendarOverrides,
  );
  // What the family chose not to show is left out here, once, so every
  // wall, the phone and voice agree. Not part of the cache key: hiding or
  // showing again bumps the calendar revision, which is.
  const merged = applyHiddenEvents(named, (await readHiddenEvents()).hidden)
    .sort((a, b) => compareEventStarts(a.start, b.start, timezone));
  // The safety cap is deliberately not a user setting: a small "max
  // events" once scaled into the grid fetch and silently truncated month
  // grids to the nearest few days. Upcoming-first budgeting only when the
  // cap is exceeded. See budgetEvents for the three-bucket policy.
  const pauseWhileAsleep = calendarIds.length > 0 && (await googleCalendarTokenStore.getMode()) === 'hosted';
  const editable = await editableCalendars(eventEntry, calendarIds, icloudSources.map((s) => s.id));
  return {
    events: stampEditable(budgetEvents(merged, CALENDAR_FETCH_MAX_EVENTS, timezone), editable),
    sourceStatus,
    ...(pauseWhileAsleep ? { pauseWhileAsleep: true as const } : {}),
  };
}

/**
 * Which calendars take changes from the phone and the wall right now: ticked
 * for adding, shown, and for Google, signed in with the right to write.
 */
async function editableCalendars(
  eventEntry: CalendarSettings['eventEntry'],
  googleIds: readonly string[],
  icloudIds: readonly string[],
): Promise<(sourceId: string) => boolean> {
  const ids = new Set(entryCalendarIds(eventEntry, [...googleIds, ...icloudIds]));
  if (ids.size === 0) return () => false;
  const google = new Set(googleIds);
  const googleReady = [...ids].some((id) => google.has(id))
    && (await (await import('@/lib/google-auth')).getGoogleEntryState(true)) === 'ready';
  return (sourceId) => ids.has(sourceId) && (!google.has(sourceId) || googleReady);
}
