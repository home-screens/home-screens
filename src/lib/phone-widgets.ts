/**
 * Tells the phones when what their widgets show has changed, so a widget does
 * not have to wait for the next time it asks by itself.
 *
 * Whatever saves or reads something calls `todayMayHaveChanged`. A few seconds
 * later the day is put together as a phone would hear it, and compared with
 * the last time. Most saves (next week's dinner, a wall's layout) change
 * nothing there, and then nothing is sent.
 */
import type { CalendarEvent, ScreenConfiguration as Config } from '@/types/config';
import { currentSignInMark } from './auth';
import { calendarCacheKey, calendarReads, fetchCalendars, prepareCalendarRead } from './calendar-read';
import { googleCalendarIdList } from './calendar-sources';
import { householdDayStart } from './calendar-utils';
import { readConfigCached } from './config-cache';
import { logger } from './logger';
import { deliverToday } from './phone-delivery';
import { phonesUnder } from './phone-keys-file';
import { dayWithoutEvents, eventsForPhones, phoneDaysAhead } from './phone-today';
import { onTodayChange, todayMayHaveChanged, type CalendarsRead } from './today-changes';

const log = logger('phone-widgets');

/** One tap often saves more than one file, and a child ticks off three chores in a row. */
const SETTLE_MS = 3_000;
const DAY_MS = 24 * 60 * 60_000;
/** At most one message a minute, and after this many in a day one every 20 minutes. */
const QUICK_A_DAY = 20;
const APART_MS = 60_000;
/**
 * The service passes on 200 messages a day to one phone and 1,000 for one hub,
 * real notifications included. This way at most 92 of them are for widgets.
 */
const APART_LATER_MS = 20 * 60_000;

/** What was on the widgets when the phones were last told. A part that has not been read yet is left out. */
interface Known { people?: string; dinners?: string; shopping?: string; events?: readonly CalendarEvent[] }

interface WidgetsState {
  known: Known;
  calendars: CalendarsRead | null;
  timeout: ReturnType<typeof setTimeout> | undefined;
  /** One look at a time. */
  looking: Promise<void>;
  /** When the phones were told, in the last day. */
  told: number[];
  stopListening: (() => void) | undefined;
}
const fresh = (): WidgetsState => ({ known: {}, calendars: null, timeout: undefined, looking: Promise.resolve(), told: [], stopListening: undefined });
const key = Symbol.for('home-screens.phone-widgets.v1');
const globals = globalThis as typeof globalThis & { [key]?: WidgetsState };
const state: WidgetsState = globals[key] ??= fresh();

/** When the phones may be told again. */
function openAt(now: number): number {
  state.told = state.told.filter((at) => now - at < DAY_MS);
  const last = state.told.at(-1);
  return last === undefined ? now : last + (state.told.length < QUICK_A_DAY ? APART_MS : APART_LATER_MS);
}

function lookSoon(): void {
  if (state.timeout) return;
  const now = Date.now();
  state.timeout = setTimeout(() => {
    state.timeout = undefined;
    state.looking = state.looking.then(look).catch((error) => log.error('could not tell the phones that their widgets changed', error));
  }, Math.max(SETTLE_MS, openAt(now) - now));
  // Waiting must not keep a hub that is shutting down alive.
  state.timeout.unref();
}

const phonesWithWidgets = async () => phonesUnder(await currentSignInMark()).filter((phone) => phone.push?.widgets);

/** Whether this is all of the household's calendars, for every day a phone hears about: a wall can ask for a few of them, or for another month. */
export function isWhole(read: CalendarsRead, now: Date, timezone: string, calendar: Config['settings']['calendar']): boolean {
  const ids = googleCalendarIdList(calendar);
  return ids.length === read.calendarIds.length && ids.every((id) => read.calendarIds.includes(id))
    && Date.parse(read.timeMin) <= now.getTime() && Date.parse(read.timeMax) >= householdDayStart(now, phoneDaysAhead(calendar) + 1, timezone).getTime();
}

async function look(): Promise<void> {
  const phones = await phonesWithWidgets();
  if (phones.length === 0) {
    // Whoever comes next starts from what is there then.
    state.known = {};
    return;
  }
  const now = new Date();
  const { known, calendars } = state;
  const day = await dayWithoutEvents(now);
  const changed = new Set<keyof Known>();

  for (const part of ['people', 'dinners', 'shopping'] as const) {
    if (day.missing.includes(part === 'dinners' ? 'dinner' : part)) continue;
    const text = JSON.stringify(day[part]);
    if (known[part] !== undefined && known[part] !== text) changed.add(part);
    known[part] = text;
  }
  // An empty answer while a calendar is not answering is "not known", not "nothing on".
  const { calendar } = (await readConfigCached()).settings;
  if (calendars && (calendars.events.length > 0 || calendars.sourcesAnswered) && isWhole(calendars, now, day.timeZone, calendar)) {
    // Both as of now, or every event that is over would count as a change.
    const left = (events: readonly CalendarEvent[]) => JSON.stringify(eventsForPhones(events, now, day.timeZone, phoneDaysAhead(calendar)));
    if (known.events && left(known.events) !== left(calendars.events)) {
      changed.add('events');
      await renewForPhones(calendars);
    }
    known.events = calendars.events;
  }

  // Only the chores are on a child's phone.
  const toTell = phones.filter((phone) => (phone.view.kind === 'kid' ? changed.has('people') : changed.size > 0));
  if (toTell.length === 0) return;
  state.told.push(now.getTime());
  await deliverToday(toTell, now);
}

/** A wall may have seen it first, and the phones read a copy of their own, which can be minutes older. */
async function renewForPhones(seen: CalendarsRead): Promise<void> {
  try {
    const asked = await prepareCalendarRead();
    const own = calendarCacheKey(asked);
    if (own !== seen.key) await calendarReads.load(own, () => fetchCalendars(asked));
  } catch (error) {
    log.warn('The phones may see an event a few minutes late:', error);
  }
}

/** Called once by the boot hook, so a build or a test never is. */
export function startPhoneWidgets(): void {
  state.stopListening?.();
  state.stopListening = onTodayChange((calendars) => {
    if (calendars) state.calendars = calendars;
    lookSoon();
  });
  // What is there now is what later changes are measured against.
  todayMayHaveChanged();
}

/** @internal */
export function __stopPhoneWidgetsForTests(): void {
  state.stopListening?.();
  clearTimeout(state.timeout);
  Object.assign(state, fresh());
}

/** @internal Until the look that is going on is over. */
export const __lookedForTests = (): Promise<void> => state.looking;
