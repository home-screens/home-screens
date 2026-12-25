import type { CalendarSettings } from '@/types/config';
import type { CalendarFetchWindow } from '@/lib/calendar-window';
import type { FamilyMember } from '@/types/family';
import { anyFamilyBirthday } from '@/lib/family-birthdays';

/**
 * Which calendar sources are configured, and the `/api/calendar` URL the
 * shared display fetch uses to ask for them. Split from the fetch-window
 * math (`calendar-window.ts`) so each file answers one question.
 */

/**
 * True when settings carry at least one non-Google calendar source the server
 * resolves on its own: an enabled iCal URL, an enabled iCloud calendar or
 * birthday feed, or a public-holiday country. Single source of truth for the
 * "is there anything to fetch?" question, so a new source type only needs to be
 * added here.
 */
export function hasCalendarFeedSources(
  calendar: Partial<Pick<CalendarSettings, 'icalSources' | 'icloudSources' | 'holidayCountry'>>,
): boolean {
  return Boolean(
    calendar.icalSources?.some(s => s.enabled)
    || calendar.icloudSources?.some(s => s.enabled)
    || calendar.holidayCountry,
  );
}

/**
 * The Google calendar ids the shared fetch asks for. One reader, tolerant of
 * a hand-edited settings object without the list, so the fetch hook, the
 * calendar route and `hasAnyCalendarSource` can never disagree about whether
 * a Google calendar is configured.
 */
export function googleCalendarIdList(calendar: Partial<Pick<CalendarSettings, 'googleCalendarIds'>>): string[] {
  return calendar.googleCalendarIds ?? [];
}

/**
 * True when anything at all would be fetched: a Google calendar id or any
 * server-resolved feed. Exactly the condition under which `buildCalendarUrl`
 * returns a non-empty URL, so it also answers "will this display ever publish
 * calendar shared state?" for the editor's key picker.
 */
export function hasAnyCalendarSource(
  calendar: CalendarSettings | undefined,
  /**
   * The family, where the caller holds it. A birthday on anybody is a
   * calendar the hub makes by itself, with nothing in the settings to show
   * for it, so a household with birthdays and no other calendar still has
   * one to read.
   */
  family?: readonly Pick<FamilyMember, 'birthday'>[] | null,
): boolean {
  if (anyFamilyBirthday(family)) return true;
  if (!calendar) return false;
  return googleCalendarIdList(calendar).length > 0 || hasCalendarFeedSources(calendar);
}

/**
 * Build the `/api/calendar` URL for the shared display fetch. Kept pure and
 * separate from the hook so the URL-stability contract is unit-testable: the
 * URL must be byte-stable across renders within a day (a per-render or
 * per-minute change would make `useFetchData` refetch in a loop). `timeMin`
 * is emitted whenever a fetch window exists; `timeMax` only when the window
 * carries one (grids extending past the daysAhead default). Returns `''` when
 * no calendar source is configured, which `useFetchData` treats as "skip".
 * `hasFeedSources` covers every server-resolved source that is not a Google
 * calendar id (iCal URLs, iCloud calendars and birthdays, public holidays); the
 * route reads those from settings itself, so the URL only needs to know that
 * at least one exists.
 */
export function buildCalendarUrl(
  calendarIdList: string[],
  hasFeedSources: boolean,
  fetchWindow: CalendarFetchWindow | null,
  refreshEpoch: number,
): string {
  if (!calendarIdList.length && !hasFeedSources) return '';
  const params = [
    calendarIdList.length ? `calendarIds=${encodeURIComponent(calendarIdList.join(','))}` : '',
    fetchWindow ? `timeMin=${encodeURIComponent(fetchWindow.timeMin)}` : '',
    fetchWindow?.timeMax ? `timeMax=${encodeURIComponent(fetchWindow.timeMax)}` : '',
    refreshEpoch > 0 ? `_r=${refreshEpoch}` : '',
  ].filter(Boolean).join('&');
  return `/api/calendar${params ? `?${params}` : ''}`;
}

/**
 * What a Google calendar is called when Google cannot be asked (signed out,
 * or not answering) and the household gave it no name of its own: for a
 * person's own calendar, whose id is their address, the part before the @
 * ("sam.rivera" for sam.rivera@gmail.com), since Google names that calendar
 * by the address. Every other id is a code rather than a name ("primary", a
 * shared calendar's `c_…@group.calendar.google.com`, a holiday calendar's
 * `…#holiday@group.v.calendar.google.com`), so it has none, and the caller
 * says "Google Calendar" instead of showing the code. The hub keeps no copy
 * of Google's names that outlasts a sign-out or a restart, so the
 * household's own name for a calendar is the only one that always holds.
 */
export function googleAccountName(id: string): string | undefined {
  const at = id.lastIndexOf('@');
  if (at <= 0) return undefined;
  const domain = id.slice(at + 1).toLowerCase();
  if (!domain || domain === 'calendar.google.com' || domain.endsWith('.calendar.google.com')) return undefined;
  return id.slice(0, at);
}

/** Whether a data URL is a calendar read `buildCalendarUrl` made (not the status or calendar-list routes). */
export function isCalendarReadUrl(url: string): boolean {
  return url.split('?')[0] === '/api/calendar';
}

/**
 * `item` added to `current` where its provider's own list puts it, so a
 * calendar ticked again goes back to its place in every list (pickers,
 * People, Adding events) instead of the bottom. `rankOf` is an item's place
 * in that list, or -1 for one it does not hold; those, and the rest, keep
 * their order.
 */
export function insertInListOrder<T>(current: readonly T[], item: T, rankOf: (entry: T) => number): T[] {
  const rank = rankOf(item);
  if (rank === -1) return [...current, item];
  const before = current.findIndex((other) => {
    const r = rankOf(other);
    return r !== -1 && r > rank;
  });
  return before === -1 ? [...current, item] : [...current.slice(0, before), item, ...current.slice(before)];
}
