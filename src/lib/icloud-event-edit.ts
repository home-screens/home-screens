import ical, { type DateWithTimeZone, type VEvent } from 'node-ical';
import type { calendar_v3 } from '@googleapis/calendar';
import type { CalendarEvent } from '@/types/config';
import {
  CalendarWriteError,
  repeatToRRule,
  seriesRuleFollows,
  type ChangeScope,
  type NormalizedEvent,
  type TimeWas,
} from '@/lib/calendar-write';
import { seriesTimes, toGoogleTimes, writeRefusalForStatus } from '@/lib/google-calendar-write';
import { parseICSEvents } from '@/lib/ical-calendar';
import {
  escapeIcsText,
  getProp,
  icsDate,
  icsLocal,
  icsUtc,
  isoFromIcsDate,
  localFromIcs,
  paramOf,
  parseContentLine,
  parseIcsDocument,
  propName,
  serializeIcsDocument,
  setProp,
  textOf,
  uidOf,
  type IcsComponent,
  type IcsContentLine,
} from '@/lib/ics-document';
import { normalizeIcsTimezones } from '@/lib/ics-timezones';
import { ensureVTimezone, vtimezoneFor, wallTime } from '@/lib/ics-vtimezone';
import { DAY_MS, addIsoDays, isIsoDate, isoUtcMs } from '@/lib/iso-date';
import { isKnownTimezone, isoDateInTZ, localISODate, parseDateInTZ } from '@/lib/timezone';

/**
 * What an iCloud event's stored text is and how a change rewrites it: the
 * calendar object for a new event, finding the day the family tapped, and
 * the rules for changing or skipping one day or every time. Text in, text
 * out; sending it to iCloud is icloud-calendar-write.ts.
 */

/** The property that marks events made here, the iCloud twin of Google's private `homeScreens` marker. */
export const ICLOUD_MARKER_PROPERTY = 'X-HOME-SCREENS';
export const ICLOUD_PRODID = '-//Home Screens//EN';

// ── Days of a series ──────────────────────────────────────────────────

/** A day of a series as RECURRENCE-ID and EXDATE name it: a date in an all-day series, an instant in a timed one. */
export type OccurrenceRef = { date: string } | { instant: number };

function isDateValue(line: IcsContentLine): boolean {
  return (paramOf(line, 'VALUE') ?? '').toUpperCase() === 'DATE' || /^\d{8}$/.test(line.value.trim());
}

/** Which zone a TZID (or a floating time, with none) is read in. */
type ZoneFor = (tzid: string | undefined) => string;

export function zoneReader(masterZone: string, timezone: string): ZoneFor {
  // A TZID that is not an IANA name ("Central Standard Time") is the one the
  // main event uses, which node-ical has already resolved to `masterZone`.
  return (tzid) => (tzid ? (isKnownTimezone(tzid) ? tzid : masterZone) : timezone);
}

/** The dates or instants a DTSTART, RECURRENCE-ID or EXDATE line names. */
function readDateValues(line: string, zoneFor: ZoneFor): OccurrenceRef[] {
  const parsed = parseContentLine(line);
  const asDate = (paramOf(parsed, 'VALUE') ?? '').toUpperCase() === 'DATE';
  const tzid = paramOf(parsed, 'TZID');
  const refs: OccurrenceRef[] = [];
  for (const raw of parsed.value.split(',')) {
    const value = raw.trim();
    if (asDate || /^\d{8}$/.test(value)) {
      if (/^\d{8}/.test(value)) refs.push({ date: isoFromIcsDate(value) });
    } else if (/^\d{8}T\d{6}Z$/i.test(value)) {
      refs.push({ instant: Date.parse(`${localFromIcs(value)}Z`) });
    } else if (/^\d{8}T\d{6}$/.test(value)) {
      refs.push({ instant: parseDateInTZ(localFromIcs(value), zoneFor(tzid)).getTime() });
    }
  }
  return refs;
}

function dayOf(ref: OccurrenceRef, timezone: string): string {
  return 'date' in ref ? ref.date : isoDateInTZ(new Date(ref.instant), timezone);
}

