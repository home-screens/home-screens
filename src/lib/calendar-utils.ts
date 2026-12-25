import { addIsoDays } from '@/lib/iso-date';
import { addDays, differenceInMinutes, startOfDay } from 'date-fns';
import type { AgendaSeparators, CalendarEvent, CalendarTitleFilter, ScheduleStartAnchor, TimeFormat, WeekStartDay } from '@/types/config';
import { formatDateSync, relativeTimeFormatter } from '@/i18n/formatters';
import type { TranslateFn } from '@/i18n';
import { formatTimeOfDay, isoDateInTZ, parseDateInTZ, toTZWallTime } from '@/lib/timezone';

/** Clamp a multi-week grid's weeksToShow to its 2-12 range. The view and the
 * fetch window share these bounds; 6 is the default when unset or not a
 * number (config.json is hand-editable and the API doesn't type-check it). */
export function clampWeeksToShow(value: number | undefined): number {
  if (!Number.isFinite(value)) return 6;
  return Math.min(12, Math.max(2, value as number));
}

/** Clamp a rolling-weeks grid's week count to its 1-8 range. Shared by the
 *  compact view (applied to `weeksToShow`), the fullscreen view and its
 *  editor (`rollingWeeksToShow`), and both fetch windows. Default 6 when
 *  unset or not a number, the same default as `clampWeeksToShow`, so one
 *  mental model covers both multi-week grids. */
export function clampRollingWeeks(value: number | undefined): number {
  if (!Number.isFinite(value)) return 6;
  return Math.min(8, Math.max(1, value as number));
}

/** The fullscreen agenda's day count, `agendaDaysAhead` clamped to 1-30 (the
 *  editor offers 7-30). Shared by the view, its legend and the fetch window,
 *  so every drawn day is inside the fetch. Default 14 when unset or not a
 *  positive number. */
export function clampAgendaDays(value: number | undefined): number {
  if (!Number.isFinite(value) || (value as number) <= 0) return 14;
  return Math.min(30, Math.max(1, Math.floor(value as number)));
}

/** Clamp a grid's gridMaxEventsPerCell to its 2-10 range. Unset or not a
 * number (same hand-edited-config caveat as clampWeeksToShow) falls back to
 * the view's own default: 5 on the week grid, whose cells run a full column
 * tall, and 4 on the shorter month and multi-week cells. */
export function clampGridMaxEventsPerCell(value: number | undefined, viewMode: string | undefined): number {
  if (!Number.isFinite(value)) return defaultGridMaxEventsPerCell(viewMode);
  return Math.min(10, Math.max(2, value as number));
}

export function defaultGridMaxEventsPerCell(viewMode: string | undefined): number {
  return viewMode === 'week' ? 5 : 4;
}

/** What a month or multi-week cell draws: the first `shown` events as pills
 *  ("+N more" for the rest), or a dot per event. */
export type GridCellEvents = { kind: 'pills'; shown: number } | { kind: 'dots' };

/**
 * What a month or multi-week cell lists, from the room its week row actually
 * has. Every event as a pill when they all fit (and the household's cap
 * allows); otherwise as many pills as fit with the "+N more" line under them:
 * a fixed cap of four on a short row let the pills run past the bottom of the
 * cell and cut off the very line saying some were hidden. When not even one
 * pill fits beside that line, a dot per event, so a short row still shows
 * which days are busy instead of a grid of "+2 more". Before the row is
 * measured (`room` 0) it lists up to the cap, as it always did.
 */
export function gridCellEvents({ heights, room, moreHeight, gap, max }: {
  /** Each event's pill height, px, in the order the cell lists them. */
  heights: readonly number[];
  /** Height the cell has for its events, px. */
  room: number;
  /** The "+N more" line, px. */
  moreHeight: number;
  /** Space between pills, px. */
  gap: number;
  /** The household's per-cell cap (`clampGridMaxEventsPerCell`). */
  max: number;
}): GridCellEvents {
  const n = heights.length;
  if (room <= 0) return { kind: 'pills', shown: Math.min(max, n) };
  if (n <= max && heights.reduce((sum, h) => sum + h, 0) + Math.max(0, n - 1) * gap <= room) return { kind: 'pills', shown: n };
  let used = moreHeight;
  let shown = 0;
  while (shown < Math.min(max, n) && used + heights[shown] + gap <= room) {
    used += heights[shown] + gap;
    shown += 1;
  }
  return shown > 0 ? { kind: 'pills', shown } : { kind: 'dots' };
}

/**
 * A day cell's notes and events together: how many of its notes are drawn,
 * how its events are listed, and what "+N more" has to say. The notes come
 * first and keep their lines as long as the events under them can still be
 * listed, or at least dotted. When they cannot, the notes that do not fit are
 * given up from the last and counted with the events, so a day never looks
 * quiet because its notes filled the cell.
 */
