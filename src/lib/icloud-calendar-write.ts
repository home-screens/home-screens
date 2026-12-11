import { randomUUID } from 'crypto';
import type { DAVCalendar } from 'tsdav';
import type { ICloudSource } from '@/types/config';
import type { ICloudAccount } from '@/lib/icloud-accounts';
import {
  CalendarWriteError,
  repeatFromRecurrence,
  type ChangeScope,
  type EventDraft,
  type NormalizedEvent,
  type RepeatReading,
  type TimeWas,
} from '@/lib/calendar-write';
import { clockOfMinutes, describeWriteFailure, draftFromGoogle, isKnownWriteStatus, writeRefusalForStatus } from '@/lib/google-calendar-write';
import { forgetICloudClient, isICloudUrl, withICloudClient, type ICloudCalDAVClient } from '@/lib/caldav-calendar';
import {
  buildICloudEvent,
  changeICloudObject,
  eventsOf,
  findChanged,
  locateOccurrence,
  notEditable,
  recurrenceLines,
  removeICloudOccurrence,
  zoneReader,
  type LocatedOccurrence,
} from '@/lib/icloud-event-edit';
import { parseIcsDocument, textOf } from '@/lib/ics-document';
import { parseDateInTZ, wallClockParts } from '@/lib/timezone';
import { logger } from '@/lib/logger';

/**
 * Adding, changing and removing iCloud Calendar events over CalDAV, with the
 * app password the household already saved. The rules for what a valid event
 * is live in calendar-write.ts; this module only speaks iCloud.
 *
 * An iCloud event is one calendar object: a small ICS document holding the
 * event and, for a repeating one, its changed days (a VEVENT with a
 * RECURRENCE-ID) and skipped days (EXDATE). A change edits that document's
 * text in place, so everything Home Screens does not show (alarms, invitees,
 * notes, Apple's own properties) is kept. Every change carries the version
 * the form loaded (`If-Match`), so a change made elsewhere in the meantime is
 * refused and shown, never overwritten. No queue and no retries, as on Google.
 */

const log = logger('icloud-calendar-write');

/** The wall's key for an event's first day, as `parseICSEvents` builds it: its date, or its start instant. */
function firstOccurrenceKey(event: NormalizedEvent): string {
  return event.allDay ? event.startDate : parseDateInTZ(event.startLocal, event.timeZone).toISOString();
}

function changedElsewhere(): CalendarWriteError {
  return writeRefusalForStatus(412, 'iCloud');
}

function isGone(err: unknown): boolean {
  return err instanceof CalendarWriteError && err.code === 'calendarWrite.gone';
}

// ── Where a write may go ──────────────────────────────────────────────

function calendarBase(source: ICloudSource): string {
  return source.url.endsWith('/') ? source.url : `${source.url}/`;
}

function checkSource(source: ICloudSource, account: ICloudAccount): void {
  if (source.kind !== 'calendar' || source.accountId !== account.id || !isICloudUrl(source.url)) throw notEditable();
}

/**
 * The calendar object address a change may go to: an iCloud https address
 * directly inside this source's calendar, and nothing else. `sourceRef`
 * comes back from a phone or a wall, so this is what stops one from pointing
 * a write (and the app password that rides it) at another calendar or host.
 */
export function icloudObjectUrl(source: ICloudSource, sourceRef: unknown): string {
  if (typeof sourceRef !== 'string' || !isICloudUrl(source.url)) throw notEditable();
  let url: URL;
  let base: URL;
  try {
    url = new URL(sourceRef);
    base = new URL(calendarBase(source));
  } catch {
    throw notEditable();
  }
  if (!isICloudUrl(url.href) || url.origin !== base.origin || url.username || url.password || url.search || url.hash) throw notEditable();
  if (!url.pathname.startsWith(base.pathname)) throw notEditable();
  const name = url.pathname.slice(base.pathname.length);
  if (!name || name.includes('/') || /%2f|%5c/i.test(name)) throw notEditable();
  return url.href;
}

// ── iCloud ────────────────────────────────────────────────────────────

/** What the phone and the wall need to open Change on one event. Same shape as Google's, plus the object's address. */
export interface EditableICloudEvent {
  /** The iCloud calendar (source) id. */
  calendarId: string;
  /** `<uid>:<occurrence>`: the wall's event id after the calendar. */
  eventId: string;
  /** The calendar object's version, sent back with the change. One for the whole series and its changed days. */
  etag: string;
  /** The calendar object's address, sent back with the change. */
  sourceRef: string;
  /** The series (its UID) and its version, when this is one day of a repeating event. On iCloud the version is the object's. */
  seriesId?: string;
  seriesEtag?: string;
  /** A timed series' usual start, `HH:MM` on the household clock. */
  seriesStartTime?: string;
  draft: EventDraft;
  /** How the series repeats, as a family choice, or `other` when it was set up elsewhere in a way the forms cannot edit. */
  repeat: RepeatReading;
}