function sameOccurrence(a: OccurrenceRef, b: OccurrenceRef, timezone: string): boolean {
  if ('date' in a && 'date' in b) return a.date === b.date;
  if ('instant' in a && 'instant' in b) return a.instant === b.instant;
  return dayOf(a, timezone) === dayOf(b, timezone);
}

/**
 * A RECURRENCE-ID or EXDATE line for one day of a series, in the form the
 * series' own DTSTART uses (RFC 5545 says they must match): a date, a UTC
 * time, or a wall time in the same TZID. Also that day's own DTSTART and
 * DTEND, when a changed day keeps the times its series gives it.
 */
function lineLike(name: 'RECURRENCE-ID' | 'EXDATE' | 'DTSTART' | 'DTEND', dtstart: string, ref: OccurrenceRef, masterZone: string): string {
  const start = parseContentLine(dtstart);
  if (isDateValue(start)) return `${name};VALUE=DATE:${icsDate(dayOf(ref, masterZone))}`;
  const ms = 'instant' in ref ? ref.instant : parseDateInTZ(`${ref.date}${localFromIcs(start.value.trim()).slice(10)}`, masterZone).getTime();
  if (/Z$/i.test(start.value.trim())) return `${name}:${icsUtc(ms)}`;
  const tzParam = start.params.find((p) => /^TZID=/i.test(p));
  return `${name}${tzParam ? `;${tzParam}` : ''}:${icsLocal(wallTime(ms, masterZone))}`;
}

type EventTimes = Pick<calendar_v3.Schema$Event, 'start' | 'end'>;

/** A start or end in Google's shape (what `toGoogleTimes` and `seriesTimes` answer) as an ICS line. */
function timeLine(name: string, when: calendar_v3.Schema$EventDateTime | undefined): string {
  if (when?.date) return `${name};VALUE=DATE:${icsDate(when.date)}`;
  return `${name};TZID=${when?.timeZone ?? 'UTC'}:${icsLocal(when?.dateTime ?? '')}`;
}

function yearOf(times: EventTimes): number {
  return Number((times.start?.date ?? times.start?.dateTime ?? '').slice(0, 4));
}

// ── New events ────────────────────────────────────────────────────────

/**
 * The calendar object for a new event: an all-day event as dates with its
 * exclusive end, a timed one on the household's clock with that zone's
 * VTIMEZONE, the repeat's RRULE, and the Home Screens marker.
 */
export function buildICloudEvent(event: NormalizedEvent, opts: { uid: string; now: Date }): string {
  const times = toGoogleTimes(event);
  const rrule = repeatToRRule(event);
  const vevent: IcsComponent = {
    name: 'VEVENT',
    props: [
      `UID:${opts.uid}`,
      `DTSTAMP:${icsUtc(opts.now.getTime())}`,
      timeLine('DTSTART', times.start),
      timeLine('DTEND', times.end),
      `SUMMARY:${escapeIcsText(event.title)}`,
      ...(event.location ? [`LOCATION:${escapeIcsText(event.location)}`] : []),
      ...(rrule ? [rrule] : []),
      `${ICLOUD_MARKER_PROPERTY}:1`,
    ],
    children: [],
  };
  const calendar: IcsComponent = {
    name: 'VCALENDAR',
    props: [`PRODID:${ICLOUD_PRODID}`, 'VERSION:2.0', 'CALSCALE:GREGORIAN'],
    children: event.allDay ? [vevent] : [vtimezoneFor(event.timeZone, yearOf(times)), vevent],
  };
  return serializeIcsDocument(calendar);
}

// ── Finding the day that was tapped ───────────────────────────────────

const OCCURRENCE_ID = /^(.+):(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}\.\d{3}Z)?)$/;

/**
 * An iCloud event's id on the wall is `<calendarId>:<uid>:<occurrence>`,
 * where the occurrence is the day (all day) or the start instant (timed).
 * This splits the part after the calendar. A UID may hold colons of its own;
 * the occurrence never does at its end, so it is read from there.
 */