export function gridCellRows({ notes, noteHeight, dotHeight, ...cell }: Parameters<typeof gridCellEvents>[0] & {
  /** How many notes the day has. */
  notes: number;
  /** One note's line with the gap under it, px. */
  noteHeight: number;
  /** The row of dots, px. */
  dotHeight: number;
}): { notes: number; events: GridCellEvents; more: number } {
  const { heights, room, moreHeight, gap, max } = cell;
  const n = heights.length;
  const plain = (events: GridCellEvents, shownNotes: number) => ({
    notes: shownNotes, events, more: events.kind === 'pills' ? notes - shownNotes + n - events.shown : 0,
  });
  if (notes === 0 || room <= 0) return plain(gridCellEvents(cell), notes);
  const under = room - notes * noteHeight;
  if (n === 0 && under >= 0) return plain({ kind: 'pills', shown: 0 }, notes);
  if (n > 0 && under > 0) {
    const events = gridCellEvents({ ...cell, room: under });
    if (events.kind === 'pills' || under >= dotHeight) return plain(events, notes);
  }
  for (let kept = notes - 1; kept >= 0; kept -= 1) {
    let used = kept * noteHeight + moreHeight;
    if (used > room) continue;
    let shown = 0;
    while (shown < Math.min(max, n) && used + heights[shown] + gap <= room) {
      used += heights[shown] + gap;
      shown += 1;
    }
    return plain({ kind: 'pills', shown }, kept);
  }
  // Not even the count fits: a dot per event, or the note's cut line on a day with nothing else.
  return n > 0 ? { notes: 0, events: { kind: 'dots' }, more: 0 } : { notes, events: { kind: 'pills', shown: 0 }, more: 0 };
}

/** Clamp a grid's gridDayLabelScale to its 0.8-2 range. Unset or not a number
 * (same hand-edited-config caveat as clampWeeksToShow) reads as 1, leaving the
 * day names and day numbers at their baked-in em sizes. The ceiling is 2
 * because the day-number row grows with the type and the cell has to keep
 * room for at least one event pill under it. */
export function clampGridDayLabelScale(value: number | undefined): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(2, Math.max(0.8, value as number));
}

/** Grid views render their full visible range (wall-calendar semantics);
 * list views stay upcoming-only. */
export function isGridView(viewMode: string | undefined): boolean {
  return viewMode === 'week' || viewMode === 'month' || viewMode === 'multi-week' || viewMode === 'rolling';
}

/**
 * Whether a Calendar card view draws from the week's first day: the grids
 * that lay out whole weeks, and the agenda once it separates weeks. The
 * rolling grid starts on today and the daily list has no weeks.
 */
export function cardViewUsesWeekStart(viewMode: string | undefined, agendaSeparators: string | undefined): boolean {
  if (viewMode === 'agenda') return (agendaSeparators ?? 'none') !== 'none';
  return viewMode === 'week' || viewMode === 'month' || viewMode === 'multi-week';
}

/** Whether a Calendar card view can print week numbers: the grids whose rows are whole weeks. */
export function cardViewShowsWeekNumbers(viewMode: string | undefined): boolean {
  return viewMode === 'week' || viewMode === 'month' || viewMode === 'multi-week';
}

/** The month, multi-week and rolling grids share one renderer and one
 * `gridTheme` (the week grid keeps its own single-row layout, styled by
 * gridEventStyle). */
export function isThemedGridView(viewMode: string | undefined): boolean {
  return viewMode === 'month' || viewMode === 'multi-week' || viewMode === 'rolling';
}

/**
 * Saturday or Sunday, from the date itself.
 *
 * The month grid derives its own weekend flag from the column index instead,
 * because a Monday-start grid shifts which columns are the weekend; that is a
 * grid-position question, not a date question, so it stays where it is.
 */
export function isWeekendDay(date: Date): boolean {
  const dow = date.getDay();
  return dow === 0 || dow === 6;
}

/** date-fns weekStartsOn for a config startDay. The views and the fetch
 * window must share this mapping so the window always covers the grid. */
export function weekStartsOnFor(startDay: WeekStartDay | undefined): 0 | 1 {
  return startDay === 'monday' ? 1 : 0;
}

/**
 * Parse an event date string, treating date-only strings ("2026-03-22") as
 * local midnight instead of UTC midnight (the JS default for date-only strings).
 *
 * Per the ECMAScript spec, `new Date("2026-03-22")` is parsed as UTC midnight,
 * which becomes the previous day in any timezone west of UTC. Appending
 * "T00:00:00" forces local-time interpretation instead.
 */
export function parseEventDate(dateStr: string): Date {
  if (!dateStr.includes('T')) {
    return new Date(dateStr + 'T00:00:00');
  }
  return new Date(dateStr);
}

// Explicit zone designator: trailing Z or ±HH:MM / ±HHMM offset.
const HAS_ZONE_INFO = /Z|[+-]\d{2}:?\d{2}$/;

