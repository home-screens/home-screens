/**
 * The one small answer the phone app's widget and its own screens read. Every
 * part comes from what the walls read, so the phone and the kitchen never say
 * two things. Parts are read side by side and fail alone: one that cannot be
 * read is named in `missing` and the rest is still answered.
 */
import { familyPageOffered } from './module-manifest';
import { moduleManifest } from './module-manifest-file';
import { createHash } from 'node:crypto';
import { calendarCacheKey, calendarReads, fetchCalendars, prepareCalendarRead, type CalendarPayload } from './calendar-read';
import { compareEventStarts, householdDayStart, isAllDayEvent, parseEventInstant } from './calendar-utils';
import { buildCompletionSet, tallyChores } from './chore-assignments';
import { readCompletions } from './chore-completion-data';
import { readChoreData } from './chore-data';
import { readConfigCached } from './config-cache';
import { DEFAULT_CALENDAR_DAYS_AHEAD } from './constants';
import { withFamilyData } from './family-api';
import { readFamilyData } from './family-data';
import { householdTimezone } from './household-day';
import { hubName } from './hub-name';
import { addIsoDays } from './iso-date';
import { logger } from './logger';
import { resolveMealWithEntry, resolvePlannedMealTime } from './meal-constants';
import { readMealData } from './meal-data';
import { mealShownMinutes } from './meal-dish-rules';
import { mergeMealSources } from './meal-sources';
import { isMealieRecipeId } from './mealie-map';
import { readMealiePhoto } from './mealie-photo';
import { buildDefaultMealieBlock } from './mealie-plan';
import { kidMayActFor, type PhoneView } from './phone-session-policy';
import { plainEmoji } from './plain-emoji';
import { readPhoneShopping, type PhoneShopping } from './phone-shopping';
import { readPhoneTimer } from './phone-timer';
import { readRewardData } from './reward-data';
import { ticketsWithHeld, waitingRequests } from './reward-requests';
import { isoDateInTZ, parseDateInTZ } from './timezone';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import type { CalendarEvent } from '@/types/config';

const log = logger('phone');

/** How long a calendar or Mealie may take before the rest is answered without it. A widget gets only a few seconds. */
const PATIENCE_MS = 3000;
const MAX_EVENTS = 6;
/** The days after today that go along, and how much of each. */
const DAYS_AHEAD = 6;
const MAX_EVENTS_AHEAD = 4;

/** `work`, or `late()` when it is not done in time. The work goes on and warms the cache for the next ask. */
export async function inTime<T>(work: Promise<T>, late: () => T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      try { resolve(late()); } catch (error) { reject(error); }
    }, PATIENCE_MS);
  });
  // A failure after the limit has already been answered for.
  work.catch(() => {});
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export const tooSlow = (): never => { throw new Error('It took too long to answer.'); };

// ── Events ──

/** All-day events first, then by start, as the phone shows them. */
function eventsBetween(events: readonly CalendarEvent[], from: number, to: number, timezone: string, most: number) {
  return events
    .map((event) => ({ event, allDay: isAllDayEvent(event), start: parseEventInstant(event.start, timezone).getTime(), end: parseEventInstant(event.end, timezone).getTime() }))
    .filter(({ start, end }) => start < to && end > from)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || compareEventStarts(a.event.start, b.event.start, timezone))
    .slice(0, most)
    .map(({ event, allDay, start, end }) => ({ id: event.id, title: event.title, start, end, allDay, color: event.calendarColor ?? null }));
}

/** How many days after today a phone hears about: no more than the household reads its calendars for. */
export const phoneDaysAhead = (calendar: { daysAhead?: number } | undefined) => Math.min(DAYS_AHEAD, calendar?.daysAhead ?? DEFAULT_CALENDAR_DAYS_AHEAD);

/** The events a phone hears about: those not over yet today, and those of each day after. */
export function eventsForPhones(events: readonly CalendarEvent[], now: Date, timezone: string, daysAhead: number) {
  const midnights = Array.from({ length: daysAhead + 1 }, (_, day) => householdDayStart(now, day + 1, timezone).getTime());
  return {
    today: eventsBetween(events, now.getTime(), midnights[0], timezone, MAX_EVENTS),
    // A party that goes on past midnight belongs to the evening before.
    ahead: midnights.slice(0, -1).map((from, day) => (
      eventsBetween(events, from, midnights[day + 1], timezone, Infinity).filter(({ allDay, start }) => allDay || start >= from).slice(0, MAX_EVENTS_AHEAD)
    )),
  };
}

/**
 * What the calendars say, from what the walls last read where that is fresh,
 * with how each calendar answered. Null for a household with no calendars.
 */
