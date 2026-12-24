import type { CalendarEvent } from '@/types/config';
import { HIDDEN_EVENTS_LIMITS, type HiddenEvent, type HiddenEventScope, type HiddenEventsData } from '@/types/hidden-events';
import { isFullHexColor } from './hex-color';
import { addIsoDays, isIsoDate } from './iso-date';
import { RefusalError } from './refusal';
import { clampText, oneLineText } from './text-length';
import { parseEventWallTime } from './calendar-utils';
import { localISODate } from './timezone';

/**
 * The rules for hidden calendar events, shared by the hub's routes, the
 * phone, the wall and the editor. Pure, so each surface asks the same
 * question the hub answers.
 */

export class HiddenEventsError extends RefusalError {
  constructor(status: number, code: 'hiddenEvents.tooMany', message: string, params?: Record<string, string | number>) {
    super(status, code, message, params ? { params } : {});
    this.name = 'HiddenEventsError';
  }
}

/** The day or instant a calendar link's event id ends with: what tells one day of a series from the next. */
const OCCURRENCE_SUFFIX = /:\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z)?$/;

/**
 * What names every day of a repeating event, or null for an event that
 * happens once (or whose source gives no way to tell). Google names the
 * series itself; a calendar link or iCloud event's id is its series plus the
 * day, so the series is the id without the day.
 */
function eventSeriesKey(event: Pick<CalendarEvent, 'id' | 'sourceId' | 'seriesId' | 'repeats'>): string | null {
  if (event.seriesId) return `${event.sourceId ?? ''}\n${event.seriesId}`;
  if (!event.repeats || !OCCURRENCE_SUFFIX.test(event.id)) return null;
  return event.id.replace(OCCURRENCE_SUFFIX, '');
}

/** True when hiding this event can ask "just this day or every time". */
export function canHideEveryTime(event: Pick<CalendarEvent, 'id' | 'sourceId' | 'seriesId' | 'repeats'>): boolean {
  return eventSeriesKey(event) !== null;
}

/** The events with the hidden ones left out; the same array back when nothing is hidden. */
export function applyHiddenEvents(events: CalendarEvent[], hidden: readonly HiddenEvent[]): CalendarEvent[] {
  if (hidden.length === 0) return events;
  const days = new Set<string>();
  const series = new Set<string>();
  for (const h of hidden) (h.scope === 'series' ? series : days).add(h.key);
  const kept = events.filter((ev) => {
    if (days.has(ev.id)) return false;
    if (series.size === 0) return true;
    const key = eventSeriesKey(ev);
    return key === null || !series.has(key);
  });
  return kept.length === events.length ? events : kept;
}

/** The last household day an event touches: an all-day event's end is the day after its last. */
function lastDayOf(start: string, end: string | undefined, allDay: boolean, timezone: string): string | null {
  if (allDay) {
    const first = start.slice(0, 10);
    if (!isIsoDate(first)) return null;
    const until = end?.slice(0, 10);
    return until && isIsoDate(until) && until > first ? addIsoDays(until, -1) : first;
  }
  // A time with no zone on it is already the household's clock (Google sends
  // those); reading it as an instant would put it on the hub's own clock.
  const from = parseEventWallTime(start, timezone);
  if (Number.isNaN(from.getTime())) return null;
  const to = end ? parseEventWallTime(end, timezone) : from;
  // An event that ends at midnight belongs to the day before.
  const last = Number.isNaN(to.getTime()) || to <= from ? from : new Date(to.getTime() - 1);
  return localISODate(last);
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? clampText(oneLineText(value), max) : '');

/**
 * What a hide request says, checked: `{ scope, event: { id, title, start,
 * end?, allDay, sourceId, sourceName?, calendarColor?, seriesId?, repeats? } }`.
 * Null when it does not name an event, or asks for every time of an event
 * that happens once.
 */
