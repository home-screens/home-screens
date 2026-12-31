import { addDays, differenceInCalendarDays, startOfDay } from 'date-fns';
import { isAllDayEvent, isEventOnDay, parseEventDate, parseEventWallTime } from '@/lib/calendar-utils';
import { keepMostWanted, wantedFirst } from '@/lib/calendar-order';

/**
 * Multi-day events drawn as one bar across a week row, for the month,
 * multi-week and rolling grids of both calendar modules.
 *
 * A day cell on its own cannot draw a bar: every day of an event has to put
 * it on the same line, so the whole week is laid out at once. `planWeek` does
 * that and nothing else; it knows heights, never pixels on a page, and the
 * two modules draw what it says in their own looks.
 */

interface SpanEvent {
  id: string;
  start: string;
  end: string;
  allDay?: boolean;
  kind?: string;
  sourceId?: string;
}

const DAY_MS = 86_400_000;

/**
 * Whether an event is drawn as a bar: an all-day event over two days or more,
 * or a timed one that lasts at least a full day. A timed event that only runs
 * past midnight (a late film, a sleepover) stays a pill with its times, or
 * every late evening would read as a two-day event.
 */
function isMultiDayBar(ev: SpanEvent, timezone?: string): boolean {
  if (ev.kind === 'birthday') return false;
  if (isAllDayEvent(ev)) return differenceInCalendarDays(parseEventDate(ev.end), parseEventDate(ev.start)) > 1;
  return parseEventWallTime(ev.end, timezone).getTime() - parseEventWallTime(ev.start, timezone).getTime() >= DAY_MS;
}

/** One week's stretch of an event. */
export interface WeekBar<T> {
  event: T;
  /** First and last column of the row it covers, 0 to 6. */
  from: number;
  to: number;
  /** The line it sits on, 0 at the top. */
  lane: number;
  /** It started in an earlier row, or carries on into the next. */
  before: boolean;
  after: boolean;
}

/** What one day cell draws itself, around the bars that cross it. */
export interface BarCellPlan<T> {
  /** One entry per line the bars take up here: an event filling a free line, or null for a bar or a gap. */
  lines: (T | null)[];
  /** How many of the day's notes are drawn, under those lines. */
  notes: number;
  /** The events under the notes. */
  below: T[];
  /** Events and notes left out. */
  more: number;
  /** Whether the "+N more" line has room under the rest. */
  moreFits: boolean;
  /** With no room for that line: the events left out, when a row of dots fits instead. */
  dots: T[];
}

export interface WeekPlan<T> {
  bars: WeekBar<T>[];
  cells: BarCellPlan<T>[];
}

export interface WeekMetrics {
  /** Height a cell has under its day number, px. 0 before it is measured: everything up to `max` is drawn. */
  room: number;
  /** One event line, and the space between two, px. */
  line: number;
  gap: number;
  /** The "+N more" line, a note with the gap under it, and a row of dots (0 where a grid draws none), px. */
  moreHeight: number;
  noteHeight: number;
  dotHeight: number;
}

interface PlanWeekOptions<T> {
  /** The row's seven days, at midnight. */
  days: readonly Date[];
  /** Each day's events in the order its cell lists them. */
  eventsByDay: readonly (readonly T[])[];
  /** How many notes each day has. */
  notesByDay: readonly number[];
  metrics: WeekMetrics;
  /** Most events a cell may show. */
  max: number;
  today: Date;
  timezone?: string;
  /** The household's calendar order (`calendarRanker`). */
  rank?: (sourceId: string | undefined) => number;
}

type Span<T> = Omit<WeekBar<T>, 'lane'>;

const covers = (bar: { from: number; to: number }, day: number) => bar.from <= day && bar.to >= day;

/** The row's bars, earliest first and the longer of two that start together. */
function spansOf<T extends SpanEvent>({ days, eventsByDay, timezone }: PlanWeekOptions<T>): Span<T>[] {
  const found = new Map<string, Span<T>>();
  eventsByDay.forEach((events, day) => {
    for (const event of events) {
      const known = found.get(event.id);
      if (known) known.to = day;
      else if (isMultiDayBar(event, timezone)) {
        found.set(event.id, {
          event, from: day, to: day,
          before: day === 0 && isEventOnDay(event, addDays(days[0], -1), timezone),
          after: false,
        });
      }
    }
  });
  const spans = [...found.values()];
  for (const span of spans) span.after = span.to === days.length - 1 && isEventOnDay(span.event, addDays(days[days.length - 1], 1), timezone);
  return spans.sort((a, b) => a.from - b.from || Number(b.before) - Number(a.before) || b.to - a.to);
}

/** Each bar on the first line free on all its days; one that finds none within `limits` is left out. */
function place<T>(spans: readonly Span<T>[], limits?: readonly number[]): WeekBar<T>[] {
  const placed: WeekBar<T>[] = [];
  for (const span of spans) {
    let lane = 0;
    while (placed.some((bar) => bar.lane === lane && bar.from <= span.to && bar.to >= span.from)) lane += 1;
    if (limits?.some((limit, day) => covers(span, day) && lane >= limit)) continue;
    placed.push({ ...span, lane });
  }
  return placed;
}

const topOf = <T,>(bars: readonly WeekBar<T>[], day: number) =>
  bars.reduce((top, bar) => (covers(bar, day) ? Math.max(top, bar.lane + 1) : top), 0);

/**
 * Lay out one week row.
 *
 * A bar is drawn on every day it covers or not at all, so a day that runs out
 * of room can cost a bar its whole week. When that happens the bars that
 * include today are placed first, then the household's calendar order decides,
 * then whichever started first. A bar left out is counted on each of its days.
 *
 * Around the bars each cell fills the lines they leave free with its own
 * events, then draws its notes, then the rest of its events.
 */