export async function readCalendarsForPhones(): Promise<Pick<CalendarPayload, 'events' | 'sourceStatus'> | null> {
  const asked = await prepareCalendarRead();
  const { calendarIds, icalSources, icloudSources, holidayCountry } = asked;
  if (!calendarIds.length && !icalSources.length && !icloudSources.length && !holidayCountry) return null;
  const key = calendarCacheKey(asked);
  const read = async (): Promise<CalendarPayload> => {
    const held = calendarReads.held(key);
    if (held) return held;
    const answer = await calendarReads.load(key, () => fetchCalendars(asked));
    if ('data' in answer) return answer.data;
    throw new Error('No calendar answered.');
  };
  return inTime(read(), () => calendarReads.cache.getStale(key) ?? tooSlow());
}

/** What the calendars last answered, when the hub still has it. Asks nothing of them. */
export async function calendarsLastRead(): Promise<Pick<CalendarPayload, 'events' | 'sourceStatus'> | null> {
  const key = calendarCacheKey(await prepareCalendarRead());
  return calendarReads.held(key) ?? calendarReads.cache.getStale(key);
}

async function readEvents(): Promise<readonly CalendarEvent[]> {
  const calendars = await readCalendarsForPhones();
  // No calendars at all is a household with nothing on, not one we cannot read.
  if (!calendars) return [];
  const { events, sourceStatus } = calendars;
  // Nothing to show and a calendar not answering is "not known", not "nothing on".
  if (events.length === 0 && sourceStatus.some((source) => !source.ok)) throw new Error('A calendar did not answer.');
  return events;
}

// ── Dinner ──

/** Finds the dinner of any day around now. Null when this household plans none. */
export async function readDinners(timezone: string) {
  // A hub whose modules file turns meals off plans none, as far as a phone can tell.
  if (!familyPageOffered(moduleManifest(), 'meals')) return null;
  const data = await readMealData();
  const { settings } = data;
  if (!settings.enabledSlots.includes('dinner')) return null;
  const mealie = settings.planSource === 'mealie'
    ? await inTime(buildDefaultMealieBlock(settings, data.mealieExtras), tooSlow)
    : null;
  if (mealie?.status === 'failed') throw new Error('Mealie did not answer.');
  const { plan, savedMeals } = mergeMealSources({ plan: data.plan, savedMeals: data.savedMeals, mealie }, settings);
  return (date: string) => {
    const { name, meal, planned } = resolveMealWithEntry(date, 'dinner', plan, savedMeals);
    if (!name) return null;
    const minutes = mealShownMinutes(meal);
    const served = resolvePlannedMealTime(planned, 'dinner', settings.defaultSlotTimes);
    const servedAt = served ? parseDateInTZ(`${date}T${served}:00`, timezone).getTime() : NaN;
    return {
      photoUrl: meal?.photoUrl,
      dinner: {
        name,
        emoji: plainEmoji(meal?.emoji),
        /** Names the photo, so that a phone asks for each one once. */
        photo: meal?.photoUrl ? photoMark(meal.photoUrl) : null,
        // Only from times the family has set: a guess would send somebody to the stove early.
        startCookingAt: minutes && Number.isFinite(servedAt) ? servedAt - minutes * 60_000 : null,
      },
    };
  };
}

const photoMark = (photoUrl: string) => createHash('sha256').update(photoUrl).digest('hex').slice(0, 16);

const datesFrom = (date: string) => Array.from({ length: DAYS_AHEAD + 1 }, (_, day) => addIsoDays(date, day));

/** Tonight's, and those of the days after. */
async function dinnersFrom(date: string, timezone: string) {
  const dinnerOf = await readDinners(timezone);
  const [tonight, ...ahead] = datesFrom(date).map((day) => dinnerOf?.(day)?.dinner ?? null);
  return { tonight, ahead };
}

/**
 * The photo that `today` named, or null when none of the dinners in it has that
 * one. A phone names no recipe, so it sees no other than what is planned.
 */
export async function dinnerPhoto(mark: string, now = new Date()): Promise<Uint8Array | null> {
  const timezone = await householdTimezone();
  const dinnerOf = await readDinners(timezone);
  const found = datesFrom(isoDateInTZ(now, timezone)).map((day) => dinnerOf?.(day)).find((day) => day?.dinner.photo === mark);
  if (!found?.photoUrl) return null;
  // Where the hub itself serves it: /api/mealie/image/<recipe id>?v=<version>.
  const url = new URL(found.photoUrl, 'http://hub');
  const recipeId = decodeURIComponent(url.pathname.split('/').at(-1) ?? '');
  if (!isMealieRecipeId(recipeId)) return null;
  return inTime(readMealiePhoto(recipeId, 'min-original', url.searchParams.get('v') ?? ''), tooSlow);
}

