/**
 * Calendar events the family chose not to show, stored in
 * `data/hidden-events.json` (see `lib/hidden-events-data.ts`).
 *
 * Hiding never touches the calendar the event is on: the hub leaves the
 * event out of every calendar answer, so every wall and the phone agree.
 * One list for the whole home, unlike a card's `eventRules`, which hide by
 * words in a title and only on that card.
 */

/** One day of an event, or every time a repeating event happens. */
export type HiddenEventScope = 'event' | 'series';

export interface HiddenEvent {
  id: string;
  scope: HiddenEventScope;
  /** What is hidden: the event's own id, or its series key (`eventSeriesKey`). */
  key: string;
  /** As the family saw it when it was hidden, for the Hidden events list. */
  title: string;
  /** The start of the day that was opened, as the calendar answer carried it. */
  start: string;
  allDay: boolean;
  /** The last household day the hidden day touches, `YYYY-MM-DD`: a hidden day is kept until it is over. */
  lastDay: string;
  sourceId: string;
  /** The calendar's name and colour when it was hidden. */
  sourceName?: string;
  color?: string;
  /**
   * For an event from a calendar link: a fingerprint of the link's address,
   * never the address. A link that is removed and added again gets a new id,
   * and this is what ties the entry to it. Kept by the hub, never answered.
   */
  link?: string;
  /** When it was hidden, ISO. */
  hiddenAt: string;
}

export interface HiddenEventsData {
  /** In the order they were hidden. */
  hidden: HiddenEvent[];
}

export const HIDDEN_EVENTS_LIMITS = {
  /** Far more than a family hides by hand; a full list says so instead of growing for ever. */
  max: 300,
  maxTitleLength: 300,
  maxKeyLength: 1024,
  maxNameLength: 120,
  /** How long after hiding a wall may still take it back (its Undo). */
  wallUndoMs: 5 * 60_000,
  /** Days a hidden day is kept after its day, so one hidden on a day already past stays hidden while a month view still shows it. */
  keepDays: 42,
} as const;