interface StoredObject {
  url: string;
  etag: string;
  data: string;
}

/** iCloud's HTTP answer in the family's words. A 401 means the app password was turned away, so the next request signs in afresh. */
function refusal(account: ICloudAccount, status: number | undefined): CalendarWriteError {
  if (status === 401) forgetICloudClient(account);
  if (!isKnownWriteStatus(status)) log.warn(`iCloud refused a calendar write (HTTP ${status ?? 'none'})`);
  return writeRefusalForStatus(status, 'iCloud');
}

async function call<T>(account: ICloudAccount, label: string, run: (client: ICloudCalDAVClient, fetchOptions: RequestInit) => Promise<T>): Promise<T> {
  try {
    return await withICloudClient(account, label, run);
  } catch (err) {
    if (err instanceof CalendarWriteError) throw err;
    log.warn(`${label} did not get an answer from iCloud (${describeWriteFailure(err, undefined)})`);
    throw writeRefusalForStatus(undefined, 'iCloud');
  }
}

/**
 * The object as iCloud holds it now, through the same calendar-multiget
 * REPORT the event fetch uses. Asked through `davRequest` rather than tsdav's
 * `calendarMultiGet`, which throws away the status of a missing object.
 */
async function fetchStoredObject(source: ICloudSource, account: ICloudAccount, url: string): Promise<StoredObject> {
  const responses = await call(account, 'iCloud event', (client, fetchOptions) =>
    client.davRequest({
      url: calendarBase(source),
      init: {
        method: 'REPORT',
        namespace: 'c',
        headers: { depth: '1' },
        body: {
          'calendar-multiget': {
            _attributes: { 'xmlns:d': 'DAV:', 'xmlns:c': 'urn:ietf:params:xml:ns:caldav' },
            'd:prop': { 'd:getetag': {}, 'c:calendar-data': {} },
            'd:href': [new URL(url).pathname],
          },
        },
      },
      fetchOptions,
    }),
  );
  const found = responses.find((r) => r.ok && r.props?.calendarData);
  if (!found) {
    const status = responses.find((r) => !r.ok)?.status;
    // An answer that names no such object, or names it 404, means it is gone.
    throw refusal(account, status === undefined || (status >= 200 && status < 300) ? 404 : status);
  }
  const raw = found.props?.calendarData as unknown;
  const data = typeof raw === 'string' ? raw : (raw as { _cdata?: unknown; _text?: unknown })?._cdata ?? (raw as { _text?: unknown })?._text;
  const etag = found.props?.getetag as unknown;
  // Without a version a change could overwrite one made elsewhere.
  if (typeof data !== 'string' || etag === undefined || etag === null || etag === '') throw notEditable();
  return { url, etag: String(etag), data };
}

async function putStoredObject(account: ICloudAccount, stored: StoredObject, data: string): Promise<void> {
  const response = await call(account, 'iCloud change', (client, fetchOptions) =>
    client.updateCalendarObject({ calendarObject: { url: stored.url, etag: stored.etag, data }, fetchOptions }),
  );
  if (!response.ok) throw refusal(account, response.status);
}

/** Read the object, check it is still the version the form loaded, and find the day. */
async function load(
  source: ICloudSource,
  account: ICloudAccount,
  input: { eventId: string; sourceRef: unknown; timezone: string; etag?: string },
): Promise<{ stored: StoredObject; located: LocatedOccurrence }> {
  checkSource(source, account);
  const url = icloudObjectUrl(source, input.sourceRef);
  const stored = await fetchStoredObject(source, account, url);
  if (input.etag !== undefined && stored.etag !== input.etag) throw changedElsewhere();
  return { stored, located: locateOccurrence(stored.data, input.eventId, input.timezone) };
}

