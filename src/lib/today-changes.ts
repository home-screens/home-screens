/**
 * Word that something was saved or read which may change what a phone's
 * widgets show. Whoever saves or reads calls this and knows nothing of phones;
 * `phone-widgets.ts` listens and finds out whether anything really changed.
 *
 * No imports, because the file writer itself calls it. On `globalThis`,
 * because the boot hook and each route are bundled apart.
 */
import type { CalendarEvent } from '@/types/config';

/** The household's calendars as they were just read. */
export interface CalendarsRead {
  calendarIds: readonly string[];
  timeMin: string;
  timeMax: string;
  events: readonly CalendarEvent[];
  sourcesAnswered: boolean;
  /** What the answer is kept under (`calendarCacheKey`). */
  key: string;
}

type Listener = (calendars?: CalendarsRead) => void;

const key = Symbol.for('home-screens.today-changes.v1');
const globals = globalThis as typeof globalThis & { [key]?: { listener: Listener | null } };
const state = globals[key] ??= { listener: null };

export function onTodayChange(listener: Listener | null): void {
  state.listener = listener;
}

/** Something on a phone's widgets may be different now. Returns at once. */
export function todayMayHaveChanged(calendars?: CalendarsRead): void {
  state.listener?.(calendars);
}

/** The files that today's chores, dinner and shopping come from. */
const FILES = new Set(['config', 'family', 'chores', 'chore-completions', 'meals', 'todos'].map((name) => `${name}.json`));

/** A file in `data/` was written. */
export function dataFileWritten(name: string): void {
  if (FILES.has(name)) todayMayHaveChanged();
}