export function splitICloudEventId(eventId: string): { uid: string; occurrence: string } | null {
  const match = OCCURRENCE_ID.exec(eventId);
  return match ? { uid: match[1], occurrence: match[2] } : null;
}

/** The day of a series (or the one-off) the family tapped, as the stored object holds it. */
export interface LocatedOccurrence {
  uid: string;
  /** The object holds a repeating series: its main event has an RRULE. */
  series: boolean;
  /** For a day of a series, its original start, the way RECURRENCE-ID names it. */
  recurrenceId?: OccurrenceRef;
  /** That day as the wall shows it. */
  shown: CalendarEvent;
  /** The series' own first start, for moving it by the days one day moved. */
  seriesStart: calendar_v3.Schema$EventDateTime;
  /** The IANA zone the main event's times are written in (the household's for floating times). */
  masterZone: string;
}

const PROBE_SOURCE = { id: 'icloud-write', name: 'iCloud event', color: '' };

export function notEditable(): CalendarWriteError {
  return new CalendarWriteError('calendarWrite.notEditable', "That event can't be changed here.", undefined, { status: 403 });
}

function gone(): CalendarWriteError {
  return writeRefusalForStatus(404, 'iCloud');
}

/** A changed day's key the way the wall's event id carries it (its own all-day-ness, as `parseICSEvents` reads it). */
function changedDayKey(day: VEvent): string {
  return day.datetype === 'date' ? localISODate(day.start) : day.start.toISOString();
}

function refOf(date: DateWithTimeZone): OccurrenceRef {
  return date.dateOnly ? { date: localISODate(date) } : { instant: date.getTime() };
}

/**
 * Find the day `eventId` names in a stored object, read the same way the
 * wall read it (so its id matches), and what a change needs to know about
 * it. Throws `gone` when the object no longer holds that day.
 */
export function locateOccurrence(text: string, eventId: string, timezone: string): LocatedOccurrence {
  const ref = splitICloudEventId(eventId);
  if (!ref) throw notEditable();
  const parsed = ical.sync.parseICS(normalizeIcsTimezones(text, { floatingZone: timezone }).text);
  const entry = Object.prototype.hasOwnProperty.call(parsed, ref.uid) ? parsed[ref.uid] : undefined;
  if (!entry || entry.type !== 'VEVENT' || !entry.start) throw gone();
  const at = isIsoDate(ref.occurrence) ? parseDateInTZ(ref.occurrence, timezone).getTime() : Date.parse(ref.occurrence);
  const shown = parseICSEvents(text, PROBE_SOURCE, new Date(at - 2 * DAY_MS), new Date(at + 3 * DAY_MS), timezone)
    .find((e) => e.id === `${PROBE_SOURCE.id}:${ref.uid}:${ref.occurrence}`);
  if (!shown) throw gone();

  const series = Boolean(entry.rrule);
  const masterTz = entry.start.tz;
  const masterZone = masterTz && isKnownTimezone(masterTz) ? masterTz : timezone;
  let recurrenceId: OccurrenceRef | undefined;
  if (series) {
    // node-ical files each changed day under two keys (its date and its instant).
    const changedDays = [...new Set(Object.values(entry.recurrences ?? {}))] as VEvent[];
    const changed = changedDays.find((day) => day.start && day.recurrenceid && changedDayKey(day) === ref.occurrence);
    if (changed?.recurrenceid) recurrenceId = refOf(changed.recurrenceid);
    else recurrenceId = entry.datetype === 'date' ? { date: ref.occurrence.slice(0, 10) } : { instant: at };
  }
  return {
    uid: ref.uid,
    series,
    ...(recurrenceId ? { recurrenceId } : {}),
    shown,
    seriesStart: entry.datetype === 'date' ? { date: localISODate(entry.start) } : { dateTime: entry.start.toISOString() },
    masterZone,
  };
}

// ── Changing the stored text ──────────────────────────────────────────

interface ObjectEvents {
  master?: IcsComponent;
  changed: IcsComponent[];
}