/**
 * Parse an event date string into the display's wall time. Timed strings
 * with an explicit zone (all shipped producers emit RFC3339 offsets or UTC
 * ISO strings) are absolute instants, so their clock reading must come from
 * the configured display timezone, not the Pi's OS timezone; this returns
 * them shifted via `toTZWallTime` so `getHours()` etc. read display-local.
 * Date-only strings and zone-less timed strings are already wall times and
 * pass through `parseEventDate` unchanged, as does everything when no
 * timezone is configured.
 *
 * The shift is memoized on (string, timezone): grid views call this for every
 * (day cell, event) pair on every render, and `toTZWallTime` costs an ICU
 * `formatToParts` extraction per call, thousands per render on a Pi for a
 * busy month grid. Only the epoch is cached; each call returns a fresh Date
 * so callers can never alias through the cache.
 */
const WALL_TIME_CACHE = new Map<string, number>();
const WALL_TIME_CACHE_MAX = 4096;

export function parseEventWallTime(dateStr: string, timezone?: string): Date {
  // Cache lookup first: a hit must skip the parse and zone-regex work the
  // cache exists to amortize. Only shifted results are stored, so a
  // zone-less string simply misses and takes the passthrough below.
  const key = timezone ? `${dateStr}|${timezone}` : null;
  if (key) {
    const cached = WALL_TIME_CACHE.get(key);
    if (cached !== undefined) return new Date(cached);
  }
  const parsed = parseEventDate(dateStr);
  if (!key || !dateStr.includes('T') || !HAS_ZONE_INFO.test(dateStr.trim())) return parsed;
  const wall = toTZWallTime(parsed, timezone!);
  if (WALL_TIME_CACHE.size >= WALL_TIME_CACHE_MAX) WALL_TIME_CACHE.clear();
  WALL_TIME_CACHE.set(key, wall.getTime());
  return wall;
}

/**
 * The real instant an event bound names. Timed strings with a zone are
 * instants already. Date-only strings (all-day bounds) and zone-less timed
 * strings are wall times, so they are read in `timezone`: an all-day event
 * starts at the household's midnight. `parseEventDate` reads them in the
 * machine's zone instead, which on a Pi left at UTC ends a Chicago all-day
 * event at 7 pm the evening before, so anything that compares event bounds
 * with a real window or a real "now" goes through here.
 */
export function parseEventInstant(dateStr: string, timezone: string | undefined): Date {
  return parseDateInTZ(dateStr, timezone);
}

/**
 * The instant the household's day `offsetDays` after the one `now` falls on
 * begins. Steps whole calendar days rather than 24-hour spans, so a bound
 * stays on midnight across a daylight-saving change.
 */
export function householdDayStart(now: Date, offsetDays: number, timezone: string | undefined): Date {
  return parseEventInstant(addIsoDays(isoDateInTZ(now, timezone), offsetDays), timezone);
}

/**
 * Compare two CalendarEvent start strings for sorting, on the household's
 * wall clock: timed starts are shifted into `timezone` so they share a clock
 * with all-day dates, which are wall dates already. Comparing a real instant
 * with a machine-midnight all-day date put tonight's 7:30 pm event after
 * tomorrow's birthday on a UTC Pi in Chicago. On a tie (an all-day row and a
 * midnight start) the all-day row goes first, as every list view shows it.
 */
export function compareEventStarts(aStart: string, bStart: string, timezone: string | undefined): number {
  const diff = parseEventWallTime(aStart, timezone).getTime() - parseEventWallTime(bStart, timezone).getTime();
  if (diff) return diff;
  const aAllDay = !aStart.includes('T');
  const bAllDay = !bStart.includes('T');
  return aAllDay === bAllDay ? 0 : aAllDay ? -1 : 1;
}

/** Whether an event renders as all-day: the flag, or a date-only start. */
export function isAllDayEvent(ev: { start: string; allDay?: boolean }): boolean {
  return ev.allDay === true || !ev.start.includes('T');
}

/**
 * Events for one grid day cell, in display order: all-day events first
 * (multi-day all-days repeat on each covered day via `isEventOnDay`),
 * then timed events by start time. Sort keys are computed once per event
 * (decorate-sort-undecorate); a comparator that re-parses both dates runs
 * O(n log n) parses per cell, and grids call this for up to 84 cells.
 * `timezone` buckets timed events by their display-timezone day.
 */
export function eventsForDay<T extends { start: string; end: string; allDay?: boolean }>(
  events: T[],
  date: Date,
  timezone?: string,
): T[] {
  return events
    .filter((ev) => isEventOnDay(ev, date, timezone))
    .map((ev) => ({ ev, allDay: isAllDayEvent(ev), startMs: parseEventDate(ev.start).getTime() }))
    .sort((a, b) => {
      if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
      return a.startMs - b.startMs;
    })
    .map((d) => d.ev);
}

