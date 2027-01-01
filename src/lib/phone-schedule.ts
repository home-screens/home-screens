/**
 * When a phone's daily summary and its event reminders are due. Pure: the
 * clock, the calendars and what was already sent are handed in, and
 * `phone-schedule-watch.ts` does the looking and the sending.
 *
 * Every time here is on the household's clock, whatever zone the hub or a
 * phone happens to be set to.
 */
import type { CalendarEvent } from '@/types/config';
import { isAllDayEvent, parseEventInstant } from './calendar-utils';
import { addIsoDays } from './iso-date';
import type { PhoneEntry, QuietTime, SummaryChoice } from './phone-keys-file';
import { isQuiet } from './phone-news';
import { isoDateInTZ, parseDateInTZ, wallClockParts } from './timezone';

/** How long before an event a phone may ask to be reminded, in minutes. */
export const REMINDER_MINUTES = [10, 15, 30, 45, 60, 120] as const;
/** The most calendars one phone may name. Far more than a family has. */
export const MAX_REMINDER_CALENDARS = 100;
/** A summary the hub could not send at its time is still sent this long after, and then not at all. */
export const SUMMARY_LATE_MS = 2 * 60 * 60_000;
/** The same for a reminder: it is about the minutes before something starts. */
export const REMINDER_LATE_MS = 5 * 60_000;
/** A reminder that would fall in a phone's quiet time comes this long before the quiet starts. */
export const BEFORE_QUIET_MINUTES = 5;
/** The most reminders one phone is sent in a day. */
export const MAX_REMINDERS_A_DAY = 30;
/** Every hub would send at exactly 7:00, so each is early by a few minutes of its own: 0 up to this many. */
export const MAX_SUMMARY_EARLY_MINUTES = 4;

const MINUTE_MS = 60_000;

/** The minutes this hub sends its summaries early. The same for a hub every day. */
export function summaryEarlyMinutes(hubId: string | null): number {
  // FNV-1a, as `jitterMinutesFor` does for updates.
  let hash = 0x811c9dc5;
  for (const letter of hubId ?? '') {
    hash ^= letter.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash % (MAX_SUMMARY_EARLY_MINUTES + 1);
}

/** The instant the household's clock shows `time` (`HH:MM`) on `date`. */
const wallInstant = (date: string, time: string, timezone: string) => parseDateInTZ(`${date}T${time}:00`, timezone).getTime();

export interface SummaryDue {
  /** The household's day the summary was asked for on: what it is sent once for. */
  date: string;
  /** The day it is about: `date`, or the one after for an evening summary. */
  about: string;
}

/**
 * The summary this phone is owed at `now`, or null. Yesterday's counts too
 * while it is not too late for it: one asked for at 23:30 is still owed at
 * half past midnight.
 */
export function summaryDue(choice: SummaryChoice | null, now: number, timezone: string, earlyMinutes: number): SummaryDue | null {
  if (!choice) return null;
  const today = isoDateInTZ(new Date(now), timezone);
  for (const date of [today, addIsoDays(today, -1)]) {
    const at = wallInstant(date, choice.at, timezone) - earlyMinutes * MINUTE_MS;
    if (at <= now && now - at < SUMMARY_LATE_MS) return { date, about: choice.about === 'tomorrow' ? addIsoDays(date, 1) : date };
  }
  return null;
}

/**
 * When a reminder for something starting at `start` is sent. One that would
 * fall in the phone's quiet time is `shifted` to just before the quiet
 * starts: practice at 6:30 with quiet from 21:00 is told at 20:55, and not
 * dropped as other news is.
 */
function reminderMoment(start: number, minutes: number, quiet: QuietTime | null, timezone: string): { at: number; shifted: boolean } {
  const at = start - minutes * MINUTE_MS;
  const wall = wallClockParts(new Date(at), timezone);
  if (!quiet || !isQuiet(quiet, wall.minuteOfDay)) return { at, shifted: false };
  // The quiet it falls in began on that day, or on the evening before.
  const date = isoDateInTZ(new Date(at), timezone);
  const began = wall.minuteOfDay >= Number(quiet.from.slice(0, 2)) * 60 + Number(quiet.from.slice(3, 5)) ? date : addIsoDays(date, -1);
  return { at: wallInstant(began, quiet.from, timezone) - BEFORE_QUIET_MINUTES * MINUTE_MS, shifted: true };
}

export interface ReminderDue {
  title: string;
  place: string | null;
  start: number;
  /** Sent ahead of the phone's quiet time and not the minutes before. */
  shifted: boolean;
}

/**
 * The reminders this phone is owed at `now`, by start. Only events that have
 * a time, are on a calendar the phone ticked and have not begun: a day-long
 * one, a birthday and a holiday are in the summary. The same event on two
 * calendars (same title and start) reminds once.
 */
export function remindersDue(events: readonly CalendarEvent[], phone: Pick<PhoneEntry, 'reminders' | 'quiet'>, now: number, timezone: string): ReminderDue[] {
  const { reminders, quiet } = phone;
  if (!reminders || reminders.calendarIds.length === 0) return [];
  const ticked = new Set(reminders.calendarIds);
  const seen = new Set<string>();
  const due: ReminderDue[] = [];
  for (const event of events) {
    if (!event.sourceId || !ticked.has(event.sourceId) || event.kind === 'birthday' || event.kind === 'holiday' || isAllDayEvent(event)) continue;
    const start = parseEventInstant(event.start, timezone).getTime();
    if (!(start > now)) continue;
    const { at, shifted } = reminderMoment(start, reminders.minutes, quiet, timezone);
    if (at > now || now - at >= REMINDER_LATE_MS) continue;
    const key = `${event.title}\n${start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    due.push({ title: event.title, place: event.location?.trim() || null, start, shifted });
  }
  return due.sort((a, b) => a.start - b.start);
}