export function eventsOf(calendar: IcsComponent, uid: string): ObjectEvents {
  const vevents = calendar.children.filter((c) => c.name === 'VEVENT' && uidOf(c) === uid);
  return {
    master: vevents.find((c) => getProp(c, 'RECURRENCE-ID') === undefined),
    changed: vevents.filter((c) => getProp(c, 'RECURRENCE-ID') !== undefined),
  };
}

export function findChanged(changed: IcsComponent[], ref: OccurrenceRef, zoneFor: ZoneFor, timezone: string): IcsComponent | undefined {
  return changed.find((c) => {
    const rid = readDateValues(getProp(c, 'RECURRENCE-ID') ?? '', zoneFor)[0];
    return rid !== undefined && sameOccurrence(rid, ref, timezone);
  });
}

const TIMING_PROPS = ['DTSTART', 'DTEND', 'DURATION', 'RRULE', 'EXDATE', 'RDATE', 'RECURRENCE-ID'];

function timingOf(component: IcsComponent): string {
  return component.props.filter((p) => TIMING_PROPS.includes(propName(p))).join('\n');
}

/** Stamp a component as revised now; a change of when it happens also bumps SEQUENCE (RFC 5545 3.8.7.4). */
function markRevised(component: IcsComponent, now: Date, timingBefore: string): void {
  setProp(component, 'DTSTAMP', `DTSTAMP:${icsUtc(now.getTime())}`);
  if (getProp(component, 'LAST-MODIFIED') !== undefined) setProp(component, 'LAST-MODIFIED', `LAST-MODIFIED:${icsUtc(now.getTime())}`);
  if (timingOf(component) !== timingBefore) {
    const sequence = Number(parseContentLine(getProp(component, 'SEQUENCE') ?? 'SEQUENCE:0').value) || 0;
    setProp(component, 'SEQUENCE', `SEQUENCE:${sequence + 1}`);
  }
}

function setTitle(component: IcsComponent, title: string): void {
  setProp(component, 'SUMMARY', `SUMMARY:${escapeIcsText(title)}`);
}

function setPlace(component: IcsComponent, location: string | undefined): void {
  if ((textOf(component, 'LOCATION') ?? '') === (location ?? '')) return;
  setProp(component, 'LOCATION', location ? `LOCATION:${escapeIcsText(location)}` : null);
  // Apple keeps the map pin for a place beside its text; a pin for the old
  // place would put the event somewhere it no longer is.
  setProp(component, 'X-APPLE-STRUCTURED-LOCATION', null);
}

function setTimes(component: IcsComponent, times: EventTimes): void {
  setProp(component, 'DTSTART', timeLine('DTSTART', times.start ?? undefined));
  setProp(component, 'DTEND', timeLine('DTEND', times.end ?? undefined));
  setProp(component, 'DURATION', null);
}

/**
 * Give a new changed day the times its series already gives that day, as the
 * wall read them, written the way the series writes its own. For a change
 * that leaves the times alone (a new name for one day): the day needs a
 * DTSTART of its own, and it must be the true one, however long the event.
 */
function setTimesAsShown(component: IcsComponent, master: IcsComponent, shown: CalendarEvent, masterZone: string): void {
  const dtstart = getProp(master, 'DTSTART') ?? '';
  const refFor = (value: string): OccurrenceRef => (shown.allDay ? { date: value.slice(0, 10) } : { instant: Date.parse(value) });
  setProp(component, 'DTSTART', lineLike('DTSTART', dtstart, refFor(shown.start), masterZone));
  setProp(component, 'DTEND', lineLike('DTEND', dtstart, refFor(shown.end), masterZone));
}

/** Properties that belong to a series as a whole, never to one changed day. */
const SERIES_ONLY = new Set(['RRULE', 'RDATE', 'EXDATE', 'EXRULE', 'DTSTART', 'DTEND', 'DURATION', 'RECURRENCE-ID', 'DTSTAMP']);

/** A changed day copied from the series: everything it carries (alarms, invitees, notes) except its timing. */
function newChangedDay(master: IcsComponent, ref: OccurrenceRef, masterZone: string): IcsComponent {
  const props = master.props.filter((p) => !SERIES_ONLY.has(propName(p)));
  const uidAt = props.findIndex((p) => propName(p) === 'UID');
  props.splice(uidAt + 1, 0, lineLike('RECURRENCE-ID', getProp(master, 'DTSTART') ?? '', ref, masterZone));
  return { name: 'VEVENT', props, children: structuredClone(master.children) };
}