/**
 * Event start time in the household clock preference. 24h is naturally
 * constant-width ("20:05"); 12h defaults to the unpadded "8:05 AM" that
 * list surfaces have always shown, with `pad` opting stacked grid pills
 * into zero-padded "08:05 AM" so every prefix renders at the same width.
 * `date` is already the wall reading (a shifted Date), so this is
 * `formatTimeOfDay` with no zone.
 */
export function formatEventTime(date: Date, timeFormat: TimeFormat, locale: string, pad = false): string {
  return formatTimeOfDay(date, { timeFormat, locale, pad });
}

/**
 * An event that ends when it starts (a reminder, a deadline, "trash out at
 * 9"): it has a moment, not a length. An end before the start is a broken
 * feed row and reads the same way.
 */
export function isZeroLengthEvent(start: Date, end: Date): boolean {
  return end.getTime() <= start.getTime();
}

/**
 * The end time to show after an event's start, or null when the event has no
 * length: such an event reads as its start alone, never "9:00 PM – 9:00 PM" or
 * "9:00 PM · 0m". Every surface that writes an end time takes it from here.
 */
export function eventEndLabel(start: Date, end: Date, timeFormat: TimeFormat, locale: string): string | null {
  return isZeroLengthEvent(start, end) ? null : formatEventTime(end, timeFormat, locale);
}

/**
 * Compact grid-pill time: "8a", "5:30p" (12h) or "17:30" (24h). The modern
 * multi-week themes use this so the title, not the timestamp, owns the pill
 * width. The numbers are written the language's way (`17.30`, `5.30p` in
 * Danish); 'aaaaa' is date-fns' narrow day period ("a"/"p" in en-US), since
 * Intl has none, and locales without a short one keep whatever their narrow
 * form is.
 */
export function formatEventTimeCompact(date: Date, timeFormat: TimeFormat, locale: string): string {
  if (timeFormat === '24h') return formatTimeOfDay(date, { timeFormat, locale });
  const numbers = formatTimeOfDay(date, { timeFormat, locale, bare: true, hourOnly: date.getMinutes() === 0 });
  return `${numbers}${formatDateSync(date, 'aaaaa', { locale }).trim()}`;
}

/**
 * Which stretch of a multi-day ALL-DAY event a grid day sees, so the modern
 * multi-week themes can stitch per-day pills into one visual bar (solid
 * first day, hollow squared continuations). All-day ends are exclusive
 * (a single-day event on Sep 7 has end Sep 8). Timed events, including
 * midnight-crossers, which have their own list-view classifier
 * (`classifyEventOnDay`); always return 'single' here: only all-day pills
 * get continuation styling in the grids.
 */
export function allDaySpanSegment(
  ev: { start: string; end: string; allDay?: boolean },
  date: Date,
): EventDaySegment {
  if (!isAllDayEvent(ev)) return 'single';
  const evStart = parseEventDate(ev.start);
  const evEnd = parseEventDate(ev.end); // exclusive
  const dayEnd = addDays(date, 1);
  const startsToday = evStart >= date && evStart < dayEnd;
  const endsToday = evEnd <= dayEnd;
  if (startsToday) return endsToday ? 'single' : 'first';
  return endsToday ? 'last' : 'middle';
}

/**
 * Localized month-range title for the multi-week grid ("July 2026",
 * "July – August 2026", "December 2026 – January 2027"), derived from the
 * first and last rendered cells. The separator is an en dash; the
 * no-em-dash rule is about prose, and MonthView's title precedent is a
 * bare "LLLL yyyy" this must extend, not replace. `LLLL`, the month standing
 * alone: beside no day, Polish says "grudzień 2026", not "grudnia 2026".
 */
export function formatMonthRangeLabel(start: Date, end: Date, locale: string): string {
  const sameYear = start.getFullYear() === end.getFullYear();
  if (sameYear && start.getMonth() === end.getMonth()) {
    return formatDateSync(start, 'LLLL yyyy', { locale });
  }
  if (sameYear) {
    return `${formatDateSync(start, 'LLLL', { locale })} – ${formatDateSync(end, 'LLLL yyyy', { locale })}`;
  }
  return `${formatDateSync(start, 'LLLL yyyy', { locale })} – ${formatDateSync(end, 'LLLL yyyy', { locale })}`;
}

/**
 * Check whether a calendar event falls on a given day.
 *
 * All-day events use half-open interval overlap: [evStart, evEnd) ∩ [date, date+1).
 * Google Calendar and iCal both use exclusive end dates for all-day events
 * (a single-day event on March 15 has end = March 16).
 *
 * Timed events match their start day by date parts (so zero-length or
 * end-before-start feed glitches still render somewhere), then any later day
 * the event is still running into: a 7 PM–6 AM event appears on both days.
 * The end is exclusive: ending exactly at midnight does not reach the next day.
 *
 * `timezone` puts timed events in their display-timezone day: `date` is a
 * wall-time day from `createTZDate`, so an OS-parsed start would bucket a
 * late-evening event into the wrong cell whenever the Pi's OS timezone
 * differs from the configured one. All-day starts are wall dates already
 * and never shift.
 */