/** One event, ready for the Change form: the day the family tapped, and the series it belongs to. */
export async function getICloudEventForEdit(
  source: ICloudSource,
  account: ICloudAccount,
  input: { eventId: string; sourceRef: string; timezone: string },
): Promise<EditableICloudEvent> {
  const { stored, located } = await load(source, account, input);
  const calendar = parseIcsDocument(stored.data);
  const { master, changed } = eventsOf(calendar, located.uid);
  const zoneFor = zoneReader(located.masterZone, input.timezone);
  const component = (located.recurrenceId && findChanged(changed, located.recurrenceId, zoneFor, input.timezone)) || master || changed[0];
  const repeat = located.series ? repeatFromRecurrence(recurrenceLines(calendar, located.uid), input.timezone) : ({ kind: 'none' } as const);
  const { shown } = located;
  const when = (value: string) => (shown.allDay ? { date: value } : { dateTime: value });
  const location = component ? textOf(component, 'LOCATION') : undefined;
  const draft = draftFromGoogle(
    { summary: (component && textOf(component, 'SUMMARY')) ?? '', ...(location ? { location } : {}), start: when(shown.start), end: when(shown.end) },
    input.timezone,
    repeat,
  );
  return {
    calendarId: source.id,
    eventId: input.eventId,
    etag: stored.etag,
    sourceRef: stored.url,
    ...(located.series ? { seriesId: located.uid, seriesEtag: stored.etag } : {}),
    ...(located.series && located.seriesStart.dateTime
      ? { seriesStartTime: clockOfMinutes(wallClockParts(new Date(located.seriesStart.dateTime), input.timezone).minuteOfDay) }
      : {}),
    draft,
    repeat,
  };
}

/** Add an event. Answers its id the way the wall will read it back, so the wall can outline it once it arrives. */
export async function createICloudEvent(source: ICloudSource, account: ICloudAccount, event: NormalizedEvent): Promise<{ id: string }> {
  checkSource(source, account);
  const name = randomUUID();
  const uid = `${name}@homescreens.dev`;
  const text = buildICloudEvent(event, { uid, now: new Date() });
  const response = await call(account, 'iCloud add', (client, fetchOptions) =>
    client.createCalendarObject({ calendar: { url: calendarBase(source) } as DAVCalendar, iCalString: text, filename: `${name}.ics`, fetchOptions }),
  );
  if (!response.ok) throw refusal(account, response.status);
  return { id: `${source.id}:${uid}:${firstOccurrenceKey(event)}` };
}

/**
 * Change an event. `instance` changes the one event, or the one day of a
 * series; `series` changes every time. `etag` must be the one the form
 * loaded (the object's, which is the same for both scopes).
 */
export async function updateICloudEvent(
  source: ICloudSource,
  account: ICloudAccount,
  input: {
    /** `<uid>:<occurrence>`, the wall's event id after the calendar. */
    eventId: string;
    sourceRef: string;
    etag: string;
    scope: ChangeScope;
    /** The day the form opened on, for moving a series by the same number of days. */
    dayWas: string;
    /** That day's own times as the form loaded them; see `seriesTimes`. */
    timeWas?: TimeWas;
    event: NormalizedEvent;
    /** Send a new repeat rule (it changed). */
    repeatChanged: boolean;
    /** Write new times (the family changed the day or the times). */
    timesChanged: boolean;
    /** Write the name and the place (they changed); see `ICloudChange`. */
    titleChanged: boolean;
    placeChanged: boolean;
    timezone: string;
  },
): Promise<void> {
  const { stored, located } = await load(source, account, input);
  const text = changeICloudObject(stored.data, located, {
    scope: input.scope,
    event: input.event,
    dayWas: input.dayWas,
    ...(input.timeWas ? { timeWas: input.timeWas } : {}),
    repeatChanged: input.repeatChanged,
    timesChanged: input.timesChanged,
    titleChanged: input.titleChanged,
    placeChanged: input.placeChanged,
    timezone: input.timezone,
    now: new Date(),
  });
  await putStoredObject(account, stored, text);
}

/**
 * Remove an event: the one day (`instance`, an EXDATE on its series) or the
 * whole event (`series`, or any one-off). Already gone counts as done. With
 * `etag`, a change made elsewhere since the form loaded is refused instead.
 */
export async function deleteICloudEvent(
  source: ICloudSource,
  account: ICloudAccount,
  input: { eventId: string; sourceRef: string; scope: ChangeScope; timezone: string; etag?: string },
): Promise<void> {
  let loaded: Awaited<ReturnType<typeof load>>;
  try {
    loaded = await load(source, account, input);
  } catch (err) {
    if (isGone(err)) return;
    throw err;
  }
  const { stored, located } = loaded;
  try {
    if (input.scope === 'instance' && located.series) {
      await putStoredObject(account, stored, removeICloudOccurrence(stored.data, located, { timezone: input.timezone, now: new Date() }));
      return;
    }
    const response = await call(account, 'iCloud remove', (client, fetchOptions) =>
      client.deleteCalendarObject({ calendarObject: { url: stored.url, etag: stored.etag }, fetchOptions }),
    );
    if (!response.ok) throw refusal(account, response.status);
  } catch (err) {
    if (isGone(err)) return;
    throw err;
  }
}