function insertAfterEvent(calendar: IcsComponent, uid: string, component: IcsComponent): void {
  let last = -1;
  calendar.children.forEach((c, i) => {
    if (c.name === 'VEVENT' && uidOf(c) === uid) last = i;
  });
  calendar.children.splice(last + 1, 0, component);
}

/** How long a component runs, in milliseconds, or null without both ends. */
function spanOf(component: IcsComponent, zoneFor: ZoneFor): number | null {
  const start = readDateValues(getProp(component, 'DTSTART') ?? '', zoneFor)[0];
  const end = readDateValues(getProp(component, 'DTEND') ?? '', zoneFor)[0];
  if (!start || !end) return null;
  if ('date' in start && 'date' in end) return isoUtcMs(end.date) - isoUtcMs(start.date);
  if ('instant' in start && 'instant' in end) return end.instant - start.instant;
  return null;
}

/** An RRULE's UNTIL in the other form, for a series that turned all day or timed (RFC 5545 wants UNTIL to match DTSTART). */
function untilFor(rrule: string, allDay: boolean, timezone: string): string {
  return rrule.replace(/UNTIL=(\d{8}(?:T\d{6}Z?)?)/i, (whole, value: string) => {
    if (allDay) {
      if (/^\d{8}$/.test(value)) return whole;
      const day = /Z$/i.test(value) ? isoDateInTZ(new Date(`${localFromIcs(value)}Z`), timezone) : isoFromIcsDate(value);
      return `UNTIL=${icsDate(day)}`;
    }
    if (!/^\d{8}$/.test(value)) return whole;
    const nextMidnight = parseDateInTZ(`${addIsoDays(isoFromIcsDate(value), 1)}T00:00:00`, timezone);
    return `UNTIL=${icsUtc(nextMidnight.getTime() - 1000)}`;
  });
}

/** What a change to a stored event does: the form's answer and which days it reaches. */
export interface ICloudChange {
  scope: ChangeScope;
  event: NormalizedEvent;
  /** The day the form opened on, for moving a series by the same number of days. */
  dayWas: string;
  /** That day's own times as the form loaded them; see `seriesTimes`. */
  timeWas?: TimeWas;
  /** Write a new repeat rule (it changed). */
  repeatChanged: boolean;
  /**
   * Write new times (the family changed the day or the times). False leaves
   * every DTSTART, DTEND and DURATION as stored, so a new name or place can
   * never move or shorten an event, whatever shape its times have.
   */
  timesChanged: boolean;
  /**
   * Write the name and the place (they changed). For "every time", the day
   * the form opened may have a name or place of its own, which must not
   * become the whole series'.
   */
  titleChanged: boolean;
  placeChanged: boolean;
  timezone: string;
  now: Date;
}

/**
 * The stored object's text with one change made, keeping every line Home
 * Screens does not show.
 * - A one-off: its own SUMMARY, LOCATION, DTSTART and DTEND (DURATION goes),
 *   and RRULE when the repeat changed.
 * - "Just this day" of a series: that day's changed-day VEVENT (same UID,
 *   RECURRENCE-ID), written or replaced, with the new values.
 * - "Every time": the main VEVENT, keeping the series' own first day moved by
 *   the days this day moved. Skipped and changed days move with it, and a
 *   changed day that still had the old name, place or times takes the new.
 *
 * Times are written only when the family changed them (`timesChanged`).
 */