export function hiddenEventFrom(
  input: { scope?: unknown; event?: unknown },
  id: string,
  now: Date,
  timezone: string,
): HiddenEvent | null {
  const scope: HiddenEventScope | null = input.scope === 'event' || input.scope === 'series' ? input.scope : null;
  const ev = input.event && typeof input.event === 'object' && !Array.isArray(input.event) ? input.event as Record<string, unknown> : null;
  if (!scope || !ev) return null;
  const eventId = typeof ev.id === 'string' ? ev.id : '';
  const start = typeof ev.start === 'string' ? ev.start : '';
  const sourceId = typeof ev.sourceId === 'string' ? ev.sourceId : '';
  if (!eventId || eventId.length > HIDDEN_EVENTS_LIMITS.maxKeyLength || sourceId.length > HIDDEN_EVENTS_LIMITS.maxKeyLength) return null;
  const allDay = ev.allDay === true;
  const lastDay = lastDayOf(start, typeof ev.end === 'string' ? ev.end : undefined, allDay, timezone);
  if (!lastDay) return null;
  const key = scope === 'event' ? eventId : eventSeriesKey({
    id: eventId,
    sourceId,
    seriesId: typeof ev.seriesId === 'string' && ev.seriesId ? ev.seriesId : undefined,
    repeats: ev.repeats === true,
  });
  if (!key || key.length > HIDDEN_EVENTS_LIMITS.maxKeyLength) return null;
  const sourceName = text(ev.sourceName, HIDDEN_EVENTS_LIMITS.maxNameLength);
  return {
    id,
    scope,
    key,
    title: text(ev.title, HIDDEN_EVENTS_LIMITS.maxTitleLength),
    start: start.slice(0, 40),
    allDay,
    lastDay,
    sourceId,
    ...(sourceName ? { sourceName } : {}),
    ...(isFullHexColor(ev.calendarColor) ? { color: ev.calendarColor } : {}),
    hiddenAt: now.toISOString(),
  };
}

/** The body of `POST /api/calendar/hidden` for an event as a calendar answer carried it. */
export function hideRequestBody(event: CalendarEvent, scope: HiddenEventScope): { scope: HiddenEventScope; event: Record<string, unknown> } {
  return {
    scope,
    event: {
      id: event.id, title: event.title, start: event.start, end: event.end, allDay: event.allDay === true,
      sourceId: event.sourceId ?? '', sourceName: event.sourceName, calendarColor: event.calendarColor,
      seriesId: event.seriesId, repeats: event.repeats === true,
    },
  };
}

/** The calendars the home shows now: their ids, and each link's id by its fingerprint. */
export interface ShownCalendars {
  ids: ReadonlySet<string>;
  /** Every calendar in the settings, the switched-off ones too. */
  configured: ReadonlySet<string>;
  links: ReadonlyMap<string, string>;
}

/**
 * The id a removed calendar link has now that it was added again. Only for a
 * calendar gone from the settings: with the same link in there twice, one that
 * is only switched off still owns its hidden events, and the other never had them.
 */
function readdedAs(h: HiddenEvent, calendars: ShownCalendars): string | undefined {
  return h.link === undefined || calendars.configured.has(h.sourceId) ? undefined : calendars.links.get(h.link);
}

/** Whether the calendar a hidden event is on is one the home shows. */
function onShownCalendar(h: HiddenEvent, calendars: ShownCalendars): boolean {
  // An event that never said which calendar it is on is not on a removed one.
  return h.sourceId === '' || calendars.ids.has(h.sourceId) || readdedAs(h, calendars) !== undefined;
}

/**
 * The entries of a calendar link that was removed and added again, under the
 * id it has now, so what the family hid on it stays hidden. The same array
 * back when there is nothing to carry over.
 */
export function followReaddedLinks(hidden: HiddenEvent[], calendars: ShownCalendars): HiddenEvent[] {
  let changed = false;
  const next = hidden.map((h) => {
    const id = readdedAs(h, calendars);
    if (id === undefined || !h.key.startsWith(`${h.sourceId}:`)) return h;
    changed = true;
    return { ...h, sourceId: id, key: `${id}${h.key.slice(h.sourceId.length)}` };
  });
  return changed ? next : hidden;
}

/**
 * The entries worth listing: those on a calendar the home shows. One on a
 * removed or switched-off calendar is kept but not offered, because "Show
 * again" could not show it; it is back in the list when its calendar is.
 */
export function hiddenOnShownCalendars(hidden: readonly HiddenEvent[], calendars: ShownCalendars): HiddenEvent[] {
  return hidden.filter((h) => onShownCalendar(h, calendars));
}