export function planWeek<T extends SpanEvent>(options: PlanWeekOptions<T>): WeekPlan<T> {
  const { days, eventsByDay, notesByDay, metrics, max, today, rank } = options;
  const { line, gap, moreHeight, noteHeight, dotHeight } = metrics;
  const room = metrics.room > 0 ? metrics.room : Infinity;
  const step = line + gap;
  // Half a pixel of slack: the heights are em sums the browser rounds its own way.
  const linesIn = (height: number) => Math.max(0, Math.floor((height + 0.5) / step));

  const spans = spansOf(options);
  const barIds = new Set(spans.map((span) => span.event.id));
  const ownByDay = eventsByDay.map((events) => events.filter((ev) => !barIds.has(ev.id)));

  /** Whether everything a day has fits with these bars on it. */
  const allFits = (bars: readonly WeekBar<T>[], day: number) => {
    const count = bars.filter((bar) => covers(bar, day)).length;
    const top = topOf(bars, day);
    const own = ownByDay[day].length;
    const rows = top + Math.max(0, own - (top - count));
    return count + own <= max && rows * step - gap + notesByDay[day] * noteHeight <= room + 0.5;
  };

  let bars = place(spans);
  const limits = days.map((_, day) => {
    if (allFits(bars, day)) return Math.min(max, Math.max(1, linesIn(room + gap - notesByDay[day] * noteHeight)));
    // Beside "+N more"; a cell with room for one line only gives it to a bar,
    // unless the day has a note: with no count to say so, the note would just be gone.
    const oneNote = Math.min(1, notesByDay[day]) * noteHeight;
    return Math.min(max, Math.max(linesIn(room - moreHeight), Math.min(1, linesIn(room + gap - oneNote))));
  });
  if (bars.some((bar) => limits.some((limit, day) => covers(bar, day) && bar.lane >= limit))) {
    const todayAt = days.findIndex((day) => differenceInCalendarDays(day, startOfDay(today)) === 0);
    const wanted = wantedFirst(spans, rank ?? (() => 0), (span) => span.event.sourceId, (span) => todayAt >= 0 && covers(span, todayAt));
    bars = place(wanted.map((index) => spans[index]), limits);
  }

  const cells = days.map((_, day): BarCellPlan<T> => {
    const here = bars.filter((bar) => covers(bar, day));
    const own = ownByDay[day];
    const notes = notesByDay[day];
    const top = topOf(bars, day);
    const gaps = top - here.length;
    const hiddenBars = spans.filter((span) => covers(span, day)).length - here.length;

    let shown = own.length;
    let shownNotes = notes;
    let moreFits = true;
    if (hiddenBars > 0 || !allFits(bars, day)) {
      // Notes keep their room before the events under the bars, as they do in a cell without bars.
      const left = room - moreHeight - top * step;
      moreFits = left >= -0.5;
      shownNotes = Math.min(notes, Math.max(0, Math.floor((left + 0.5) / noteHeight)));
      const under = moreFits ? linesIn(left - shownNotes * noteHeight) : 0;
      shown = Math.max(0, Math.min(own.length, gaps + under, max - here.length));
    }
    let more = hiddenBars + own.length - shown + notes - shownNotes;
    // With no line to spare beside it, a bare "+2 more" says less than a dot for each, where the grid has dots.
    const bare = dotHeight > 0 && top === 0 && shown === 0 && eventsByDay[day].length > 0 && linesIn(room - moreHeight) === 0;
    // The family's note is worth more than the count's own line: dots or the
    // day number's row can carry the count, and nothing else can say the note.
    const noteOverCount = notes > 0 && shownNotes === 0
      && Math.floor((room - top * step - dotHeight + 0.5) / noteHeight) > 0;
    if (more > 0 && (!moreFits || bare || noteOverCount)) {
      // The count goes, and what it kept free goes to the notes, then to the
      // dots; a grid without dots says the count elsewhere and lists events.
      moreFits = false;
      const left = room - top * step;
      shownNotes = Math.min(notes, Math.max(0, Math.floor((left - dotHeight + 0.5) / noteHeight)));
      // A note is all this day has: its cut line beats an empty cell.
      if (shownNotes === 0 && eventsByDay[day].length === 0) shownNotes = notes;
      const under = dotHeight > 0 ? 0 : linesIn(left + gap - shownNotes * noteHeight);
      shown = Math.max(0, Math.min(own.length, gaps + under, max - here.length));
      more = hiddenBars + own.length - shown + notes - shownNotes;
    }
    const kept = keepMostWanted(own, shown, wantedFirst(own, rank, (ev) => ev.sourceId, isAllDayEvent));

    const lines: (T | null)[] = [];
    let next = 0;
    for (let lane = 0; lane < top; lane += 1) {
      lines.push(here.some((bar) => bar.lane === lane) ? null : kept[next++] ?? null);
    }
    const drawn = new Set([...here.map((bar) => bar.event.id), ...kept.map((ev) => ev.id)]);
    const dots = !moreFits && dotHeight > 0 && room - top * step - shownNotes * noteHeight >= dotHeight
      ? eventsByDay[day].filter((ev) => !drawn.has(ev.id))
      : [];
    return { lines, notes: shownNotes, below: kept.slice(next), more, moreFits, dots };
  });
  return { bars, cells };
}

/**
 * How faded a bar is, from the fade of each of its days: not at all while any
 * of them is at full strength, otherwise as its last day is. One bar in two
 * strengths would read as two events.
 */
export function barOpacity<F>(bar: { from: number; to: number }, fades: readonly (F | undefined)[]): F | undefined {
  const own = fades.slice(bar.from, bar.to + 1);
  return own.some((fade) => fade === undefined) ? undefined : own[own.length - 1];
}