export function isEventOnDay(
  ev: { start: string; end: string; allDay?: boolean },
  date: Date,
  timezone?: string,
): boolean {
  if (isAllDayEvent(ev)) {
    const evStart = parseEventDate(ev.start);
    const evEnd = parseEventDate(ev.end);
    return evStart < addDays(date, 1) && evEnd > date;
  }
  const evStart = parseEventWallTime(ev.start, timezone);
  // Timed events: compare calendar day using date parts (avoids cross-timezone issues)
  if (
    evStart.getFullYear() === date.getFullYear() &&
    evStart.getMonth() === date.getMonth() &&
    evStart.getDate() === date.getDate()
  ) {
    return true;
  }
  // Continuation days: started before this day's midnight and still running past it.
  const evEnd = parseEventWallTime(ev.end, timezone);
  return evStart < date && evEnd > date;
}

/**
 * Which part of an event a given day sees. Timed multi-day events render
 * day-appropriate labels in list views: the first day shows only the true
 * start ("From 10:00 AM"), middle days promote to an all-day row, and the
 * last day shows only the true end ("Until 3:00 PM"). Single-day events
 * (and all-day events, which keep their existing repeat-per-day rendering)
 * classify as 'single'.
 *
 * The end is exclusive at midnight: an event ending exactly at 00:00 never
 * reaches the next day, matching `isEventOnDay`.
 */
export type EventDaySegment = 'single' | 'first' | 'middle' | 'last';

export function classifyEventOnDay(
  ev: { start: string; end: string; allDay?: boolean },
  date: Date,
  timezone?: string,
): EventDaySegment {
  if (isAllDayEvent(ev)) return 'single';
  return classifyTimedSpan(parseEventWallTime(ev.start, timezone), parseEventWallTime(ev.end, timezone), date);
}

/** classifyEventOnDay's core for callers that already parsed the dates;
 *  list views parse start/end for their labels anyway, and grids mount
 *  hundreds of rows, so re-parsing inside the classifier would double the
 *  ICU work per row. Timed events only. */
export function classifyTimedSpan(evStart: Date, evEnd: Date, date: Date): EventDaySegment {
  const dayEnd = addDays(date, 1);
  const startsToday =
    evStart.getFullYear() === date.getFullYear() &&
    evStart.getMonth() === date.getMonth() &&
    evStart.getDate() === date.getDate();
  if (startsToday) {
    return evEnd > dayEnd ? 'first' : 'single';
  }
  // Continuation day (isEventOnDay already established the overlap): the
  // event runs past this day's midnight → middle; otherwise it ends today.
  return evEnd > dayEnd ? 'middle' : 'last';
}

/**
 * The time a grid pill shows for a timed event on the day cell it sits in.
 * An event that runs over midnight sits in every day it covers, and printing
 * its start in each one makes the day people come home read as an evening
 * start. So: the start on the day it starts, nothing on the days in between
 * (null), and "Until 4p" on the day it ends, the same three cases the list
 * views label. `format` is the pill's own time style (compact or padded).
 */
export function gridPillTimeLabel(
  start: Date,
  end: Date,
  date: Date,
  format: (time: Date) => string,
  t: TranslateFn,
): string | null {
  const segment = classifyTimedSpan(start, end, date);
  if (segment === 'middle') return null;
  if (segment === 'last') return t('calendar.untilTime', { time: format(end) });
  return format(start);
}

/**
 * One day's events in list-view display order: rows that render as all-day
 * (true all-day events plus middle days of split multi-day events, which
 * promote to all-day rendering) first, then timed rows by start. The
 * cross-view invariant behind the fullscreen agenda, week list, and family
 * grid; `eventsForDay` stays the segment-unaware variant the compact grids
 * use.
 */
export function bucketEventsForDay<T extends { start: string; end: string; allDay?: boolean }>(
  events: T[],
  day: Date,
  timezone?: string,
): { ev: T; segment: EventDaySegment; isAllDayRow: boolean }[] {
  return events
    .filter((ev) => isEventOnDay(ev, day, timezone))
    .map((ev) => {
      const segment = classifyEventOnDay(ev, day, timezone);
      return { ev, segment, isAllDayRow: ev.allDay === true || segment === 'middle' };
    })
    .sort((a, b) => {
      if (a.isAllDayRow !== b.isAllDayRow) return a.isAllDayRow ? -1 : 1;
      return compareEventStarts(a.ev.start, b.ev.start, timezone);
    });
}

/**
 * Resolve the first column of the schedule view for a start anchor.
 * 'start-of-week' honors the configured startDay. 'next-weekend' is the
 * Saturday of the current week, or yesterday's Saturday on a Sunday, so
 * the current weekend stays on screen through Sunday night.
 */