export function changeICloudObject(text: string, located: LocatedOccurrence, change: ICloudChange): string {
  const calendar = parseIcsDocument(text);
  const { master, changed } = eventsOf(calendar, located.uid);
  const { event, now, timezone } = change;
  const zoneFor = zoneReader(located.masterZone, timezone);

  if (!located.series || !master) {
    // A one-off, or a lone changed day of a series this calendar does not hold.
    const target = master ?? changed[0];
    if (!target) throw gone();
    const times = toGoogleTimes(event);
    const before = timingOf(target);
    setTitle(target, event.title);
    setPlace(target, event.location);
    if (change.timesChanged) setTimes(target, times);
    if (master && change.repeatChanged) setProp(master, 'RRULE', repeatToRRule(event));
    markRevised(target, now, before);
    if (change.timesChanged && !event.allDay) ensureVTimezone(calendar, event.timeZone, yearOf(times));
    return serializeIcsDocument(calendar);
  }

  if (change.scope === 'instance') {
    const ref = located.recurrenceId;
    if (!ref) throw notEditable();
    let target = findChanged(changed, ref, zoneFor, timezone);
    const isNew = !target;
    if (!target) {
      target = newChangedDay(master, ref, located.masterZone);
      insertAfterEvent(calendar, located.uid, target);
    }
    const times = toGoogleTimes(event);
    const before = timingOf(target);
    setTitle(target, event.title);
    setPlace(target, event.location);
    if (change.timesChanged) setTimes(target, times);
    else if (isNew) setTimesAsShown(target, master, located.shown, located.masterZone);
    for (const name of ['RRULE', 'RDATE', 'EXDATE', 'EXRULE']) setProp(target, name, null);
    markRevised(target, now, before);
    if (change.timesChanged && !event.allDay) ensureVTimezone(calendar, event.timeZone, yearOf(times));
    return serializeIcsDocument(calendar);
  }

  editSeries(calendar, master, changed, located, change, zoneFor);
  return serializeIcsDocument(calendar);
}

function editSeries(
  calendar: IcsComponent,
  master: IcsComponent,
  changed: IcsComponent[],
  located: LocatedOccurrence,
  change: ICloudChange,
  zoneFor: ZoneFor,
): void {
  const { event, dayWas, timeWas, timezone, now } = change;
  const oldStart = getProp(master, 'DTSTART') ?? '';
  const wasAllDay = isDateValue(parseContentLine(oldStart));
  const oldTitle = textOf(master, 'SUMMARY') ?? '';
  const oldPlace = textOf(master, 'LOCATION') ?? '';
  const oldSpan = spanOf(master, zoneFor);
  const before = timingOf(master);

  // A start with the series' own length after it, for `seriesTimes` to move and grow.
  const withEnd = (start: OccurrenceRef) => {
    if ('date' in start) {
      return { start: { date: start.date }, ...(wasAllDay && oldSpan !== null ? { end: { date: addIsoDays(start.date, Math.round(oldSpan / DAY_MS)) } } : {}) };
    }
    return {
      start: { dateTime: new Date(start.instant).toISOString() },
      ...(!wasAllDay && oldSpan !== null ? { end: { dateTime: new Date(start.instant + oldSpan).toISOString() } } : {}),
    };
  };
  const seriesStart: OccurrenceRef = located.seriesStart.date
    ? { date: located.seriesStart.date }
    : { instant: Date.parse(located.seriesStart.dateTime ?? '') };

  if (change.titleChanged) setTitle(master, event.title);
  if (change.placeChanged) setPlace(master, event.location);
  if (change.timesChanged) {
    const times = seriesTimes(event, withEnd(seriesStart), dayWas, timezone, timeWas);
    setTimes(master, times);
    if (!event.allDay) ensureVTimezone(calendar, event.timeZone, yearOf(times));
  }

  if (seriesRuleFollows(event, change)) {
    // With its times left alone the series keeps its own shape, which one of its days may not share.
    const rrule = repeatToRRule(event, change.timesChanged ? event : wasAllDay ? { allDay: true } : { allDay: false, timeZone: timezone });
    if (!rrule) {
      // It no longer repeats, so its skipped and changed days go with the rule.
      for (const name of ['RRULE', 'RDATE', 'EXDATE', 'EXRULE']) setProp(master, name, null);
      calendar.children = calendar.children.filter((c) => !changed.includes(c));
      markRevised(master, now, before);
      return;
    }
    setProp(master, 'RRULE', rrule);
  } else if (change.timesChanged && wasAllDay !== event.allDay) {
    master.props = master.props.map((p) => (propName(p) === 'RRULE' ? untilFor(p, event.allDay, timezone) : p));
  }

  // Where one day of the series lands now: that day moved like the series,
  // at the new times.
  const onDay = (ref: OccurrenceRef) => seriesTimes(event, withEnd(ref), dayWas, timezone, timeWas);
  const moved = getProp(master, 'DTSTART') !== oldStart;

  if (moved) {
    master.props = master.props.map((p) => {
      if (propName(p) !== 'EXDATE') return p;
      const days = readDateValues(p, zoneFor).map((ref) => onDay(ref).start ?? {});
      if (days.length === 0) return p;
      return event.allDay
        ? `EXDATE;VALUE=DATE:${days.map((d) => icsDate(d.date ?? '')).join(',')}`
        : `EXDATE;TZID=${event.timeZone}:${days.map((d) => icsLocal(d.dateTime ?? '')).join(',')}`;
    });
  }

  for (const day of changed) {
    const dayBefore = timingOf(day);
    const propsBefore = day.props.join('\n');
    const ridLine = getProp(day, 'RECURRENCE-ID');
    const rid = ridLine ? readDateValues(ridLine, zoneFor)[0] : undefined;
    if (moved && rid) {
      const dayStart = readDateValues(getProp(day, 'DTSTART') ?? '', zoneFor)[0];
      const unmoved = dayStart !== undefined && sameOccurrence(dayStart, rid, timezone)
        && ('date' in dayStart) === ('date' in rid) && oldSpan !== null && spanOf(day, zoneFor) === oldSpan;
      const landing = onDay(rid);
      setProp(day, 'RECURRENCE-ID', timeLine('RECURRENCE-ID', landing.start ?? undefined));
      if (unmoved) setTimes(day, landing);
    }
    if (change.titleChanged && (textOf(day, 'SUMMARY') ?? '') === oldTitle) setTitle(day, event.title);
    if (change.placeChanged && (textOf(day, 'LOCATION') ?? '') === oldPlace) setPlace(day, event.location);
    if (day.props.join('\n') !== propsBefore) markRevised(day, now, dayBefore);
  }
  markRevised(master, now, before);
}

