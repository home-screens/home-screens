/**
 * The rules of the Today page, apart from the reading: which events belong to
 * a day and in what order, which calendars did not answer, and which to-dos
 * are due. `day-overview.ts` reads the stores and hands them to these.
 */
import { eventOwner, type EventOwner } from './calendar-people';
import { birthdayAge, compareEventStarts, isAllDayEvent, parseEventInstant } from './calendar-utils';
import type { CalendarEvent, CalendarSourceStatus } from '@/types/config';
import type { TodoList } from '@/types/todos';

export type OverviewDay = 'today' | 'tomorrow';

/** The most to-dos the page lists as due. The rest are counted. */
export const MAX_DUE = 12;

export interface OverviewEvent {
  id: string;
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  color: string | null;
  place: string | null;
  /** Whose calendar it is on, when that is one person's and the title does not say so already. */
  person: string | null;
  kind: 'birthday' | 'holiday' | null;
  /** A birthday's age, when the year is known. */
  age: number | null;
}

export interface OverviewDue {
  id: string;
  listId: string;
  listName: string;
  text: string;
  dueDate: string;
  /** Due before today. */
  late: boolean;
}

/**
 * The events of the day from `from` to `to`, all-day ones first and then by
 * start. One that began before the day counts only while it still runs at
 * `runningAt`: a party that went on past midnight belongs to the evening
 * before. The same event on two calendars (same title, start and end) is
 * there once.
 */
export function eventsOfDay(
  events: readonly CalendarEvent[],
  day: { from: number; to: number; runningAt: number; year: number },
  timezone: string,
  owners: ReadonlyMap<string, EventOwner>,
): OverviewEvent[] {
  const seen = new Set<string>();
  return events
    .map((event) => ({ event, allDay: isAllDayEvent(event), start: parseEventInstant(event.start, timezone).getTime(), end: parseEventInstant(event.end, timezone).getTime() }))
    .filter(({ allDay, start, end }) => start < day.to && end > day.from && (allDay || start >= day.from || end > day.runningAt))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || compareEventStarts(a.event.start, b.event.start, timezone))
    .filter(({ event, start, end }) => {
      const key = `${event.title}\n${start}\n${end}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ event, allDay, start, end }) => {
      const kind = event.kind === 'birthday' || event.kind === 'holiday' ? event.kind : null;
      const owner = kind ? undefined : eventOwner(event, owners);
      const named = owner && event.title.toLocaleLowerCase().includes(owner.name.toLocaleLowerCase());
      return {
        id: event.id,
        title: event.title,
        start,
        end,
        allDay,
        color: event.calendarColor ?? null,
        place: event.location?.trim() || null,
        person: owner && !named ? owner.name : null,
        kind,
        age: kind === 'birthday' ? birthdayAge(event.birthYear, day.year) : null,
      };
    });
}

/** The calendars that did not answer, each with when it last did. */
export function calendarsOut(sourceStatus: readonly CalendarSourceStatus[]): { name: string | null; lastReadAt: number | null }[] {
  return sourceStatus.filter((source) => !source.ok).map((source) => ({ name: source.name?.trim() || null, lastReadAt: source.fetchedAt }));
}

/**
 * The to-dos due on a day. Today also has what was due before and is not
 * done yet, oldest first; tomorrow has only its own.
 */
export function dueOn(lists: readonly TodoList[], date: string, today: string): OverviewDue[] {
  return lists
    .flatMap((list) => list.items
      .filter((item) => !item.completed && item.dueDate !== undefined && (date === today ? item.dueDate <= date : item.dueDate === date))
      .map((item) => ({ id: item.id, listId: list.id, listName: list.name, text: item.text, dueDate: item.dueDate!, late: item.dueDate! < today })))
    // A stable sort: within one day the lists keep their own order.
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