export function resolveScheduleStart(
  today: Date,
  anchor: ScheduleStartAnchor | undefined,
  weekStartsOn: 0 | 1,
): Date {
  if (anchor === 'start-of-week') {
    const day = today.getDay();
    const diff = (day - weekStartsOn + 7) % 7;
    return addDays(today, -diff);
  }
  if (anchor === 'next-weekend') {
    const day = today.getDay();
    if (day === 0) return addDays(today, -1); // Sunday: keep the running weekend
    return addDays(today, 6 - day);           // Saturday itself on a Saturday
  }
  return today;
}

// List views call formatCountdown per event row on every 60s clock tick, so
// the formatter comes from the shared cache: constructing
// Intl.RelativeTimeFormat is ~13× the cost of formatting with it.
function relativeFormatter(locale: string): Intl.RelativeTimeFormat {
  return relativeTimeFormatter(locale, 'auto', 'long');
}

/**
 * Natural-language countdown to an event start ("in 5 minutes", "in 2
 * hours", "tomorrow", "in 4 days") via Intl.RelativeTimeFormat, so it is
 * correct in every locale without new dictionary strings. Timed events use
 * minute/hour granularity inside 24h; beyond that (and for all-day events,
 * pass `wholeDays`) the count is whole calendar days to the row's date so
 * consecutive split rows read "in 4 days", "in 5 days". Returns '' for
 * anything already started.
 */
export function formatCountdown(
  start: Date,
  now: Date,
  locale: string,
  wholeDays = false,
): string {
  const diffMs = start.getTime() - now.getTime();
  if (diffMs <= 0) return '';
  if (!wholeDays) {
    const mins = Math.round(diffMs / 60_000);
    if (mins < 60) return relativeFormatter(locale).format(Math.max(1, mins), 'minute');
    if (mins < 24 * 60) return relativeFormatter(locale).format(Math.round(mins / 60), 'hour');
  }
  const msPerDay = 24 * 60 * 60 * 1000;
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const nowDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((startDay.getTime() - nowDay.getTime()) / msPerDay);
  // days <= 0 with !wholeDays is reachable only across a DST fall-back day
  // (>24h of minutes inside one calendar day); "tomorrow"-style day phrasing
  // is the honest rendering there, never an hour count.
  if (days <= 0) return wholeDays ? '' : relativeFormatter(locale).format(1, 'day');
  return relativeFormatter(locale).format(days, 'day');
}

/**
 * Fraction of a running event that has elapsed, or null when the event is
 * not currently in progress. Degenerate ranges (end ≤ start) return null:
 * a progress bar over a zero-length event is meaningless.
 */
export function eventProgress(start: Date, end: Date, now: Date): number | null {
  const total = end.getTime() - start.getTime();
  if (total <= 0) return null;
  const elapsed = now.getTime() - start.getTime();
  if (elapsed < 0 || elapsed >= total) return null;
  return elapsed / total;
}

/**
 * Whether a (non-all-day, non-middle-segment) event in today's daily-view
 * column has already ended. Unlike the fullscreen views' equivalent check,
 * this never needs hour-decomposed comparison: the daily view has at most
 * one "today" column per render, so `end` and `now` are always on the same
 * calendar day when `isToday` is true and a direct instant comparison holds.
 */
export function isPastInDailyColumn(
  end: Date,
  now: Date,
  isToday: boolean,
  isAllDay: boolean,
  segment: EventDaySegment,
): boolean {
  return isToday && !isAllDay && segment !== 'middle' && end <= now;
}

/**
 * Whether a timed row in the fullscreen agenda's TODAY group has already
 * ended. The compare is hour-decomposed rather than a direct instant
 * compare: `end` is a display-wall time and `now` ticks on the same wall
 * clock, so on today's group both share a calendar day and clock hours
 * compare directly; the end-of-day bound then keeps a midnight-crossing
 * row (segment 'first', rendered under today), or one that ends on the
 * stroke of midnight, from dimming before it actually ends. Rows on future
 * day groups are never past; all-day and middle-segment rows carry no past
 * meaning. The compact counterpart is
 * `isPastInDailyColumn`, which can use a plain instant compare because its
 * today column always shares `now`'s day.
 */
export function isPastInAgendaGroup(
  end: Date,
  groupDate: Date,
  now: Date,
  isGroupToday: boolean,
  isAllDayRow: boolean,
): boolean {
  if (!isGroupToday || isAllDayRow) return false;
  const nowHour = now.getHours() + now.getMinutes() / 60;
  return end.getHours() + end.getMinutes() / 60 <= nowHour && end < addDays(groupDate, 1);
}

/** UI glyph for a kind-aware row/cell; null for a plain event (no chrome change). */
export function eventKindGlyph(kind: CalendarEvent['kind']): string | null {
  if (kind === 'birthday') return '🎂';
  if (kind === 'holiday') return '🎉';
  return null;
}

