import { createJsonStore } from './json-store';
import { withDataTransaction } from './data-transaction';
import { householdToday } from './household-day';
import { sweepHiddenEvents } from './hidden-events';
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

/** Everything hidden that still counts today: a hidden day that is over is left out, and tidied away by the next write. */
export async function readHiddenEvents(): Promise<HiddenEventsData> {
  const [data, today] = await Promise.all([readHiddenEventsData(), householdToday()]);
  return sweepHiddenEvents(data, today);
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
