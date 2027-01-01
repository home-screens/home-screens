import type { NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { readConfig } from '@/lib/config';
import { householdTimezone } from '@/lib/household-day';
import { googleCalendarIdList } from '@/lib/calendar-sources';
import { bumpCalendarRevision } from '@/lib/calendar-revision';
import { calendarLook } from '@/lib/calendar-overrides';
import { createRateLimiter, getClientIP } from '@/lib/api-utils';
import {
  CalendarWriteError,
  anyWallMayWrite,
  wallMayWrite,
  checkChangeScope,
  checkDayWas,
  entryCalendarIds,
  googleEntryStateWithSetting,
  normalizeEventDraft,
  readOnlyCalendars,
  readTimeWas,
  splitGoogleEventId,
  type ChangeScope,
  type EventDraft,
  type GoogleEntryState,
  type ReadOnlyCalendars,
} from '@/lib/calendar-write';
import { isoDateInTZ } from '@/lib/timezone';
import { logger } from '@/lib/logger';
import type { CalendarPeopleFilter, ModuleInstance, ScreenConfiguration } from '@/types/config';
import { forEachConfigModule } from '@/lib/config-modules';
import { entryForModule } from '@/lib/calendar-event-form';
import { peopleSelection } from '@/lib/calendar-people';
import { hasPeopleFilter } from '@/lib/family-groups';
import { calendarPeopleForFamily } from '@/lib/module-props';
import { readFamilyData } from '@/lib/family-data';

/**
 * The hub's side of adding, changing and removing calendar events: who is
 * asking, whether that calendar takes changes, and which source writes it.
 * The rules themselves are calendar-write.ts; the Google calls are
 * google-calendar-write.ts.
 */

const log = logger('calendar-event-writes');

/** A phone or the editor (a signed-in session), or a wall (the display token). */
export type Caller = 'session' | 'wall';

/** Called inside `withDisplayAuth`, which has already let the request in one way or the other. */
async function callerOf(request: NextRequest): Promise<Caller> {
  try {
    await requireSession(request);
    return 'session';
  } catch {
    return 'wall';
  }
}

// A wall taps; a few writes a minute is plenty. Keyed by address, since every
// kiosk shares one token.
const WRITES_PER_MINUTE = 20;
const limiter = createRateLimiter(WRITES_PER_MINUTE, 60_000);

/** Count a write against the asker's minute, refusing once the minute is full. */
function countWrite(request: NextRequest): void {
  const ip = getClientIP(request);
  if (limiter.isLimited(ip)) {
    throw new CalendarWriteError('calendarWrite.unreachable', 'Too many changes at once. Wait a minute and try again.', undefined, { status: 429 });
  }
  limiter.recordFailure(ip);
}

/** @internal test hook */
export function clearWriteLimits(ip = 'unknown'): void {
  limiter.clear(ip);
}

export interface WriteContext {
  config: ScreenConfiguration;
  timezone: string;
  googleIds: string[];
  /** Calendars events may go on now: ticked for adding and shown. */
  entryIds: string[];
}

async function writeContext(): Promise<WriteContext> {
  const config = await readConfig();
  const calendar = config.settings.calendar;
  const googleIds = googleCalendarIdList(calendar);
  const icloudIds = (calendar.icloudSources ?? []).filter((s) => s.enabled).map((s) => s.id);
  return {
    config,
    timezone: await householdTimezone(),
    googleIds,
    entryIds: entryCalendarIds(calendar.eventEntry, [...googleIds, ...icloudIds]),
  };
}

/**
 * Whether `calendarId` takes changes from this caller now. Refuses with the
 * reason the phone or the wall shows. The per-display switch is checked on
 * the wall itself: the hub only knows a wall asked, not which one.
 */
async function assertMayWrite(ctx: WriteContext, calendarId: string, caller: Caller): Promise<'google' | 'icloud'> {
  const entry = ctx.config.settings.calendar.eventEntry;
  if (!entry?.enabled) {
    throw new CalendarWriteError('calendarWrite.notOffered', 'Adding events is turned off in Settings > Calendar.', undefined, { status: 403 });
  }
  if (caller === 'wall' && !anyWallMayWrite(ctx.config.settings, ctx.config.displays)) {
    throw new CalendarWriteError('calendarWrite.notOffered', 'The walls cannot add events.', undefined, { status: 403 });
  }
  if (!ctx.entryIds.includes(calendarId)) {
    throw new CalendarWriteError('calendarWrite.calendarNotTicked', "Events can't go on that calendar.", undefined, { status: 403 });
  }
  if (!ctx.googleIds.includes(calendarId)) return 'icloud';
  const { getGoogleEntryState } = await import('@/lib/google-auth');
  if ((await getGoogleEntryState(true)) !== 'ready') {
    throw new CalendarWriteError('calendarWrite.notOffered', 'Google needs one more sign-in before events can be added.', undefined, { status: 403 });
  }
  return 'google';
}

/** The calendar and the source's own id for a wall event id, against the calendars that take changes. */
function locateEvent(ctx: WriteContext, id: string): { calendarId: string; eventId: string } {
  const found = splitGoogleEventId(id, ctx.entryIds);
  if (!found) throw new CalendarWriteError('calendarWrite.notEditable', "That event can't be changed here.", undefined, { status: 403 });
  return found;
}

/** The iCloud calendar and its account, for a calendar id that takes events. */
async function icloudTarget(ctx: WriteContext, calendarId: string) {
  const source = (ctx.config.settings.calendar.icloudSources ?? []).find((s) => s.id === calendarId && s.enabled);
  const { getICloudAccount } = await import('@/lib/icloud-accounts');
  const account = source ? await getICloudAccount(source.accountId) : null;
  if (!source || !account) {
    throw new CalendarWriteError('calendarWrite.signInNeeded', 'That iCloud account is no longer connected.', undefined, { status: 403 });
  }
  return { source, account };
}

/** The iCloud object an event lives in, which the form sent back; checked against the calendar by the writer. */
function sourceRefOf(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new CalendarWriteError('calendarWrite.notEditable', "That event can't be changed here.", undefined, { status: 403 });
  return value;
}

// ── The four writes ───────────────────────────────────────────────────

export async function addEvent(request: NextRequest, input: { calendarId?: unknown; draft?: unknown }): Promise<{ id: string }> {
  if (typeof input.calendarId !== 'string' || !input.draft || typeof input.draft !== 'object') {
    throw new CalendarWriteError('calendarWrite.badDate', 'That event does not look right.');
  }
  const caller = await callerOf(request);
  const ctx = await writeContext();
  const source = await assertMayWrite(ctx, input.calendarId, caller);
  const event = normalizeEventDraft(input.draft as EventDraft, { timezone: ctx.timezone });
  countWrite(request);
  let created: { id: string };
  if (source === 'icloud') {
    const { source: icloud, account } = await icloudTarget(ctx, input.calendarId);
    const { createICloudEvent } = await import('@/lib/icloud-calendar-write');
    created = await createICloudEvent(icloud, account, event);
  } else {
    const { createGoogleEvent } = await import('@/lib/google-calendar-write');
    created = await createGoogleEvent(input.calendarId, event);
  }
  bumpCalendarRevision();
  return created;
}

/** `sourceRef` is the iCloud object's address the event carried (`?ref=`); Google needs none. */
export async function eventForEdit(request: NextRequest, id: string, sourceRef?: string | null) {
  const caller = await callerOf(request);
  const ctx = await writeContext();
  const { calendarId, eventId } = locateEvent(ctx, id);
  const source = await assertMayWrite(ctx, calendarId, caller);
  if (source === 'icloud') {
    const { source: icloud, account } = await icloudTarget(ctx, calendarId);
    const { getICloudEventForEdit } = await import('@/lib/icloud-calendar-write');
    return getICloudEventForEdit(icloud, account, { eventId, sourceRef: sourceRefOf(sourceRef), timezone: ctx.timezone });
  }
  const { getGoogleEventForEdit } = await import('@/lib/google-calendar-write');
  return getGoogleEventForEdit(calendarId, eventId, ctx.timezone);
}

function scopeOf(value: unknown): ChangeScope {
  return value === 'series' ? 'series' : 'instance';
}

export async function changeEvent(
  request: NextRequest,
  id: string,
  input: {
    draft?: unknown; etag?: unknown; scope?: unknown; seriesId?: unknown; sourceRef?: unknown;
    dayWas?: unknown; timeWas?: unknown; repeatChanged?: unknown; timesChanged?: unknown;
    titleChanged?: unknown; placeChanged?: unknown;
  },
): Promise<void> {
  if (!input.draft || typeof input.draft !== 'object' || typeof input.etag !== 'string') {
    throw new CalendarWriteError('calendarWrite.badDate', 'That change does not look right.');
  }
  const caller = await callerOf(request);
  const ctx = await writeContext();
  const { calendarId, eventId } = locateEvent(ctx, id);
  const source = await assertMayWrite(ctx, calendarId, caller);
  const scope = scopeOf(input.scope);
  const repeatChanged = input.repeatChanged === true;
  // Only a plain "no" leaves the times alone; anything else is held to the full rules.
  const timesChanged = input.timesChanged !== false;
  const titleChanged = input.titleChanged !== false;
  const placeChanged = input.placeChanged !== false;
  // A day of a series arrives with its series' id; a one-off has none.
  const seriesId = typeof input.seriesId === 'string' && input.seriesId !== '' ? input.seriesId : undefined;
  checkChangeScope(scope, repeatChanged, seriesId !== undefined);
  const dayWas = checkDayWas(input.dayWas, isoDateInTZ(new Date(), ctx.timezone));
  const timeWas = readTimeWas(input.timeWas, dayWas);
  const event = normalizeEventDraft(input.draft as EventDraft, { timezone: ctx.timezone, timesChanged });
  countWrite(request);
  if (source === 'icloud') {
    const { source: icloud, account } = await icloudTarget(ctx, calendarId);
    const { updateICloudEvent } = await import('@/lib/icloud-calendar-write');
    await updateICloudEvent(icloud, account, {
      eventId, sourceRef: sourceRefOf(input.sourceRef), etag: input.etag, scope, dayWas, ...(timeWas ? { timeWas } : {}),
      event, repeatChanged, timesChanged, titleChanged, placeChanged, timezone: ctx.timezone,
    });
    bumpCalendarRevision();
    return;
  }
  const { updateGoogleEvent } = await import('@/lib/google-calendar-write');
  await updateGoogleEvent({
    calendarId,
    eventId,
    etag: input.etag,
    scope,
    seriesId,
    dayWas,
    ...(timeWas ? { timeWas } : {}),
    event,
    repeatChanged,
    timesChanged,
    titleChanged,
    placeChanged,
    // The grown-up code guards "every time" by its scope, and every kiosk shares one token.
    refuseSeriesId: caller === 'wall',
    timezone: ctx.timezone,
  });
  bumpCalendarRevision();
}

export async function removeEvent(request: NextRequest, id: string, input: { scope?: unknown; seriesId?: unknown; sourceRef?: unknown; etag?: unknown }): Promise<void> {
  const caller = await callerOf(request);
  const ctx = await writeContext();
  const { calendarId, eventId } = locateEvent(ctx, id);
  const source = await assertMayWrite(ctx, calendarId, caller);
  countWrite(request);
  if (source === 'icloud') {
    const { source: icloud, account } = await icloudTarget(ctx, calendarId);
    const { deleteICloudEvent } = await import('@/lib/icloud-calendar-write');
    await deleteICloudEvent(icloud, account, {
      eventId, sourceRef: sourceRefOf(input.sourceRef), scope: scopeOf(input.scope), timezone: ctx.timezone,
      ...(typeof input.etag === 'string' ? { etag: input.etag } : {}),
    });
    bumpCalendarRevision();
    return;
  }
  const { deleteGoogleEvent } = await import('@/lib/google-calendar-write');
  await deleteGoogleEvent({
    calendarId,
    eventId,
    scope: scopeOf(input.scope),
    seriesId: typeof input.seriesId === 'string' ? input.seriesId : undefined,
  });
  bumpCalendarRevision();
}

// ── What the forms offer ─────────────────────────────────────────────

export interface EntryCalendar {
  id: string;
  name: string;
  color: string;
  source: 'google' | 'icloud';
}

/** What the phone and the wall need to draw "Add event" and its form. */
export interface CalendarEntryInfo {
  /** The household turned adding on. */
  enabled: boolean;
  /** Where Google stands, for the phone's card and the wall; null on a hub with no Google calendars. */
  google: GoogleEntryState | null;
  /**
   * Where Google would stand with adding on, whatever is saved now. Settings
   * goes by this and the switch as it is on the page, so its sign-in step
   * shows the moment the switch flips, before the change is saved.
   */
  googleIfOn: GoogleEntryState;
  /** Calendars a new event can go on now, in the household's order. Empty means no "Add event". */
  calendars: EntryCalendar[];
  /** Google is signed in but could not be asked about the calendars ticked for adding, so none of them is listed. */
  googleUnreachable?: true;
  /** Shown calendars left out of `calendars` because they can only be read (`readOnlyCalendars`); absent when none are. */
  readOnlyShown?: ReadOnlyCalendars;
  defaultCalendarId: string | null;
  /** How long a new event lasts until changed, in minutes. */
  defaultMinutes: number;
  /** The household's clock, which every form works in. */
  timezone: string;
  /** The household's setting for the walls; each wall's own switch overrides it there. */
  wallDefault: boolean;
}

const DEFAULT_MINUTES = 60;

/** The module types that add events, whose Calendars choice decides where a new one can go. */
const CALENDAR_MODULE_TYPES: ReadonlySet<string> = new Set(['calendar', 'fullscreen-calendar', 'multi-month']);

/**
 * `info` as one calendar module offers it: only the calendars that module
 * shows (`entryForModule`, the rule the wall runs on what it already holds).
 * For the phone's form when it was opened by a wall's code, which names the
 * module and not the calendars. A module the config does not have, or one
 * that is not a calendar, changes nothing: the code was made by a layout
 * that has since been edited, and the form still has to open.
 */
export async function entryInfoForModule(info: CalendarEntryInfo, moduleId: string): Promise<CalendarEntryInfo> {
  const config = await readConfig();
  let found: ModuleInstance | undefined;
  // With displays the top-level screens are a copy nothing renders, whose
  // modules keep the ids of the ones a display shows: only a live one counts.
  forEachConfigModule(config, (mod, site) => {
    if (!found && site.live && mod.id === moduleId && CALENDAR_MODULE_TYPES.has(mod.type)) found = mod;
  });
  if (!found) return info;
  const choice = found.config as { sourceFilter?: string[]; peopleFilter?: CalendarPeopleFilter };
  // Multi-Month has no people filter, and a stray one in its saved config must not count.
  const filter = found.type === 'multi-month' ? undefined : choice.peopleFilter;
  if (!hasPeopleFilter(filter)) return entryForModule(info, { sourceFilter: choice.sourceFilter });
  const family = await readFamilyData();
  const people = calendarPeopleForFamily(family.members, config.settings.calendar);
  return entryForModule(info, { sourceFilter: choice.sourceFilter, people: peopleSelection(filter, people, family.groups) });
}


export async function calendarEntryInfo(): Promise<CalendarEntryInfo> {
  const ctx = await writeContext();
  const calendar = ctx.config.settings.calendar;
  const entry = calendar.eventEntry;
  const wallDefault = wallMayWrite(ctx.config.settings);
  const base = { enabled: Boolean(entry?.enabled), defaultMinutes: entry?.defaultMinutes ?? DEFAULT_MINUTES, timezone: ctx.timezone, wallDefault };
  const googleIfOn = await (await import('@/lib/google-auth')).getGoogleEntryState(true);
  const google = ctx.googleIds.length > 0 ? googleEntryStateWithSetting(googleIfOn, base.enabled) : null;
  if (!base.enabled) return { ...base, google, googleIfOn, calendars: [], defaultCalendarId: null };

  const googleEntry = ctx.entryIds.filter((id) => ctx.googleIds.includes(id));
  let labels = new Map<string, { name: string; color: string; writable: boolean }>();
  let googleUnreachable = false;
  // Every shown Google calendar, not only the ticked ones: the form says when
  // some it leaves out can only be read. The same hourly list the event fetch reads.
  if (google === 'ready' && ctx.googleIds.length > 0) {
    try {
      labels = await (await import('@/lib/google-calendar')).googleCalendarLabels(ctx.googleIds);
    } catch (err) {
      // Google or the internet is down. The form still gets everything else
      // (iCloud calendars, the settings), so one a phone has open stays open.
      log.warn('Google calendar names unavailable for the event form', err);
    }
    // None known, not even from before (a hub just restarted with Google out
    // of reach): say so, rather than that no calendar is picked.
    googleUnreachable = googleEntry.length > 0 && !googleEntry.some((id) => labels.has(id));
  }
  const icloud = new Map((calendar.icloudSources ?? []).map((s) => [s.id, s]));
  const looks = calendar.calendarOverrides;
  const calendars: EntryCalendar[] = [];
  for (const id of ctx.entryIds) {
    const label = labels.get(id);
    // Named and coloured as the household set them, the way the wall draws the events.
    if (label?.writable) calendars.push({ id, ...calendarLook(id, { name: label.name, color: label.color }, looks), source: 'google' });
    const source = icloud.get(id);
    if (source) calendars.push({ id, ...calendarLook(id, { name: source.name, color: source.color }, looks), source: 'icloud' });
  }
  const preferred = entry?.defaultCalendarId;
  const defaultCalendarId = calendars.find((c) => c.id === preferred)?.id ?? calendars[0]?.id ?? null;
  // Home Screens' own app before Google allows it to add: no Google calendar can take an event.
  const readOnlyShown = readOnlyCalendars(calendar, (id) => (google === 'notOffered' ? false : labels.get(id)?.writable));
  return {
    ...base, google, googleIfOn, calendars, defaultCalendarId,
    ...(googleUnreachable ? { googleUnreachable: true as const } : {}),
    ...(readOnlyShown ? { readOnlyShown } : {}),
  };
}
