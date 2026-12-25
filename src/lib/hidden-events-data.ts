import { FAMILY_BIRTHDAYS_SOURCE_ID } from '@/lib/family-birthdays';
import { createHash } from 'node:crypto';
import { configuredCalendarSourceIds } from './calendar-source-refs';
import { googleCalendarIdList } from './calendar-sources';
import { readConfigCached } from './config-cache';
import { createJsonStore } from './json-store';
import { withDataTransaction } from './data-transaction';
import { householdToday } from './household-day';
import { followReaddedLinks, sweepHiddenEvents, type ShownCalendars } from './hidden-events';
import type { HiddenEventsData } from '@/types/hidden-events';

/**
 * Hidden calendar events: `data/hidden-events.json`.
 *
 * Household data: the phone and the wall write it, the calendar route reads
 * it before any answer goes out. Writes go through the data transaction so a
 * backup restore can never interleave with one.
 */

export const HIDDEN_EVENTS_FILE = 'data/hidden-events.json';

const EMPTY: HiddenEventsData = { hidden: [] };

const store = createJsonStore<HiddenEventsData>({
  path: HIDDEN_EVENTS_FILE,
  defaultValue: EMPTY,
  backup: true,
  errorHandling: 'throw-corrupt',
});

export { validateHiddenEventsData } from './hidden-events';

/** Everything hidden, as stored, for a backup. Reads never write. */
export function readHiddenEventsData(): Promise<HiddenEventsData> {
  return withDataTransaction(() => store.read());
}

/** What names a calendar link without giving its address away: many are secret. `webcal:` and `https:` are the same link. */
function linkFingerprint(url: string): string {
  return createHash('sha256').update(url.trim().replace(/^webcal:/i, 'https:')).digest('hex').slice(0, 32);
}

/**
 * The calendars the home shows now, or undefined when the settings cannot be
 * read: that is no reason to call every calendar removed.
 */
export async function shownCalendars(): Promise<ShownCalendars | undefined> {
  const config = await readConfigCached().catch(() => undefined);
  if (!config) return undefined;
  const calendar = config.settings?.calendar;
  const links = (calendar?.icalSources ?? []).filter((s) => s.enabled);
  return {
    ids: new Set([
      ...(calendar ? googleCalendarIdList(calendar) : []),
      ...links.map((s) => s.id),
      ...(calendar?.icloudSources ?? []).filter((s) => s.enabled).map((s) => s.id),
      ...(calendar?.holidayCountry ? ['holidays'] : []),
      // The family's birthdays need no setting, so they always count as shown.
      FAMILY_BIRTHDAYS_SOURCE_ID,
    ]),
    configured: configuredCalendarSourceIds(calendar),
    links: new Map(links.map((s) => [linkFingerprint(s.url), s.id])),
  };
}

/**
 * Everything hidden that still counts today: a hidden day that is over is
 * left out, and tidied away by the next write. Entries of a calendar link
 * that was removed and added again carry the id it has now.
 */
export async function readHiddenEvents(): Promise<HiddenEventsData> {
  const [data, today, calendars] = await Promise.all([readHiddenEventsData(), householdToday(), shownCalendars()]);
  const swept = sweepHiddenEvents(data, today);
  const hidden = calendars ? followReaddedLinks(swept.hidden, calendars) : swept.hidden;
  return hidden === swept.hidden ? swept : { hidden };
}

/**
 * Atomic read-modify-write. The sweep runs on the mutator's input against
 * the household's today; a mutator returning its input unchanged skips the disk.
 */
export function updateHiddenEventsData(
  mutator: (current: HiddenEventsData, today: string) => HiddenEventsData,
): Promise<HiddenEventsData> {
  return withDataTransaction(async () => {
    const today = await householdToday();
    return store.updateAtomic((current) => {
      const swept = sweepHiddenEvents(current, today);
      const result = mutator(swept, today);
      if (result === swept && swept === current) return current;
      return result;
    });
  });
}
