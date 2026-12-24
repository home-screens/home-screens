/**
 * The one small answer the phone app's widget and its own screens read. Every
 * part comes from what the walls read, so the phone and the kitchen never say
 * two things. Parts are read side by side and fail alone: one that cannot be
 * read is named in `missing` and the rest is still answered.
 */
import { createHash } from 'node:crypto';
import { calendarCacheKey, calendarReads, fetchCalendars, prepareCalendarRead, type CalendarPayload } from './calendar-read';
import { compareEventStarts, householdDayStart, isAllDayEvent, parseEventInstant } from './calendar-utils';
import { buildCompletionSet, tallyChores } from './chore-assignments';
import { readCompletions } from './chore-completion-data';
import { readChoreData } from './chore-data';
import { readConfigCached } from './config-cache';
import { withFamilyData } from './family-api';
import { readFamilyData } from './family-data';
import { householdTimezone } from './household-day';
import { hubName } from './hub-name';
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

/** `work`, or `late()` when it is not done in time. The work goes on and warms the cache for the next ask. */
async function inTime<T>(work: Promise<T>, late: () => T): Promise<T> {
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

const tooSlow = (): never => { throw new Error('It took too long to answer.'); };

// ── Events ──

/** The events not over yet on the day `now` falls on: all-day ones first, then by start. */
export function eventsLeftToday(events: readonly CalendarEvent[], now: Date, timezone: string) {
  const at = now.getTime();
  const tomorrow = householdDayStart(now, 1, timezone).getTime();
  return events
    .map((event) => ({ event, allDay: isAllDayEvent(event), start: parseEventInstant(event.start, timezone).getTime(), end: parseEventInstant(event.end, timezone).getTime() }))
    .filter(({ start, end }) => start < tomorrow && end > at)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || compareEventStarts(a.event.start, b.event.start, timezone))
    .slice(0, MAX_EVENTS)
    .map(({ event, allDay, start, end }) => ({ id: event.id, title: event.title, start, end, allDay, color: event.calendarColor ?? null }));
}

async function readEvents(now: Date, timezone: string) {
  const asked = await prepareCalendarRead();
  const { calendarIds, icalSources, icloudSources, holidayCountry } = asked;
  // No calendars at all is a household with nothing on, not one we cannot read.
  if (!calendarIds.length && !icalSources.length && !icloudSources.length && !holidayCountry) return [];
  const key = calendarCacheKey(asked);
  const read = async (): Promise<CalendarPayload> => {
    const held = calendarReads.held(key);
    if (held) return held;
    const answer = await calendarReads.load(key, () => fetchCalendars(asked));
    if ('data' in answer) return answer.data;
    throw new Error('No calendar answered.');
  };
  const { events, sourceStatus } = await inTime(read(), () => calendarReads.cache.getStale(key) ?? tooSlow());
  // Nothing to show and a calendar not answering is "not known", not "nothing on".
  if (events.length === 0 && sourceStatus.some((source) => !source.ok)) throw new Error('A calendar did not answer.');
  return eventsLeftToday(events, now, timezone);
}

// ── Dinner ──

async function findDinner(date: string, timezone: string) {
  const data = await readMealData();
  const { settings } = data;
  if (!settings.enabledSlots.includes('dinner')) return null;
  const mealie = settings.planSource === 'mealie'
    ? await inTime(buildDefaultMealieBlock(settings, data.mealieExtras), tooSlow)
    : null;
  if (mealie?.status === 'failed') throw new Error('Mealie did not answer.');
  const { plan, savedMeals } = mergeMealSources({ plan: data.plan, savedMeals: data.savedMeals, mealie }, settings);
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
}

const photoMark = (photoUrl: string) => createHash('sha256').update(photoUrl).digest('hex').slice(0, 16);

const readDinner = async (date: string, timezone: string) => (await findDinner(date, timezone))?.dinner ?? null;

/** The photo of tonight's dinner, or null when it has none. Only ever tonight's: a phone names no recipe. */
export async function dinnerPhoto(now = new Date()): Promise<{ mark: string; photo: Uint8Array } | null> {
  const timezone = await householdTimezone();
  const found = await findDinner(isoDateInTZ(now, timezone), timezone);
  // Where the hub itself serves it: /api/mealie/image/<recipe id>?v=<version>.
  const url = found?.photoUrl ? new URL(found.photoUrl, 'http://hub') : null;
  const recipeId = url ? decodeURIComponent(url.pathname.split('/').at(-1) ?? '') : '';
  if (!url || !found?.photoUrl || !isMealieRecipeId(recipeId)) return null;
  const photo = await inTime(readMealiePhoto(recipeId, 'min-original', url.searchParams.get('v') ?? ''), tooSlow);
  return photo && { mark: photoMark(found.photoUrl), photo };
}

// ── The family: chores and what is being asked for ──

async function readFamilyPart(date: string) {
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
  return { ...answerBase(now, date, timezone, config), people, events: [], dinner: null, shopping: null, requests: [], timer: null, ...(missing ? { missing } : {}) };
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
  const { people, dinner, shopping, date, timeZone, missing = [] } = await wholeDay(now, async () => []);
  return { people, dinner, shopping, date, timeZone, missing };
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
  const [{ people, requests }, events, dinner, shopping, timer] = await Promise.all([
    part(['people', 'requests'], readFamilyPart(date), { people: [], requests: [] }),
    part(['events'], eventsOf(now, timezone), []),
    part(['dinner'], readDinner(date, timezone), null),
    part(['shopping'], inTime<PhoneShopping | null>(readPhoneShopping(), tooSlow), null),
    part(['timer'], readPhoneTimer(now.getTime()), null),
  ]);
  return {
    ...answerBase(now, date, timezone, config),
    people, events, dinner, shopping, requests, timer,
    ...(missing.length > 0 ? { missing } : {}),
  };
}