/**
 * The stored object's text with one day of a series skipped: an EXDATE for
 * it on the series, and its changed-day VEVENT (if it had one) dropped.
 */
export function removeICloudOccurrence(text: string, located: LocatedOccurrence, change: { timezone: string; now: Date }): string {
  const calendar = parseIcsDocument(text);
  const { master, changed } = eventsOf(calendar, located.uid);
  const ref = located.recurrenceId;
  if (!master || !ref) throw notEditable();
  const zoneFor = zoneReader(located.masterZone, change.timezone);
  const before = timingOf(master);
  const target = findChanged(changed, ref, zoneFor, change.timezone);
  if (target) calendar.children = calendar.children.filter((c) => c !== target);
  const skipped = master.props
    .filter((p) => propName(p) === 'EXDATE')
    .some((p) => readDateValues(p, zoneFor).some((r) => sameOccurrence(r, ref, change.timezone)));
  if (!skipped) {
    let after = -1;
    master.props.forEach((p, i) => {
      if (propName(p) === 'RRULE' || propName(p) === 'EXDATE') after = i;
    });
    master.props.splice(after < 0 ? master.props.length : after + 1, 0, lineLike('EXDATE', getProp(master, 'DTSTART') ?? '', ref, located.masterZone));
  }
  markRevised(master, change.now, before);
  return serializeIcsDocument(calendar);
}

/** The series' recurrence lines in the shape `repeatFromRecurrence` reads (Google's `recurrence`). */
export function recurrenceLines(calendar: IcsComponent, uid: string): string[] {
  const master = eventsOf(calendar, uid).master;
  if (!master) return [];
  return master.props
    .filter((p) => ['RRULE', 'RDATE', 'EXRULE', 'EXDATE'].includes(propName(p)))
    .map((p) => `${propName(p)}:${parseContentLine(p).value}`);
}
