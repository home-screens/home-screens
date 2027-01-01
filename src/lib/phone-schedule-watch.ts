/**
 * The clock behind the daily summary and the event reminders: once a minute
 * it looks whether any phone is owed one, and sends it.
 *
 * It does nothing, and reads no calendar, while no phone asked for either or
 * nothing can be sent. For reminders it keeps the calendars as the walls last
 * read them (`todayMayHaveChanged`), so an awake wall costs no extra read.
 * Only while no wall is asking does it read by itself: once an hour, and once
 * more just before something is due when what it holds is older than five
 * minutes. A summary reads the day when it is sent, once.
 *
 * Built like `timer-end-watch.ts`: on `globalThis`, because the boot hook and
 * each route are bundled apart, with a timeout that never holds up a
 * shutdown and never waits more than a minute, since a Pi's clock can be put
 * right by hours after it starts.
 */
import type { CalendarEvent } from '@/types/config';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { serverTranslate } from '@/i18n/server-translate';
import { currentSignInMark } from './auth';
import { settingsTimeFormat } from './clock-time';
import { readConfigCached } from './config-cache';
import { dayOverview } from './day-overview';
import { householdTimezone } from './household-day';
import { logger } from './logger';
import { canDeliver, deliverToOne } from './phone-delivery';
import { phoneKeysFile, phonesUnder, type PhoneEntry } from './phone-keys-file';
import { remindersDue, summaryDue, summaryEarlyMinutes } from './phone-schedule';
import { claimReminder, claimSummary, giveBackReminder, giveBackSummary } from './phone-schedule-sent';
import { reminderWords, summaryWords, type HouseholdTimes } from './phone-schedule-words';
import { readCalendarsForPhones } from './phone-today';
import { isWhole } from './phone-widgets';
import type { TranslateFn } from '@/i18n/types';
import { isoDateInTZ, parseDateInTZ } from './timezone';
import { onTodayChange } from './today-changes';

const log = logger('phone-schedule');

const LOOK_EVERY_MS = 60_000;
/** How old the calendars may be while nothing is due. */
const READ_EVERY_MS = 60 * 60_000;
/** And when a reminder is about to go out: an event moved or called off since then is not told. */
const FRESH_MS = 5 * 60_000;
/** A summary is worth delivering for this long. */
const SUMMARY_TTL_SECONDS = 4 * 60 * 60;
/** The longest the service takes a message for. A reminder sent ahead of a long quiet time can be for something further off. */
const LONGEST_TTL_SECONDS = 12 * 60 * 60;

interface WatchState {
  timeout: ReturnType<typeof setTimeout> | undefined;
  stopListening: (() => void) | undefined;
  /** One look at a time. */
  looking: Promise<void>;
  /** The household's calendars as last read, by a wall or from here. */
  calendars: { events: readonly CalendarEvent[]; at: number } | null;
  /** When this last read them itself, whether or not they answered, so a calendar that is down is not asked every minute. */
  askedAt: number;
}
const fresh = (): WatchState => ({ timeout: undefined, stopListening: undefined, looking: Promise.resolve(), calendars: null, askedAt: 0 });
const key = Symbol.for('home-screens.phone-schedule-watch.v1');
const globals = globalThis as typeof globalThis & { [key]?: WatchState };
const state: WatchState = globals[key] ??= fresh();

/** The phones that asked for either and can be sent it: grown-ups', with somewhere to send to. */
const phonesAsking = async (): Promise<PhoneEntry[]> => phonesUnder(await currentSignInMark())
  .filter((phone) => phone.push && phone.view.kind === 'grownUp' && (phone.summary || phone.reminders));

/** The phone as it is now: it may have been handed to a child, or signed out, since the look began. */
const stillAsking = async (id: string) => (await phonesAsking()).find((phone) => phone.id === id);

async function readCalendars(now: number): Promise<void> {
  state.askedAt = now;
  try {
    const read = await readCalendarsForPhones();
    // One that is out keeps what it said last (`withSavedEvents`), so this is the best there is either way.
    state.calendars = { events: read?.events ?? [], at: now };
  } catch (error) {
    log.warn('The calendars could not be read for reminders:', error);
  }
}