/**
 * A hidden day is kept for six weeks after its day (a month view shows days
 * already past, and one hidden there has to stay hidden); "every time" is
 * kept until someone shows it again. The same object back when nothing has passed.
 */
export function sweepHiddenEvents(data: HiddenEventsData, today: string): HiddenEventsData {
  const oldest = addIsoDays(today, -HIDDEN_EVENTS_LIMITS.keepDays);
  const kept = data.hidden.filter((h) => h.scope === 'series' || h.lastDay >= oldest);
  return kept.length === data.hidden.length ? data : { hidden: kept };
}

/**
 * Hide one more. Hiding what is already hidden changes nothing and answers
 * the entry that was there. A full list first lets go of entries on calendars
 * the home no longer shows: nobody can see those to clear them.
 */
export function addHiddenEvent(data: HiddenEventsData, entry: HiddenEvent, calendars?: ShownCalendars): { data: HiddenEventsData; entry: HiddenEvent } {
  const already = data.hidden.find((h) => h.scope === entry.scope && h.key === entry.key);
  if (already) return { data, entry: already };
  const hidden = calendars && data.hidden.length >= HIDDEN_EVENTS_LIMITS.max ? hiddenOnShownCalendars(data.hidden, calendars) : data.hidden;
  if (hidden.length >= HIDDEN_EVENTS_LIMITS.max) {
    throw new HiddenEventsError(409, 'hiddenEvents.tooMany', 'Too many hidden events', { max: HIDDEN_EVENTS_LIMITS.max });
  }
  return { data: { hidden: [...hidden, entry] }, entry };
}

/** Show one again. Already shown is the same object back. */
export function removeHiddenEvent(data: HiddenEventsData, id: string): HiddenEventsData {
  const kept = data.hidden.filter((h) => h.id !== id);
  return kept.length === data.hidden.length ? data : { hidden: kept };
}

/** True while a wall may still take back what was hidden: its Undo, and nothing older. */
export function wallMayShowAgain(entry: HiddenEvent, now: Date): boolean {
  const at = Date.parse(entry.hiddenAt);
  return Number.isFinite(at) && now.getTime() - at <= HIDDEN_EVENTS_LIMITS.wallUndoMs && now.getTime() >= at - 60_000;
}

/** The list as the family reads it: "every time" first, A to Z, then single days, soonest first. */
export function hiddenEventsList(hidden: readonly HiddenEvent[]): { everyTime: HiddenEvent[]; oneDay: HiddenEvent[] } {
  const everyTime = hidden.filter((h) => h.scope === 'series').sort((a, b) => a.title.localeCompare(b.title));
  const oneDay = hidden.filter((h) => h.scope === 'event').sort((a, b) => a.lastDay.localeCompare(b.lastDay) || a.start.localeCompare(b.start));
  return { everyTime, oneDay };
}

const isEntry = (value: unknown): value is HiddenEvent => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const h = value as Record<string, unknown>;
  return typeof h.id === 'string' && h.id !== ''
    && (h.scope === 'event' || h.scope === 'series')
    && typeof h.key === 'string' && h.key !== '' && h.key.length <= HIDDEN_EVENTS_LIMITS.maxKeyLength
    && typeof h.title === 'string' && h.title.length <= HIDDEN_EVENTS_LIMITS.maxTitleLength * 2
    && typeof h.start === 'string'
    && typeof h.allDay === 'boolean'
    && typeof h.lastDay === 'string' && isIsoDate(h.lastDay)
    && typeof h.sourceId === 'string'
    && (h.sourceName === undefined || typeof h.sourceName === 'string')
    && (h.color === undefined || isFullHexColor(h.color))
    && (h.link === undefined || (typeof h.link === 'string' && h.link.length <= HIDDEN_EVENTS_LIMITS.maxNameLength))
    && typeof h.hiddenAt === 'string';
};

/** A backup's hidden events, checked before a restore writes them: what is wrong with them, or null. */
export function validateHiddenEventsData(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'hidden events must be an object';
  const hidden = (value as { hidden?: unknown }).hidden;
  if (!Array.isArray(hidden)) return 'hidden events must hold a list';
  if (hidden.length > HIDDEN_EVENTS_LIMITS.max) return `at most ${HIDDEN_EVENTS_LIMITS.max} hidden events`;
  return hidden.every(isEntry) ? null : 'a hidden event is not shaped like one';
}
