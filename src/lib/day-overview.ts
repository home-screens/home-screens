/**
 * One whole day in one answer, for the Today page of the phone pages: what is
 * on the calendars, dinner, the chores still to do and the to-dos that are
 * due. It reads what `phone-today.ts` reads, so the page, the phone's widgets
 * and the walls never say two things, but it keeps the whole day: every
 * event, those already over, and where each one is.
 *
 * Parts are read side by side and fail alone, as there. A part this
 * household does not use is null, and the page leaves it out.
 */
import { familyPageOffered } from './module-manifest';
import { moduleManifest } from './module-manifest-file';
import { ownerBySource, type EventOwner } from './calendar-people';
import { householdDayStart } from './calendar-utils';
import { readConfigCached } from './config-cache';
import { MAX_DUE, calendarsOut, dueOn, eventsOfDay, type OverviewDay } from './day-overview-rules';
import { householdTimezone } from './household-day';
import { addIsoDays } from './iso-date';
import { logger } from './logger';
import { readMealData } from './meal-data';
import { readNotesData } from './notes-data';
import { isLive } from './notes-rules';
import { inTime, readCalendarsForPhones, readDinners, readFamilyPart, tooSlow } from './phone-today';
import { readPhoneTimer } from './phone-timer';
import { isoDateInTZ } from './timezone';
import { readTodoData } from './todo-data';

const log = logger('today');

async function readCalendarPart(day: Parameters<typeof eventsOfDay>[1], timezone: string, owners: ReadonlyMap<string, EventOwner>) {
  const calendars = await readCalendarsForPhones();
  if (!calendars) return null;
  const events = eventsOfDay(calendars.events, day, timezone, owners);
  const out = calendarsOut(calendars.sourceStatus);
  // Nothing to show and no calendar answering is "not known", not "nothing on".
  const unread = events.length === 0 && out.length > 0 && out.length === calendars.sourceStatus.length;
  return { events, out, unread };
}

/** Whether this household plans meals at all: it has saved one, planned one, or plans in Mealie. */
async function plansMeals(): Promise<boolean> {
  const { plan, savedMeals, settings } = await readMealData();
  return plan.length > 0 || savedMeals.length > 0 || settings.planSource === 'mealie';
}

/**
 * What is going on in the tabs a phone keeps behind More, for the dot on More
 * and the line on each tile. Small on purpose: the bar asks every minute, so
 * it reads no calendar.
 */
export async function dayGlance(now = new Date()) {
  const timezone = await householdTimezone();
  const date = isoDateInTZ(now, timezone);
  const quietly = <T,>(read: Promise<T>, without: T) => read.catch((error) => {
    log.warn('Answered the More menu without a part:', error);
    return without;
  });
  const [dinners, notes, timer, family] = await Promise.all([
    quietly(Promise.all([readDinners(timezone), plansMeals()]).then(([of, planned]) => (of && planned ? of : null)), null),
    quietly(readNotesData().then((data) => data.notes.filter((note) => isLive(note, now)).length), null),
    quietly(readPhoneTimer(now.getTime()), null),
    quietly(readFamilyPart(date), null),
  ]);
  return {
    /** Null where the household plans no meals; `name` null for a night with nothing planned. */
    dinner: dinners ? { name: dinners(date)?.dinner?.name ?? null } : null,
    notes,
    timer: timer?.label ?? null,
    rewardsWaiting: family?.requests.length ?? 0,
  };
}

export type DayGlance = Awaited<ReturnType<typeof dayGlance>>;

export async function dayOverview(day: OverviewDay, now = new Date()) {
  const [config, timezone] = await Promise.all([readConfigCached(), householdTimezone()]);
  const today = isoDateInTZ(now, timezone);
  const offset = day === 'tomorrow' ? 1 : 0;
  const date = addIsoDays(today, offset);
  const window = {
    from: householdDayStart(now, offset, timezone).getTime(),
    to: householdDayStart(now, offset + 1, timezone).getTime(),
    runningAt: day === 'tomorrow' ? Infinity : now.getTime(),
    year: Number(date.slice(0, 4)),
  };
  const missing: string[] = [];
  const part = async <T, F>(name: string, read: Promise<T>, without: F): Promise<T | F> => {
    try {
      return await read;
    } catch (error) {
      log.warn(`Answered the Today page without ${name}:`, error);
      missing.push(name);
      return without;
    }
  };
  const dinnerOf = async () => {
    const [of, planned] = await Promise.all([readDinners(timezone), plansMeals()]);
    const meal = of?.(date)?.dinner;
    if (meal) return { meal: { name: meal.name, emoji: meal.emoji, startCookingAt: meal.startCookingAt } };
    // "No dinner planned" is for a household that plans dinners.
    return of && planned ? { meal: null } : null;
  };
  // Meals and chores that the hub's modules file turns off are left out by
  // their readers (`phone-today.ts`); the lists are read here.
  const listsOffered = familyPageOffered(moduleManifest(), 'lists');
  const [calendar, dinner, family, lists] = await Promise.all([
    part('calendar', readCalendarPart(window, timezone, ownerBySource(config.settings.calendar?.people)), { events: [], out: [], unread: true }),
    part('dinner', dinnerOf(), null),
    // Nobody can do tomorrow's chores yet.
    part('chores', day === 'today' ? readFamilyPart(date) : Promise.resolve(null), null),
    listsOffered ? part('due', inTime(readTodoData(), tooSlow), null) : null,
  ]);
  const due = lists ? dueOn(lists.lists, date, today) : [];
  return {
    at: now.getTime(),
    day,
    date,
    timeZone: timezone,
    calendar,
    dinner,
    // Nobody owing a chore today is a household without chores today: the page leaves the part out.
    chores: family && family.people.length > 0 ? family.people.map(({ id, name, emoji, color, choresDone, choresOwed }) => ({ id, name, emoji, color, done: choresDone, owed: choresOwed })) : null,
    due: { items: due.slice(0, MAX_DUE), more: Math.max(0, due.length - MAX_DUE) },
    ...(missing.length > 0 ? { missing } : {}),
  };
}

export type DayOverview = Awaited<ReturnType<typeof dayOverview>>;