async function sendSummaries(phones: readonly PhoneEntry[], now: number, times: HouseholdTimes, t: TranslateFn): Promise<void> {
  const early = summaryEarlyMinutes(phoneKeysFile().hubId);
  for (const phone of phones) {
    const due = summaryDue(phone.summary, now, times.timezone, early);
    if (!due || !(await claimSummary(phone.id, due.date))) continue;
    let reached = false;
    try {
      // As the day the summary was asked for on sees it, when it goes out after midnight.
      const asOf = isoDateInTZ(new Date(now), times.timezone) === due.date ? new Date(now) : parseDateInTZ(`${due.date}T23:59:00`, times.timezone);
      const words = summaryWords(t, times, await dayOverview(due.about === due.date ? 'today' : 'tomorrow', asOf));
      // A day with nothing on it at all is not worth a notification, and is not asked about again.
      if (!words) { reached = true; continue; }
      if (!(await stillAsking(phone.id))?.summary) { reached = true; continue; }
      reached = await deliverToOne(phone, { kind: 'summary', ...words }, { urgent: false, ttlSeconds: SUMMARY_TTL_SECONDS }, new Date(now));
    } finally {
      if (!reached) await giveBackSummary(phone.id, due.date);
    }
  }
}

async function sendReminders(phones: readonly PhoneEntry[], now: number, times: HouseholdTimes, t: TranslateFn): Promise<void> {
  if (phones.length === 0) return;
  const old = (limit: number) => now - (state.calendars?.at ?? 0) > limit && now - state.askedAt > FRESH_MS;
  if (old(READ_EVERY_MS)) await readCalendars(now);
  const owed = () => phones.map((phone) => ({ phone, due: remindersDue(state.calendars?.events ?? [], phone, now, times.timezone) })).filter(({ due }) => due.length > 0);
  let sending = owed();
  if (sending.length > 0 && old(FRESH_MS)) {
    await readCalendars(now);
    sending = owed();
  }
  for (const { phone, due } of sending) {
    for (const reminder of due) {
      if (!(await claimReminder(phone.id, reminder, now))) continue;
      let reached = false;
      try {
        if (!(await stillAsking(phone.id))?.reminders) { reached = true; continue; }
        const words = reminderWords(t, times, reminder, now);
        // Not worth delivering once it has started.
        const ttlSeconds = Math.min(LONGEST_TTL_SECONDS, Math.max(60, Math.round((reminder.start - now) / 1000)));
        reached = await deliverToOne(phone, { kind: 'event', ...words, startsAt: reminder.start }, { urgent: true, ttlSeconds }, new Date(now));
      } finally {
        if (!reached) await giveBackReminder(phone.id, reminder);
      }
    }
  }
}

async function look(now = Date.now()): Promise<void> {
  const phones = await phonesAsking();
  if (phones.length === 0) {
    state.calendars = null;
    return;
  }
  if (!(await canDeliver())) return;
  const [config, timezone] = await Promise.all([readConfigCached(), householdTimezone()]);
  const locale = config.settings.locale ?? DEFAULT_LOCALE;
  const times: HouseholdTimes = { timeFormat: settingsTimeFormat(config.settings), locale: config.settings.formattingLocale || locale, timezone };
  const t = await serverTranslate(locale, 'core');
  await sendSummaries(phones.filter((phone) => phone.summary), now, times, t);
  await sendReminders(phones.filter((phone) => phone.reminders), now, times, t);
}

function lookLater(): void {
  clearTimeout(state.timeout);
  state.timeout = setTimeout(() => {
    state.looking = state.looking.then(() => look()).catch((error) => log.error('could not look for summaries and reminders that are due', error));
    lookLater();
  }, LOOK_EVERY_MS);
  // Waiting must not keep a hub that is shutting down alive.
  state.timeout.unref();
}

/** Called once by the boot hook, so a build or a test never is. */
export function startPhoneSchedule(): void {
  state.stopListening?.();
  state.stopListening = onTodayChange((calendars) => {
    if (!calendars || !state.calendars) return;
    // A wall may ask for a few calendars or another month, and that is not the household's day.
    void Promise.all([readConfigCached(), householdTimezone()]).then(([config, timezone]) => {
      const now = new Date();
      if (isWhole(calendars, now, timezone, config.settings.calendar)) state.calendars = { events: calendars.events, at: now.getTime() };
    }).catch(() => {});
  });
  lookLater();
}

/** @internal */
export function __stopPhoneScheduleForTests(): void {
  state.stopListening?.();
  clearTimeout(state.timeout);
  Object.assign(state, fresh());
}

/** @internal One look at a made-up time. */
export const __lookForTests = (now: number): Promise<void> => look(now);