// ── The family: chores and what is being asked for ──

export async function readFamilyPart(date: string) {
  // A hub whose modules file turns chores off answers as a household with
  // none: nobody owes one and nobody is asking for a reward.
  if (!familyPageOffered(moduleManifest(), 'chores')) return { people: [], requests: [] };
  // One look under the family lock, so nobody is counted who was just removed.
  const [family, chores, completions, rewards] = await withFamilyData(() => (
    Promise.all([readFamilyData(), readChoreData(), readCompletions(), readRewardData()])
  ));
  const people = tallyChores(family.members, chores.chores, date, buildCompletionSet(completions.completions), family.groups ?? [])
    .map(({ member, done, owed }) => ({
      id: member.id,
      name: member.name,
      emoji: plainEmoji(member.emoji),
      color: member.color,
      choresDone: done,
      choresOwed: owed,
    }));
  const names = new Map(family.members.map((member) => [member.id, member.name]));
  const requests = waitingRequests(rewards.requests).map((request) => ({
    id: request.id,
    memberId: request.memberId,
    memberName: names.get(request.memberId) ?? request.memberName,
    rewardName: request.rewardName,
    emoji: plainEmoji(request.emoji),
    cost: request.cost,
    balance: ticketsWithHeld(rewards, request.memberId),
    askedAt: Date.parse(request.askedAt),
  }));
  return { people, requests };
}

/**
 * `today` for a phone in kid view: that child's chores, or the children's, and
 * nothing else of the day. Not read and then left out: the calendars and the
 * shopping list are not asked for at all.
 */
export async function kidToday(view: PhoneView, now = new Date()) {
  const [config, timezone] = await Promise.all([readConfigCached(), householdTimezone()]);
  const date = isoDateInTZ(now, timezone);
  let people: Awaited<ReturnType<typeof readFamilyPart>>['people'] = [];
  let missing: string[] | undefined;
  try {
    people = (await readFamilyPart(date)).people.filter((person) => kidMayActFor(view, person.id));
  } catch (error) {
    log.warn('Answered a phone in kid view without people:', error);
    missing = ['people'];
  }
  return { ...answerBase(now, date, timezone, config), people, events: [], dinner: null, shopping: null, requests: [], timer: null, ahead: [], ...(missing ? { missing } : {}) };
}

const answerBase = (now: Date, date: string, timeZone: string, config: Awaited<ReturnType<typeof readConfigCached>>) => ({
  at: now.getTime(),
  date,
  timeZone,
  hubName: hubName(config),
  language: config.settings.locale ?? DEFAULT_LOCALE,
});

export async function phoneToday(now = new Date()) {
  return wholeDay(now, readEvents);
}

/** All of today but the calendars, which would have to be asked again, and the timer. */
export async function dayWithoutEvents(now: Date) {
  const { people, dinner, ahead, shopping, date, timeZone, missing = [] } = await wholeDay(now, async () => []);
  return { people, dinners: [dinner, ...ahead.map((day) => day.dinner)], shopping, date, timeZone, missing };
}

async function wholeDay(now: Date, eventsOf: typeof readEvents) {
  const [config, timezone] = await Promise.all([readConfigCached(), householdTimezone()]);
  const date = isoDateInTZ(now, timezone);
  const missing: string[] = [];
  const part = async <T, F>(names: string[], read: Promise<T>, without: F): Promise<T | F> => {
    try {
      return await read;
    } catch (error) {
      log.warn(`Answered a phone without ${names.join(' and ')}:`, error);
      missing.push(...names);
      return without;
    }
  };
  const [{ people, requests }, calendar, dinners, shopping, timer] = await Promise.all([
    part(['people', 'requests'], readFamilyPart(date), { people: [], requests: [] }),
    part(['events'], eventsOf(), []),
    part(['dinner'], dinnersFrom(date, timezone), null),
    part(['shopping'], inTime<PhoneShopping | null>(readPhoneShopping(), tooSlow), null),
    part(['timer'], readPhoneTimer(now.getTime()), null),
  ]);
  const events = eventsForPhones(calendar, now, timezone, phoneDaysAhead(config.settings.calendar));
  return {
    ...answerBase(now, date, timezone, config),
    people, events: events.today, dinner: dinners?.tonight ?? null, shopping, requests, timer,
    // A day with nothing on it is there too: the phone may have something to say about that.
    ahead: datesFrom(date).slice(1).map((day, index) => ({ date: day, events: events.ahead[index] ?? [], dinner: dinners?.ahead[index] ?? null })),
    ...(missing.length > 0 ? { missing } : {}),
  };
}