/**
 * Age in the birthday's occurrence year, or null when the source has no birth
 * year on file (Apple's X-APPLE-OMIT-YEAR contacts, and every Google-sourced
 * birthday).
 */
export function birthdayAge(birthYear: number | undefined, occurrenceYear: number): number | null {
  return birthYear == null ? null : occurrenceYear - birthYear;
}

/**
 * Kind-aware replacement for a row's generic "all day" text: "Holiday" or
 * "Birthday · turns N", or null for a plain event, so the caller falls
 * through to its normal time text. `ns` picks the translation namespace
 * (`t('<ns>.holiday')` etc.) since each surface owns its own copy of these
 * keys in `modules.json`; `calendarTab` is the phone's, in `remote.json`,
 * which has the birthday keys only.
 */
export function eventKindLabel(
  event: Pick<CalendarEvent, 'kind' | 'birthYear'>,
  occurrenceYear: number,
  t: TranslateFn,
  ns: 'calendar' | 'fullscreen-calendar' | 'event-detail' | 'calendarTab',
): string | null {
  if (event.kind === 'holiday') return t(`${ns}.holiday`);
  if (event.kind === 'birthday') {
    const age = birthdayAge(event.birthYear, occurrenceYear);
    return age != null ? t(`${ns}.birthdayWithAge`, { age }) : t(`${ns}.birthday`);
  }
  return null;
}

/**
 * The one shared status slot on a list-view event row: a countdown before
 * the event starts, a progress fraction while it runs, never both, so the
 * slot can swap contents without layout jitter. All-day rows (and middle
 * days of split multi-day events) count whole calendar days to the row's
 * own date, and only when `countdownAllDay` opts them in.
 */
export function eventStatusSlot(opts: {
  start: Date;
  end: Date;
  isAllDayRow: boolean;
  rowDate: Date;
  now: Date;
  locale: string;
  showCountdown: boolean;
  showProgressBar: boolean;
  countdownAllDay: boolean;
  /** Day-relative part for split multi-day rows; default 'single'. */
  segment?: EventDaySegment;
}): { countdown: string | null; progress: number | null } {
  const { start, end, isAllDayRow, rowDate, now, locale } = opts;
  if (isAllDayRow) {
    const countdown = opts.showCountdown && opts.countdownAllDay
      ? formatCountdown(rowDate, now, locale, true)
      : '';
    return { countdown: countdown || null, progress: null };
  }
  const progress = opts.showProgressBar ? eventProgress(start, end, now) : null;
  if (progress != null) return { countdown: null, progress };
  // The last-day row of a split timed event counts whole days to ITS OWN
  // date, so consecutive split rows read "in 4 days", "in 5 days" instead of
  // repeating the countdown to the event's overall start.
  const countdown = opts.showCountdown
    ? formatCountdown(opts.segment === 'last' ? rowDate : start, now, locale, opts.segment === 'last')
    : '';
  return { countdown: countdown || null, progress: null };
}

const DURATION_UNITS = new Map<string, { hour: Intl.NumberFormat; minute: Intl.NumberFormat }>();

/**
 * "45m", "1h 30m" between two instants, the compact module's row suffix, in
 * the language's own units: English keeps its compact letters, the others
 * their usual short words ("1 Std. 30 Min.", "1 h 30 min").
 */
