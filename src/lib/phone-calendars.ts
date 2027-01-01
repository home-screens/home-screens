/**
 * The household's calendars as a phone may pick from them for its event
 * reminders: what each is called, its colour, and whether it comes ticked.
 * Never a calendar's address, which often holds a secret.
 */
import type { CalendarEvent, CalendarSettings, CalendarSourceStatus } from '@/types/config';
import { DEFAULT_EVENT_COLOR } from './calendar-color';
import { calendarLook } from './calendar-overrides';
import { googleAccountName, googleCalendarIdList } from './calendar-sources';

export interface PhoneCalendar {
  id: string;
  name: string;
  color: string;
  /**
   * Ticked until the person says otherwise: a calendar added with a link, the
   * school's or the team's. A phone's own calendar app usually reminds about
   * Google and iCloud ones already, and nobody wants to hear it twice.
   */
  suggested: boolean;
}

/**
 * `read` is what the calendars last answered, when the hub still has it: the
 * one place Google's own names for its calendars are, since the hub keeps
 * none.
 */
export function phoneCalendars(
  calendar: Partial<Pick<CalendarSettings, 'googleCalendarIds' | 'icalSources' | 'icloudSources' | 'calendarOverrides'>> | undefined,
  read: { events: readonly CalendarEvent[]; sourceStatus: readonly CalendarSourceStatus[] } | null,
): PhoneCalendar[] {
  if (!calendar) return [];
  const told = (id: string) => {
    const event = read?.events.find((one) => one.sourceId === id);
    return { name: read?.sourceStatus.find((source) => source.id === id)?.name?.trim() || event?.sourceName, color: event?.sourceColor ?? event?.calendarColor };
  };
  const linked = (calendar.icalSources ?? []).filter((source) => source.enabled)
    .map(({ id, name, color }) => ({ id, name, color, suggested: true }));
  const google = googleCalendarIdList(calendar).map((id) => {
    const own = told(id);
    // What the events say is the household's name already, where it gave one.
    const look = calendarLook(id, { name: own.name ?? googleAccountName(id) ?? 'Google Calendar', color: own.color ?? DEFAULT_EVENT_COLOR }, calendar.calendarOverrides);
    return { id, ...look, suggested: false };
  });
  // Contacts' birthdays last all day, and a reminder is for something with a time.
  const icloud = (calendar.icloudSources ?? []).filter((source) => source.enabled && source.kind === 'calendar')
    .map(({ id, name, color }) => ({ id, ...calendarLook(id, { name, color }, calendar.calendarOverrides), suggested: false }));
  return [...linked, ...google, ...icloud];
}