export function formatEventDuration(start: Date, end: Date, locale: string): string {
  let units = DURATION_UNITS.get(locale);
  if (!units) {
    const unitDisplay = locale.split('-')[0] === 'en' ? 'narrow' : 'short';
    units = {
      hour: new Intl.NumberFormat(locale, { style: 'unit', unit: 'hour', unitDisplay }),
      minute: new Intl.NumberFormat(locale, { style: 'unit', unit: 'minute', unitDisplay }),
    };
    DURATION_UNITS.set(locale, units);
  }
  const mins = differenceInMinutes(end, start);
  if (mins < 60) return units.minute.format(mins);
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${units.hour.format(hrs)} ${units.minute.format(rem)}` : units.hour.format(hrs);
}

/**
 * The one product rule for a list row's time text, shared by both calendar
 * modules: split multi-day rows show only their true partial time on their
 * first and last days ("From 10:00 AM" / "Until 3:00 PM"); plain rows show
 * the view's single-day presentation. `ns` picks the translation namespace,
 * same as `eventKindLabel`; each surface owns its own copy of these keys.
 * An event with no length (`endLabel` null, see `eventEndLabel`) reads as its
 * start alone, whatever the view's presentation.
 */
export function eventRowTimeLabel(opts: {
  segment: EventDaySegment | undefined;
  startLabel: string;
  /** Null for an event with no length (`eventEndLabel`). */
  endLabel: string | null;
  t: TranslateFn;
  ns: 'calendar' | 'fullscreen-calendar';
  /** Plain single-day rows: a full range (default), the start alone (compact chips), or "start · 1h 30m". */
  single?: 'range' | 'start' | 'duration';
  /** Required when `single` is 'duration'. */
  start?: Date;
  end?: Date;
  /** The formatting language, for the duration's units (`single: 'duration'`). */
  locale?: string;
}): string {
  if (opts.endLabel === null) return opts.startLabel;
  if (opts.segment === 'first') return opts.t(`${opts.ns}.fromTime`, { time: opts.startLabel });
  if (opts.segment === 'last') return opts.t(`${opts.ns}.untilTime`, { time: opts.endLabel });
  if (opts.single === 'start') return opts.startLabel;
  if (opts.single === 'duration' && opts.start && opts.end) {
    return `${opts.startLabel} · ${formatEventDuration(opts.start, opts.end, opts.locale ?? 'en-US')}`;
  }
  return `${opts.startLabel} – ${opts.endLabel}`;
}

/**
 * Append the quiet "saved" marker to a row's time text when the event's
 * source feed has stopped updating, so stale rows never read as live. The
 * key lives in the compact `calendar.*` namespace; both modules share it.
 */
export function withSavedSuffix(
  label: string,
  ev: { sourceId?: string },
  failingSourceIds: ReadonlySet<string> | undefined,
  t: TranslateFn,
): string {
  return ev.sourceId && failingSourceIds?.has(ev.sourceId)
    ? `${label} · ${t('calendar.savedShort')}`
    : label;
}

/** Agenda boundary separators; month beats week when boundaries coincide. */
export type AgendaBoundary = 'month' | 'week' | null;

/**
 * The separator to render between two consecutive agenda day groups.
 * Precedence: a month boundary renders as the month divider (never both
 * lines); a week boundary that isn't a month boundary renders as the week
 * rule. Hidden empty days don't matter; the comparison is calendar
 * position, not adjacency.
 */
export function boundaryBetween(
  prev: Date,
  next: Date,
  separators: AgendaSeparators | undefined,
  weekStartsOn: 0 | 1,
): AgendaBoundary {
  if (!separators || separators === 'none') return null;
  const monthChanged = prev.getMonth() !== next.getMonth() || prev.getFullYear() !== next.getFullYear();
  if (monthChanged && separators === 'weeks-and-months') return 'month';
  const weekOf = (d: Date) => addDays(d, -((d.getDay() - weekStartsOn + 7) % 7)).toDateString();
  return weekOf(prev) !== weekOf(next) ? 'week' : null;
}

/**
 * Whether an event is still relevant to an "upcoming" list: ongoing or future.
 *
 * Mirrors the calendar API's default `timeMin = now` semantics (Google
 * filters on event *end*, exclusive), so list views behave identically
 * whether or not the shared fetch window was widened for a co-present
 * month/week grid view. All-day events use exclusive end dates (a single-day
 * event on March 15 has end = March 16), so they stay "upcoming" all day.
 *
 * `now` comes from the display's wall clock (`useTZClock`/`createTZDate`), so
 * the event end must be read on the same wall clock; comparing a true epoch
 * instant against the shifted `now` drifts by the OS↔display offset.
 */
export function isEventUpcoming(ev: { end: string }, now: Date, timezone?: string): boolean {
  return parseEventWallTime(ev.end, timezone) > now;
}

/**
 * With `agendaShowFinishedToday`, the most of today's finished events an
 * agenda is sure to show, the most recent ones. They sort first under Today,
 * so on a busy day more would push what is still coming below the fold.
 */
export const FINISHED_TODAY_MAX = 3;

/**
 * Cutoff for a list view's "still worth showing" filter, for use as the
 * `now` argument of `isEventUpcoming`: the current instant by default, or
 * start of today when the view keeps events that already ended today (the
 * compact daily view's dimPastEvents/showNowRule, both agendas'
 * agendaShowFinishedToday). One threshold compare rather than
 * "upcoming OR ended after midnight", since start of today <= now.
 */
export function listViewCutoff(now: Date, keepFinishedToday: boolean): Date {
  return keepFinishedToday ? startOfDay(now) : now;
}

/**
 * Case-insensitive substring match against event titles. No terms (or an
 * undefined filter) passes everything through. 'include' keeps only events
 * matching at least one term; 'exclude' drops any event that matches one.
 */
export function applyTitleFilter<T extends { title: string }>(
  events: T[],
  titleFilter: CalendarTitleFilter | undefined,
): T[] {
  const terms = (titleFilter?.terms ?? [])
    .map((term) => term.trim().toLowerCase())
    .filter(Boolean);
  if (terms.length === 0) return events;

  const matches = (title: string) => {
    const lower = title.toLowerCase();
    return terms.some((term) => lower.includes(term));
  };

  return titleFilter?.mode === 'exclude'
    ? events.filter((ev) => !matches(ev.title))
    : events.filter((ev) => matches(ev.title));
}
