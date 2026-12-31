'use client';

import { keepMostWanted, wantedFirst } from '@/lib/calendar-order';
import { memo, useCallback, useMemo, useRef } from 'react';
import { isSameDay, isSameMonth, addDays, differenceInCalendarDays } from 'date-fns';
import {
  parseEventWallTime, eventsForDay, weekStartsOnFor, clampWeeksToShow, clampRollingWeeks, clampGridMaxEventsPerCell,
  clampGridDayLabelScale, gridCellRows,
  formatEventTime, formatEventTimeCompact, gridPillTimeLabel, allDaySpanSegment, formatMonthRangeLabel, isAllDayEvent, isWeekendDay,
} from '@/lib/calendar-utils';
import { barOpacity, planWeek, type BarCellPlan, type WeekPlan } from '@/lib/calendar-week-bars';
import { weekNumberFor } from '@/lib/week-number';
import { viewDayWindow } from '@/lib/calendar-legend';
import { pickGridTimeColor, pickPillTextColor, pickTintedTextColor } from '@/lib/calendar-color';
import { dayDecorFor, eventGlyph, mergeCellDecor } from '@/lib/calendar-rules';
import { DayBadges } from '../shared/DayBadges';
import { DayArtLayer } from '../shared/DayArtLayer';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useElementBox } from '@/hooks/useElementBox';
import { useTranslate, useFormattingLocale, formatDateSync, dayMonthPattern } from '@/i18n';
import type { TranslateFn } from '@/i18n';
import type { CalendarConfig, CalendarEvent, CalendarGridTheme, ModuleStyle } from '@/types/config';
import type { EventDisplayStyle } from './support';
import { withAlpha } from '@/lib/hex-color';
import { DayNoteLines } from '../shared/DayNoteLine';
import { dayNotesFor, type DayNotes } from '@/lib/day-notes';
import { EventCard } from './EventCard';
import Glyph, { GlyphPrefix } from '@/components/ui/Glyph';
import { eventOwner } from '@/lib/calendar-people';
import { EventMarker, TagPrefix } from '../shared/EventMarker';
import { WeekBarPill } from '../shared/WeekBarPill';
import { openDayCellProps, openDayProps, useDaySheetOpener } from '../shared/useDaySheet';
import { LookAheadTitle, useLookAheadContext } from '../shared/LookAhead';
import { WallButton } from '../shared/WallButton';
import { cardIsDark } from '@/lib/module-style';

/** Gutter for the month and multi-week grids: 2px, double the week grid's
 *  1px, because their cells are short and need more air to separate. The
 *  same value must reach every grid of a view (header row included) or the
 *  weekday labels drift off the columns below. */
const GRID_GAP = 'gap-0.5';
/** The same gutter in px, for the row maths. */
const GRID_GAP_PX = 2;

/**
 * Cell geometry for the per-cell event cap, as the two skeletons draw it: px
 * for Tailwind spacing, em for line boxes at the 1.5 line height the card
 * inherits. A cell is padded 2px all round, and only the top counts against
 * its events: the last pill may run into the bottom 2px, which the cell's
 * clip still shows. Pills sit 1px apart and carry 2px of padding above and
 * below their line.
 */
export const CELL_TOP_PAD_PX = 2;
const PILL_GAP_PX = 1;
export const PILL_PAD_PX = 4;
/** A pill's line: its 0.7em title. */
export const PILL_LINE_EM = 1.05;
/** "+N more" under classic pills: 0.55em of type at a 1.5 line height. */
export const MORE_LINE_EM = 0.825;
/** A modern all-day pill is a plain block, so its line is the cell's own 1.5em. */
const BLOCK_PILL_LINE_EM = 1.5;

/**
 * A day note: one line of 0.66em type at a 1.3 line height with 0.14em of
 * padding above and below it, then a 2px gap. Each of a day's notes is
 * charged to the cell before its pills are counted (`gridCellRows`), so
 * "+N more" never hides behind them.
 */
const NOTE_FONT_EM = 0.66;
const NOTE_HEIGHT_EM = NOTE_FONT_EM * (1.3 + 2 * 0.14);
const NOTE_GAP_PX = 2;
const GRID_NOTE_STYLE = { fontSize: `${NOTE_FONT_EM}em`, padding: '0.14em 0.35em', marginBottom: NOTE_GAP_PX } as const;

/** A note's line and the gap under it, px. */
const noteHeightAt = (fontSize: number) => NOTE_HEIGHT_EM * fontSize + NOTE_GAP_PX;

/** A busy-day dot: about 0.4em so it reads on a wall, never below 5px. */
const DOT_SIZE = 'max(5px, 0.4em)';
const DOT_GAP = 'max(2px, 0.2em)';
/** The dots' height in px, for the row maths. */
const dotHeightAt = (fontSize: number) => Math.max(5, 0.4 * fontSize);

/**
 * A dot per event, in the event's own colour (the colour its pill would
 * carry), for a cell too short for even one pill beside "+N more". One row of
 * them: dots past the cell's width wrap onto a second line the cell never
 * shows, so only whole dots are drawn. Not tap targets; the pills are.
 */
export function DayDots({ events, accentColor }: { events: CalendarEvent[]; accentColor: string }) {
  return (
    <div data-day-dots="" aria-hidden="true" className="flex flex-wrap overflow-hidden shrink-0" style={{ height: DOT_SIZE, columnGap: DOT_GAP, rowGap: DOT_GAP, padding: '0 0.15em' }}>
      {events.map((ev) => (
        <span key={ev.id} className="rounded-full shrink-0" style={{ width: DOT_SIZE, height: DOT_SIZE, backgroundColor: ev.calendarColor ?? accentColor, opacity: ev.opacity }} />
      ))}
    </div>
  );
}

/** The height a week row gives each of its cells, and the grid's font size,
 *  both measured. The rows split the box evenly, and the type follows the
 *  card's text size, which a config value alone does not say. Zero until
 *  measured. */
export function useWeekRowHeight(weekCount: number): [(el: HTMLDivElement | null) => void, { rowHeight: number; fontSize: number }] {
  const nodeRef = useRef<HTMLDivElement | null>(null);
  const [attachBox, box] = useElementBox();
  const ref = useCallback((el: HTMLDivElement | null) => {
    nodeRef.current = el;
    attachBox(el);
  }, [attachBox]);
  const metrics = useMemo(() => {
    const el = nodeRef.current;
    if (box.height <= 0 || !el || weekCount <= 0) return { rowHeight: 0, fontSize: 0 };
    return {
      rowHeight: (box.height - (weekCount - 1) * GRID_GAP_PX) / weekCount,
      fontSize: parseFloat(getComputedStyle(el).fontSize) || 0,
    };
  }, [box.height, weekCount]);
  return [ref, metrics];
}

/** An `em` size at the configured day-label scale. Rounded because
 *  `0.6 * 1.1` is 0.66000000000000003 in binary floating point and that whole
 *  string would otherwise land in the DOM. */
export function scaledEm(base: number, scale: number): string {
  return `${Math.round(base * scale * 1000) / 1000}em`;
}

/** Reads the column layout off `config` rather than taking the flags loose,
 *  so it can't be called with a scale that disagrees with the WeekNumberCell
 *  sitting in the column it sizes. */
export function gridTemplateFor(config: CalendarConfig): string {
  // The week-number column is a fixed width, not `auto`: the header and the
  // body rows are separate grids, so an `auto` column resolves per grid
  // (empty header cell ≈ 0px vs two week-number digits) and shifts every
  // weekday label off the day column below it. It tracks the day-label scale
  // so a larger week number still fits its column.
  // Rolling rows are not ISO weeks (a today-anchored row spans two calendar
  // weeks; one number would mislabel half the row), so the column never
  // applies there.
  if (config.viewMode === 'rolling' || !(config.showWeekNumbers ?? false)) return 'repeat(7, 1fr)';
  return `${scaledEm(1.6, clampGridDayLabelScale(config.gridDayLabelScale))} repeat(7, 1fr)`;
}

/** `fontSize` is the unscaled em size; the cell applies gridDayLabelScale
 *  itself, since week numbers are date furniture like the day numbers. */
export function WeekNumberCell({ date, config, className = 'pt-0.5', fontSize = 0.55 }: {
  date: Date;
  config: CalendarConfig;
  className?: string;
  fontSize?: number;
}) {
  return (
    <div className={`flex items-start justify-center px-1 ${className}`}>
      <span style={{ fontSize: scaledEm(fontSize, clampGridDayLabelScale(config.gridDayLabelScale)), opacity: TEXT_OPACITY.tertiary }}>
        {weekNumberFor(date, config.startDay)}
      </span>
    </div>
  );
}

/** Weekday header for the month and multi-week grids (the week grid renders
 *  its own, with day numbers and badges). */
function DayOfWeekHeaderRow({ dates, config, locale, today, accentColor }: {
  dates: Date[];
  config: CalendarConfig;
  locale: string;
  /** Modern grid themes: bold + accent the column containing `today`. */
  today?: Date;
  accentColor?: string;
}) {
  const dayLabelScale = clampGridDayLabelScale(config.gridDayLabelScale);
  return (
    <div className={`grid ${GRID_GAP}`} style={{ gridTemplateColumns: gridTemplateFor(config) }}>
      {/* The spacer must follow gridTemplateFor's rolling exception or the
          weekday labels shift off the day columns below (which have no
          WeekNumberCell to pad them back). */}
      {(config.showWeekNumbers ?? false) && config.viewMode !== 'rolling' && <div />}
      {dates.map((d) => {
        const highlight = today != null && accentColor != null && d.getDay() === today.getDay();
        return (
          <div key={d.toISOString()} className="text-center py-0.5">
            <span
              className={`uppercase tracking-wider${highlight ? ' font-bold' : ''}`}
              style={{ fontSize: scaledEm(0.6, dayLabelScale), ...(highlight ? { color: accentColor } : { opacity: TEXT_OPACITY.tertiary }) }}
            >
              {formatDateSync(d, 'EEE', { locale })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * "+N more" under a cell's pills. With taps on it is a pill-shaped button in
 * the accent's tint that opens the whole day; otherwise the quiet line it
 * always was (`plain`). Same type size and line height either way, so the
 * cell's room maths never changes with the setting.
 */
function MoreCount({ date, events, count, fontSize, accentColor, textColor, moduleBackground, plain, t, locale }: {
  date: Date;
  events: readonly CalendarEvent[];
  count: number;
  fontSize: string;
  accentColor: string;
  textColor: string;
  moduleBackground: string | undefined;
  plain: { className: string; style: React.CSSProperties };
  t: TranslateFn;
  locale: string;
}) {
  const tap = openDayProps(useDaySheetOpener(), date, events, t, locale);
  const label = t('calendar.moreCount', { count });
  if (!tap) return <span className={plain.className} style={{ fontSize, ...plain.style }}>{label}</span>;
  return (
    <WallButton
      {...tap}
      className="self-start shrink-0 rounded-full font-bold whitespace-nowrap cursor-pointer"
      style={{
        fontSize,
        lineHeight: 1.5,
        padding: '0 0.6em',
        backgroundColor: withAlpha(accentColor, 0.25),
        color: pickTintedTextColor(textColor, accentColor, moduleBackground),
      }}
    >
      {label}
    </WallButton>
  );
}

/** "+N more" as the classic pills and the modern looks size it, and how it reads with taps off. */
const classicMore = { fontSize: '0.55em', plain: { className: 'text-center', style: { opacity: TEXT_OPACITY.tertiary } } } as const;
const modernMore = { fontSize: '0.6em', plain: { className: 'text-center rounded', style: { opacity: TEXT_OPACITY.secondary, backgroundColor: ink(0.08) } } } as const;

/**
 * The events a full cell keeps: all-day ones first, then by the household's
 * calendar order, and the ones kept still in the order the day lists them
 * (all-day, then by time). With no order saved it is the first `count`.
 */
function keepInCell(events: CalendarEvent[], count: number, rank: EventDisplayStyle['rank']): CalendarEvent[] {
  return keepMostWanted(events, count, wantedFirst(events, rank, (ev) => ev.sourceId, isAllDayEvent));
}

export function DayCellEvents({ date, events, maxPerCell, more = Math.max(0, events.length - maxPerCell), textColor, moduleBackground, accentColor, eventStyle, t, locale, gapClass = 'gap-px', showTime = false }: {
  date: Date;
  events: CalendarEvent[];
  maxPerCell: number;
  /** What "+N more" says, where the cell counts notes it had no room for too; the events left out when absent. */
  more?: number;
  /**
   * Start times on the classic pills: the week grid follows the module's
   * "Show event times". The month, multi-week and rolling cells are too short
   * for them; the colored look carries its times either way.
   */
  showTime?: boolean;
  textColor: string;
  moduleBackground: string | undefined;
  accentColor: string;
  eventStyle: EventDisplayStyle;
  t: TranslateFn;
  locale: string;
  gapClass?: string;
}) {
  return (
    <div className={`flex flex-col ${gapClass} overflow-hidden`}>
      {keepInCell(events, maxPerCell, eventStyle.rank).map((ev) => (
        <EventCard key={ev.id} event={ev} textColor={textColor} showTime={showTime} showLocation={false} compact dayMs={date.getTime()} accentColor={accentColor} eventStyle={eventStyle} t={t} locale={locale} />
      ))}
      {more > 0 && (
        <MoreCount
          date={date} events={events} count={more} {...classicMore}
          accentColor={accentColor} textColor={textColor} moduleBackground={moduleBackground} t={t} locale={locale}
        />
      )}
    </div>
  );
}

/** A line of the grids that draw long bars: every row, a bar or a pill, is one timed pill tall. */
const BAR_LINE_HEIGHT = `calc(${PILL_LINE_EM}em + ${PILL_PAD_PX}px)`;
/** What a bar keeps clear of its cell's edge where it starts and ends: the cell's own padding. */
const BAR_INSET_PX = 2;

type BarLook = Exclude<CalendarGridTheme, 'banner'> | 'classic' | 'colored';

/**
 * An all-day event, or a stretch of one over several days, in a grid with
 * long bars: solid in the calendar's colour, or a tint of it with the dot the
 * pills carry in the classic look. A timed event leads with its start where
 * the look shows times, on the day it starts.
 */
function GridBar({ event, look, before = false, after = false, inset, opacity = 1, textColor, moduleBackground, accentColor, eventStyle, locale, style }: {
  event: CalendarEvent;
  look: BarLook;
  before?: boolean;
  after?: boolean;
  inset?: number;
  opacity?: number;
  textColor: string;
  moduleBackground: string | undefined;
  accentColor: string;
  eventStyle: EventDisplayStyle;
  locale: string;
  style?: React.CSSProperties;
}) {
  const color = event.calendarColor ?? accentColor;
  const tinted = look === 'classic';
  // The modern looks mark a birthday beside the day number, so only a rule's own icon leads there.
  const glyph = look === 'classic' || look === 'colored' ? eventGlyph(event) : event.icon;
  const owner = glyph ? undefined : eventOwner(event, eventStyle.owners);
  const showsTime = !before && !isAllDayEvent(event) && look !== 'classic' && look !== 'minimal';
  return (
    <WeekBarPill
      eventId={event.id}
      title={event.title}
      before={before}
      after={after}
      height={BAR_LINE_HEIGHT}
      inset={inset}
      padding={4}
      radius={4}
      background={tinted ? withAlpha(color, 0.42) : color}
      color={tinted ? pickTintedTextColor(textColor, color, moduleBackground, 0.42) : pickPillTextColor(color)}
      opacity={(event.opacity ?? 1) * opacity}
      fontSize="0.7em"
      fontWeight={tinted ? 400 : 600}
      className="shrink-0"
      style={style}
      lead={(
        <>
          {glyph
            ? <span aria-hidden="true" className="shrink-0" style={{ fontSize: '0.7em' }}><Glyph value={glyph} /></span>
            : (owner || tinted) && <EventMarker owner={owner} color={color} size={6} tagSize="1.05em" />}
          {showsTime && (
            <span className="shrink-0 tabular-nums" style={{ fontSize: '0.65em', opacity: 0.85 }}>
              {/* The colored pills around it write their times in full. */}
              {(look === 'colored' ? formatEventTime : formatEventTimeCompact)(parseEventWallTime(event.start, eventStyle.timezone), eventStyle.timeFormat, locale)}
            </span>
          )}
        </>
      )}
    />
  );
}

/** The week's bars, laid over its seven cells on the same columns. Only the bars take a tap; the rest falls through to the cells. */
function WeekBarsLayer({ plan, columns, columnOffset, top, fades, ...look }: {
  plan: WeekPlan<CalendarEvent>;
  columns: string;
  /** 1 with a week-number column in front. */
  columnOffset: number;
  /** Where the first line starts, from the top of the cells. */
  top: string;
  /** Each day's fade; undefined at full strength. */
  fades: readonly (number | undefined)[];
} & Omit<React.ComponentProps<typeof GridBar>, 'event' | 'before' | 'after' | 'inset' | 'opacity' | 'style'>) {
  if (plan.bars.length === 0) return null;
  return (
    <div
      className="absolute left-0 right-0 grid pointer-events-none"
      style={{ top, gridTemplateColumns: columns, gridAutoRows: BAR_LINE_HEIGHT, columnGap: GRID_GAP_PX, rowGap: PILL_GAP_PX }}
    >
      {plan.bars.map((bar) => (
        <GridBar
          key={bar.event.id}
          {...look}
          event={bar.event}
          before={bar.before}
          after={bar.after}
          inset={BAR_INSET_PX}
          opacity={barOpacity(bar, fades)}
          style={{ gridRow: bar.lane + 1, gridColumn: `${bar.from + 1 + columnOffset} / ${bar.to + 2 + columnOffset}`, pointerEvents: 'auto' }}
        />
      ))}
    </div>
  );
}

/** What a cell draws around the week's bars: its own events on the lines they leave free, its notes, then the rest. */
function BarCellRows({ plan, date, events, notes, noteStyle, more, renderEvent, accentColor }: {
  plan: BarCellPlan<CalendarEvent>;
  date: Date;
  events: CalendarEvent[];
  notes: readonly string[];
  noteStyle: React.CSSProperties;
  /** The look's own "+N more". */
  more: Omit<React.ComponentProps<typeof MoreCount>, 'date' | 'events' | 'count'>;
  renderEvent: (event: CalendarEvent) => React.ReactNode;
  accentColor: string;
}) {
  const row = (event: CalendarEvent | null, key: string) => (
    <div key={key} className="shrink-0 overflow-hidden" style={{ height: BAR_LINE_HEIGHT }}>{event && renderEvent(event)}</div>
  );
  const spacing = { rowGap: PILL_GAP_PX };
  return (
    <>
      {plan.lines.length > 0 && (
        <div className="flex flex-col shrink-0" style={{ ...spacing, marginBottom: PILL_GAP_PX }}>
          {plan.lines.map((event, lane) => row(event, event?.id ?? `lane-${lane}`))}
        </div>
      )}
      <DayNoteLines notes={notes.slice(0, plan.notes)} tone="module" style={noteStyle} />
      <div className="flex flex-col overflow-hidden" style={spacing}>
        {plan.below.map((event) => row(event, event.id))}
        {plan.more > 0 && plan.moreFits && <MoreCount {...more} date={date} events={events} count={plan.more} />}
        {plan.dots.length > 0 && <DayDots events={plan.dots} accentColor={accentColor} />}
      </div>
    </>
  );
}

/**
 * Each week laid out with its bars, or null while events are drawn on each
 * day. `room` is what a cell has under its day number, as the skeletons
 * already work it out.
 */
function useWeekPlans({ weeks, eventsByDay, dayNotes, config, room, fontSize, moreHeight, today, eventStyle }: {
  weeks: Date[][];
  eventsByDay: Map<number, CalendarEvent[]>;
  dayNotes: DayNotes | undefined;
  config: CalendarConfig;
  room: number;
  fontSize: number;
  moreHeight: number;
  today: Date;
  eventStyle: EventDisplayStyle;
}): WeekPlan<CalendarEvent>[] | null {
  const on = config.multiDayEvents === 'bars';
  const max = clampGridMaxEventsPerCell(config.gridMaxEventsPerCell, config.viewMode);
  const todayMs = today.getTime();
  const { timezone, rank } = eventStyle;
  return useMemo(() => (on ? weeks.map((days) => planWeek({
    days,
    eventsByDay: days.map((day) => eventsByDay.get(day.getTime()) ?? []),
    notesByDay: days.map((day) => dayNotesFor(dayNotes, day).length),
    metrics: {
      room, line: PILL_LINE_EM * fontSize + PILL_PAD_PX, gap: PILL_GAP_PX, moreHeight,
      noteHeight: noteHeightAt(fontSize), dotHeight: dotHeightAt(fontSize),
    },
    max, today: new Date(todayMs), timezone, rank,
  })) : null), [on, weeks, eventsByDay, dayNotes, room, fontSize, moreHeight, max, todayMs, timezone, rank]);
}

interface GridViewProps {
  events: CalendarEvent[];
  accentColor: string;
  eventStyle: EventDisplayStyle;
  config: CalendarConfig;
  style: ModuleStyle;
  today: Date;
  now: Date;
  /** The day the grid draws from (look-ahead); `today` when absent. `today` still marks the real day. */
  anchor?: Date;
  /** Stepped to another period (look-ahead): nothing in it is dimmed as past. */
  stepped?: boolean;
  /** The family's day notes; absent or empty when the Day notes switch is off. */
  dayNotes?: DayNotes;
}

type GridSkeletonProps = GridViewProps & { grid: ResolvedGrid; t: TranslateFn; locale: string };

/** Everything the two grid skeletons need to know about the days they draw,
 *  resolved once from `config.viewMode`. Month = the current month padded to
 *  whole weeks: out-of-month days render muted and nothing marks a month
 *  start (the title already names the month). Weeks = `weeksToShow` rows
 *  from the current week: past days render muted and every 1st carries its
 *  month name plus an accent rule. Rolling = `weeksToShow` rows of 7
 *  starting today: weekday columns rotate daily, weekend shading is
 *  date-derived, no past days exist and week numbers never apply. The day
 *  math is `viewDayWindow`'s, the same authority the fetch and legend
 *  windows use, so the grid can never disagree with them. */
interface ResolvedGrid {
  kind: 'month' | 'weeks' | 'rolling';
  weeks: Date[][];
  /** The month name on the month grid, the month range on the multi-week and rolling grids. */
  title: string;
  isMuted(date: Date, isToday: boolean): boolean;
  marksMonthStart(date: Date): boolean;
}

/** Keyed on the day (not the `today` object) so the parent's minute tick
 *  doesn't rebuild up to 84 cells' worth of dates. */
function useResolvedGrid(config: CalendarConfig, from: Date, today: Date, locale: string, stepped: boolean): ResolvedGrid {
  const fromMs = from.getTime();
  const todayMs = today.getTime();
  const kind = config.viewMode === 'month' ? 'month' : config.viewMode === 'rolling' ? 'rolling' : 'weeks';
  const weekCount = clampWeeksToShow(config.weeksToShow);
  const rollingDays = clampRollingWeeks(config.weeksToShow) * 7;
  const { startDay } = config;
  return useMemo(() => {
    const anchor = new Date(fromMs);
    const realToday = new Date(todayMs);
    const weekStartsOn = weekStartsOnFor(startDay);
    const { start, end } = kind === 'month'
      ? viewDayWindow({ kind: 'month-grid', today: anchor, weekStartsOn })
      : kind === 'rolling'
        ? viewDayWindow({ kind: 'days', today: anchor, weekStartsOn, count: rollingDays })
        : viewDayWindow({ kind: 'weeks', today: anchor, weekStartsOn, count: weekCount });
    const weeks = Array.from({ length: differenceInCalendarDays(end, start) / 7 }, (_, w) =>
      Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
    if (kind === 'month') {
      return {
        kind,
        weeks,
        title: formatDateSync(anchor, 'LLLL yyyy', { locale }),
        isMuted: (date) => !isSameMonth(date, anchor),
        marksMonthStart: () => false,
      };
    }
    if (kind === 'rolling') {
      return {
        kind,
        weeks,
        title: formatMonthRangeLabel(start, addDays(end, -1), locale),
        // At rest the view starts today, so nothing is past; a period someone stepped to is read, not faded.
        isMuted: () => false,
        marksMonthStart: (date) => date.getDate() === 1,
      };
    }
    return {
      kind,
      weeks,
      title: formatMonthRangeLabel(start, addDays(end, -1), locale),
      // Past days dim at rest; a period someone stepped to is read, not faded.
      isMuted: (date, isToday) => !stepped && date < realToday && !isToday,
      marksMonthStart: (date) => date.getDate() === 1,
    };
  }, [fromMs, todayMs, startDay, kind, weekCount, rollingDays, locale, stepped]);
}

function GridTitle({ children }: { children: string }) {
  const lookAhead = useLookAheadContext();
  const title = <p className="text-center font-semibold" style={{ fontSize: '0.85em' }}>{children}</p>;
  // On a touch wall the look-ahead arrows sit at the title's ends. With the
  // arrows off the title stands alone, but for the note past the end of the reach.
  if (!lookAhead || (!lookAhead.look.on && !lookAhead.look.limit)) return title;
  return <LookAheadTitle look={lookAhead.look} accent={lookAhead.accent}>{title}</LookAheadTitle>;
}

function useGridEventsByDay(weeks: Date[][], events: CalendarEvent[], timezone: string | undefined): Map<number, CalendarEvent[]> {
  return useMemo(() => {
    const map = new Map<number, CalendarEvent[]>();
    for (const week of weeks) {
      for (const date of week) {
        map.set(date.getTime(), eventsForDay(events, date, timezone));
      }
    }
    return map;
  }, [weeks, events, timezone]);
}

/** The month and multi-week views. `gridTheme` picks the skeleton: the
 *  original banner grid, or the modern shared skeleton with a per-theme pill
 *  treatment. The two views are the same grid; only the resolved range differs.
 *  With `multiDayEvents: 'bars'` both draw an event over several days once a
 *  week, over the cells (`useWeekPlans`). */
export function GridView(props: GridViewProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const theme = props.config.gridTheme ?? 'banner';
  const grid = useResolvedGrid(props.config, props.anchor ?? props.today, props.today, locale, props.stepped === true);
  if (theme === 'banner') return <GridBannerView {...props} grid={grid} t={t} locale={locale} />;
  return <GridModernView {...props} grid={grid} theme={theme} t={t} locale={locale} />;
}

function GridBannerView({ events, config, style, today, now, accentColor, t, locale, eventStyle, grid, dayNotes }: GridSkeletonProps) {
  const openDay = useDaySheetOpener();
  const showWeekNumbers = (config.showWeekNumbers ?? false) && grid.kind !== 'rolling';
  const maxPerCell = clampGridMaxEventsPerCell(config.gridMaxEventsPerCell, config.viewMode);
  const dayLabelScale = clampGridDayLabelScale(config.gridDayLabelScale);
  const gridTemplate = gridTemplateFor(config);

  // Badge colors are loop-invariant; computed once, not per cell (up to 84
  // cells re-render on every minute tick).
  const todayBadgeBg = withAlpha(accentColor, 0.8);
  const dayBadgeBg = withAlpha(accentColor, 0.25);
  const todayText = pickPillTextColor(accentColor);
  const dayText = pickTintedTextColor(style.textColor, accentColor, style.backgroundColor);
  const monthText = pickTintedTextColor(accentColor, accentColor, style.backgroundColor);
  // A day rule's automatic tint is stronger on a dark card than a light one.
  const isDark = cardIsDark(style);

  const { weeks } = grid;
  const eventsByDay = useGridEventsByDay(weeks, events, eventStyle.timezone);
  // What a cell has room to list: its row, less its top padding and the
  // day-number strip (1.35em of its 0.65em digits, then a 2px margin). Every
  // compact pill is one 0.7em line.
  const [weeksRef, { rowHeight, fontSize }] = useWeekRowHeight(weeks.length);
  const room = rowHeight > 0 ? Math.max(1, rowHeight - CELL_TOP_PAD_PX - (1.35 * 0.65 * dayLabelScale * fontSize + 2)) : 0;
  const pillHeight = PILL_LINE_EM * fontSize + PILL_PAD_PX;
  const listIn = (dayEvents: CalendarEvent[], noteCount: number) => gridCellRows({
    heights: dayEvents.map(() => pillHeight), room, moreHeight: MORE_LINE_EM * fontSize, gap: PILL_GAP_PX, max: maxPerCell,
    notes: noteCount, noteHeight: noteHeightAt(fontSize), dotHeight: dotHeightAt(fontSize),
  });

  const plans = useWeekPlans({ weeks, eventsByDay, dayNotes, config, room, fontSize, moreHeight: MORE_LINE_EM * fontSize, today, eventStyle });
  const look = { look: eventStyle.gridStyle, textColor: style.textColor, moduleBackground: style.backgroundColor, accentColor, eventStyle, locale };

  return (
    <div className={`flex flex-col h-full ${GRID_GAP}`}>
      {/* Only the month grid gets a title under the banner look. */}
      {grid.kind === 'month' && <GridTitle>{grid.title}</GridTitle>}
      <DayOfWeekHeaderRow dates={weeks[0]} config={config} locale={locale} />

      {/* min-h-0 on the weeks and on each row: a row is otherwise as tall as
          its busiest cell, and one busy week pushed the last weeks of the
          month out of the card with nothing to say they were there. */}
      <div ref={weeksRef} className={`flex flex-col ${GRID_GAP} flex-1 min-h-0`}>
        {weeks.map((week, wi) => (
          <div key={wi} className={`relative grid ${GRID_GAP} flex-1 min-h-0`} style={{ gridTemplateColumns: gridTemplate, gridTemplateRows: 'minmax(0, 1fr)' }}>
            {showWeekNumbers && <WeekNumberCell date={week[0]} config={config} />}
            {week.map((date, di) => {
              const isToday = isSameDay(date, today);
              const isMuted = grid.isMuted(date, isToday);
              const marksMonthStart = grid.marksMonthStart(date);
              const dayEvents = eventsByDay.get(date.getTime()) ?? [];
              const notes = dayNotesFor(dayNotes, date);
              const listed = listIn(dayEvents, notes.length);
              const hasBirthday = dayEvents.some((ev) => ev.kind === 'birthday');
              const decor = dayDecorFor(config, date, dayEvents, { today, now, timezone: eventStyle.timezone, isDark });
              // A day with only a note opens too: the cell cuts it to one line.
              const dayTap = openDayProps(openDay, date, dayEvents, t, locale, notes.length > 0);
              const cellTap = openDayCellProps(openDay, date, dayEvents, notes.length > 0);
              const cellFill = isToday
                ? withAlpha(accentColor, 0.12)
                : grid.kind === 'rolling' && isWeekendDay(date) ? ink(0.05) : ink(0.02);

              return (
                <div
                  key={date.toISOString()}
                  {...cellTap}
                  className={`flex flex-col p-0.5 overflow-hidden rounded${cellTap ? ' cursor-pointer' : ''}`}
                  style={mergeCellDecor({
                    // Shorthand on purpose: mergeCellDecor writes the
                    // `background` shorthand for a rule color, and a style
                    // must never carry both that and a longhand.
                    background: marksMonthStart
                      ? `linear-gradient(to right, ${withAlpha(accentColor, 0.2)}, transparent) ${cellFill}`
                      : cellFill,
                    opacity: isMuted ? TEXT_OPACITY.tertiary : 1,
                  }, decor)}
                >
                  {decor.backgroundImage != null && <DayArtLayer decor={decor} />}
                  {/* Digits at 0.65em to match the week grid; height 1.35em
                      keeps the previous badge's pixel height. The height is
                      NOT scaled: a length in `em` resolves against the
                      element's own font-size, so the strip already grows with
                      its digits: scaling it again grows it quadratically.
                      Flex splits month + day into separate items, so the
                      spacing between them must come from `gap`: a literal
                      space would be collapsed away. */}
                  <span {...dayTap} role={dayTap ? 'button' : undefined} className={`flex items-center justify-center shrink-0 rounded leading-none mb-0.5${dayTap ? ' cursor-pointer' : ''}`} style={{
                    height: '1.35em', fontSize: scaledEm(0.65, dayLabelScale), gap: '0.25em',
                    fontWeight: isToday ? 700 : 400,
                    backgroundColor: isToday ? todayBadgeBg : dayBadgeBg,
                    color: isToday ? todayText : dayText,
                  }}>
                    {marksMonthStart && (
                      <span style={{ color: isToday ? todayText : monthText, fontWeight: isToday ? 700 : 600 }}>
                        {formatDateSync(date, 'MMM', { locale })}
                      </span>
                    )}
                    {formatDateSync(date, 'd', { locale })}
                    {hasBirthday && <span aria-hidden="true">🎂</span>}
                    <DayBadges badges={decor.badges} />
                  </span>
                  {plans ? (
                    <BarCellRows
                      plan={plans[wi].cells[di]} date={date} events={dayEvents} notes={notes} noteStyle={GRID_NOTE_STYLE} accentColor={accentColor}
                      more={{ ...classicMore, accentColor, textColor: style.textColor, moduleBackground: style.backgroundColor, t, locale }}
                      renderEvent={(ev) => (isAllDayEvent(ev)
                        ? <GridBar {...look} event={ev} />
                        : <EventCard event={ev} textColor={style.textColor} showTime={false} showLocation={false} compact dayMs={date.getTime()} accentColor={accentColor} eventStyle={eventStyle} t={t} locale={locale} />)}
                    />
                  ) : <DayNoteLines notes={notes.slice(0, listed.notes)} tone="module" style={GRID_NOTE_STYLE} />}
                  {!plans && (listed.events.kind === 'dots'
                    ? <DayDots events={dayEvents} accentColor={accentColor} />
                    : <DayCellEvents date={date} events={dayEvents} eventStyle={eventStyle} maxPerCell={listed.events.shown} more={listed.more} textColor={style.textColor} moduleBackground={style.backgroundColor} accentColor={accentColor} t={t} locale={locale} />)}
                </div>
              );
            })}
            {plans && (
              <WeekBarsLayer
                {...look} plan={plans[wi]} columns={gridTemplate} columnOffset={showWeekNumbers ? 1 : 0}
                top={`calc(${1.35 * 0.65 * dayLabelScale}em + ${CELL_TOP_PAD_PX + 2}px)`}
                fades={week.map((date) => (grid.isMuted(date, isSameDay(date, today)) ? TEXT_OPACITY.tertiary : undefined))}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One event pill in the modern grid themes. Clean = neutral pill, compact
 * contrast-guarded time in the calendar color, module-text semibold title.
 * Minimal = title only behind a 3px calendar-color bar. Vivid = solid
 * calendar-color pill with auto-contrast text. Multi-day all-day pills
 * stitch across their span: solid rounded-left first day, hollow squared
 * continuations: the 2px grid gutters read as one interrupted bar. */
const GridPill = memo(function GridPill({ event, date, theme, textColor, moduleBackground, accentColor, eventStyle, t, locale }: {
  event: CalendarEvent;
  date: Date;
  theme: Exclude<CalendarGridTheme, 'banner'>;
  // Primitives, not the ModuleStyle object, so the memo's shallow compare
  // survives a parent re-render that rebuilds the style object (same
  // rationale as EventCard's props).
  textColor: string;
  moduleBackground: string | undefined;
  accentColor: string;
  eventStyle: EventDisplayStyle;
  t: TranslateFn;
  locale: string;
}) {
  const color = event.calendarColor ?? accentColor;
  // An event look's icon leads the title in every pill, as it does in the
  // Banner look and the lists. Only the rule's own icon: these looks mark a
  // birthday once, beside the day number, and holidays carry no mark.
  const glyph = <GlyphPrefix value={event.icon} />;
  // Name tags: the owner's initials lead the pill, unless an icon already does.
  const owner = event.icon ? undefined : eventOwner(event, eventStyle.owners);
  // Inside a block pill's title, sized to its line.
  const inlineTag = <TagPrefix glyph={null} owner={owner} color={color} />;
  // A flex item beside a timed pill's time and title, no taller than its line.
  const tag = owner && <EventMarker owner={owner} color={color} size={6} tagSize="1.05em" style={{ alignSelf: 'center' }} />;

  if (isAllDayEvent(event)) {
    const segment = allDaySpanSegment(event, date);
    if (segment === 'middle' || segment === 'last') {
      return (
        <div
          data-event-id={event.id}
          className={`px-1 py-0.5 truncate ${segment === 'middle' ? 'rounded-none' : 'rounded-r'}`}
          style={{ boxShadow: `inset 0 0 0 1.5px ${color}`, color: textColor, opacity: TEXT_OPACITY.heading }}
        >
          <span className="truncate font-medium" style={{ fontSize: '0.7em' }}>{glyph}{inlineTag}{event.title}</span>
        </div>
      );
    }
    return (
      <div
        data-event-id={event.id}
        className={`px-1 py-0.5 truncate ${segment === 'first' ? 'rounded-l' : 'rounded'}`}
        style={{ backgroundColor: color, color: pickPillTextColor(color) }}
      >
        <span className="truncate font-semibold" style={{ fontSize: '0.7em' }}>{glyph}{inlineTag}{event.title}</span>
      </div>
    );
  }

  const title = <span className="truncate font-semibold" style={{ fontSize: '0.7em' }}>{glyph}{event.title}</span>;

  if (theme === 'minimal') {
    return (
      <div
        data-event-id={event.id}
        className={`flex items-baseline rounded truncate${tag ? ' gap-1' : ''}`}
        style={{ padding: '2px 4px 2px 7px', backgroundColor: ink(0.09), boxShadow: `inset 3px 0 0 ${color}`, color: textColor }}
      >
        {tag}
        {title}
      </div>
    );
  }

  // The start on the day it starts, nothing on the days between, "Until" on
  // the day it ends.
  const time = gridPillTimeLabel(
    parseEventWallTime(event.start, eventStyle.timezone), parseEventWallTime(event.end, eventStyle.timezone), date,
    (at) => formatEventTimeCompact(at, eventStyle.timeFormat, locale), t,
  );

  if (theme === 'vivid') {
    return (
      <div
        data-event-id={event.id}
        className="flex items-baseline gap-1 px-1 py-0.5 rounded"
        style={{ backgroundColor: color, color: pickPillTextColor(color) }}
      >
        {tag}
        {time && <span className="shrink-0 tabular-nums" style={{ fontSize: '0.65em', opacity: 0.8 }}>{time}</span>}
        {title}
      </div>
    );
  }

  // clean
  return (
    <div
      data-event-id={event.id}
      className="flex items-baseline gap-1 px-1 py-0.5 rounded"
      style={{ backgroundColor: ink(0.10), color: textColor }}
    >
      {tag}
      {time && <span className="shrink-0 tabular-nums" style={{ fontSize: '0.65em', color: pickGridTimeColor(color, moduleBackground) }}>{time}</span>}
      {title}
    </div>
  );
});

/** Shared skeleton for the modern themes ('clean' | 'minimal' | 'vivid'):
 * month (or month-range) header, quiet corner day numbers with a solid badge
 * on today only, an accent ring on the today cell, weekend shading, bold
 * "MMM d" labels under an accent hairline where a grid crosses into
 * a new month, stitched multi-day pills, and a chip-styled overflow row. The
 * theme only swaps the pill treatment (GridPill); gridEventStyle /
 * gridEventPillBackground do not apply here. data-grid-theme carries the
 * active theme for tests. */
function GridModernView({ events, config, style, today, now, accentColor, t, locale, eventStyle, theme, grid, dayNotes }: GridSkeletonProps & { theme: Exclude<CalendarGridTheme, 'banner'> }) {
  const openDay = useDaySheetOpener();
  const showWeekNumbers = (config.showWeekNumbers ?? false) && grid.kind !== 'rolling';
  const maxPerCell = clampGridMaxEventsPerCell(config.gridMaxEventsPerCell, config.viewMode);
  const dayLabelScale = clampGridDayLabelScale(config.gridDayLabelScale);
  const gridTemplate = gridTemplateFor(config);
  const { textColor, backgroundColor: moduleBackground } = style;
  // A day rule's automatic tint is stronger on a dark card than a light one.
  const isDark = cardIsDark(style);

  // Loop-invariant colors, hoisted like the banner view's (up to 84 cells
  // re-render on every minute tick).
  const todayBadgeText = pickPillTextColor(accentColor);
  const todayCellTint = withAlpha(accentColor, 0.14);
  const todayRing = `inset 0 0 0 1.5px ${accentColor}`;
  const monthRule = `inset 0 2px 0 ${withAlpha(accentColor, 0.75)}`;

  const { weeks } = grid;
  const eventsByDay = useGridEventsByDay(weeks, events, eventStyle.timezone);
  // What a cell has room to list: its row, less its top padding and the day row
  // (1.4em at the day-label scale, then 0.1em). An all-day pill is a plain
  // block one cell line tall; a timed one is its 0.7em title.
  const [weeksRef, { rowHeight, fontSize }] = useWeekRowHeight(weeks.length);
  const room = rowHeight > 0 ? Math.max(1, rowHeight - CELL_TOP_PAD_PX - (1.4 * dayLabelScale + 0.1) * fontSize) : 0;
  const timedPill = PILL_LINE_EM * fontSize + PILL_PAD_PX;
  const allDayPill = BLOCK_PILL_LINE_EM * fontSize + PILL_PAD_PX;
  const listIn = (dayEvents: CalendarEvent[], noteCount: number) => gridCellRows({
    heights: dayEvents.map((ev) => (isAllDayEvent(ev) ? allDayPill : timedPill)),
    room, moreHeight: 0.9 * fontSize, gap: PILL_GAP_PX, max: maxPerCell,
    notes: noteCount, noteHeight: noteHeightAt(fontSize), dotHeight: dotHeightAt(fontSize),
  });

  const plans = useWeekPlans({ weeks, eventsByDay, dayNotes, config, room, fontSize, moreHeight: 0.9 * fontSize, today, eventStyle });
  const look = { look: theme, textColor, moduleBackground, accentColor, eventStyle, locale };

  return (
    <div data-grid-theme={theme} className={`flex flex-col h-full ${GRID_GAP}`}>
      <GridTitle>{grid.title}</GridTitle>
      <DayOfWeekHeaderRow dates={weeks[0]} config={config} locale={locale} today={today} accentColor={accentColor} />
      {/* min-h-0 on the weeks and each row, as in the banner grid. */}
      <div ref={weeksRef} className={`flex flex-col ${GRID_GAP} flex-1 min-h-0`}>
        {weeks.map((week, wi) => (
          <div key={wi} className={`relative grid ${GRID_GAP} flex-1 min-h-0`} style={{ gridTemplateColumns: gridTemplate, gridTemplateRows: 'minmax(0, 1fr)' }}>
            {showWeekNumbers && <WeekNumberCell date={week[0]} config={config} />}
            {week.map((date, di) => {
              const isToday = isSameDay(date, today);
              const isMuted = grid.isMuted(date, isToday);
              const marksMonthStart = grid.marksMonthStart(date);
              const isWeekend = isWeekendDay(date);
              const dayEvents = eventsByDay.get(date.getTime()) ?? [];
              const notes = dayNotesFor(dayNotes, date);
              const listed = listIn(dayEvents, notes.length);
              const shown = listed.events.kind === 'pills' ? keepInCell(dayEvents, listed.events.shown, eventStyle.rank) : [];
              const overflow = listed.more;
              const hasBirthday = dayEvents.some((ev) => ev.kind === 'birthday');
              const cellShadow = [isToday ? todayRing : null, marksMonthStart ? monthRule : null]
                .filter(Boolean).join(', ');

              const decor = dayDecorFor(config, date, dayEvents, { today, now, timezone: eventStyle.timezone, isDark });
              // A day with only a note opens too: the cell cuts it to one line.
              const dayTap = openDayProps(openDay, date, dayEvents, t, locale, notes.length > 0);
              const cellTap = openDayCellProps(openDay, date, dayEvents, notes.length > 0);

              return (
                <div
                  key={date.toISOString()}
                  {...cellTap}
                  className={`flex flex-col p-0.5 overflow-hidden rounded${cellTap ? ' cursor-pointer' : ''}`}
                  style={mergeCellDecor({
                    // The card's ink, so a light card shades its cells darker instead of losing them.
                    background: isToday ? todayCellTint : ink(isWeekend ? 0.065 : 0.045),
                    ...(cellShadow ? { boxShadow: cellShadow } : {}),
                  }, decor)}
                >
                  {decor.backgroundImage != null && <DayArtLayer decor={decor} />}
                  {/* The row is a bare div with no font-size of its own, so
                      its 1.4em resolves against the cell and has to be scaled
                      by hand to keep making room for the digits. The badge
                      below sizes its circle in its OWN em, which the scaled
                      font-size already grew: scaling that too would balloon
                      the circle out of the cell. */}
                  <div {...dayTap} role={dayTap ? 'button' : undefined} className={`flex items-center shrink-0${dayTap ? ' cursor-pointer' : ''}`} style={{ height: scaledEm(1.4, dayLabelScale), padding: '0 0.15em', marginBottom: '0.1em' }}>
                    {isToday ? (
                      <span
                        className="inline-flex items-center justify-center rounded-full font-bold tabular-nums leading-none"
                        style={{ minWidth: '1.4em', height: '1.4em', padding: '0 0.3em', fontSize: scaledEm(0.65, dayLabelScale), backgroundColor: accentColor, color: todayBadgeText }}
                      >
                        {formatDateSync(date, 'd', { locale })}
                      </span>
                    ) : (
                      <span
                        className="leading-none tabular-nums"
                        style={{
                          fontSize: scaledEm(0.65, dayLabelScale),
                          fontWeight: marksMonthStart ? 700 : 400,
                          // Muted wins: a month boundary that has already
                          // passed still reads as one, just not loudly.
                          opacity: isMuted ? TEXT_OPACITY.dim : marksMonthStart ? TEXT_OPACITY.primary : TEXT_OPACITY.secondary,
                        }}
                      >
                        {formatDateSync(date, marksMonthStart ? dayMonthPattern(locale, 'short') : 'd', { locale })}
                      </span>
                    )}
                    {hasBirthday && <span aria-hidden="true" className="shrink-0" style={{ fontSize: scaledEm(0.6, dayLabelScale), marginLeft: '0.2em' }}>🎂</span>}
                    <DayBadges badges={decor.badges} style={{ fontSize: scaledEm(0.65, dayLabelScale), marginLeft: '0.25em' }} />
                  </div>
                  {plans ? (
                    <div className="flex flex-col min-h-0" style={isMuted ? { opacity: TEXT_OPACITY.dim } : undefined}>
                      <BarCellRows
                        plan={plans[wi].cells[di]} date={date} events={dayEvents} notes={notes} noteStyle={GRID_NOTE_STYLE} accentColor={accentColor}
                        more={{ ...modernMore, accentColor, textColor, moduleBackground, t, locale }}
                        renderEvent={(ev) => (isAllDayEvent(ev)
                          ? <GridBar {...look} event={ev} />
                          : <div style={{ opacity: ev.opacity }}><GridPill event={ev} date={date} theme={theme} textColor={textColor} moduleBackground={moduleBackground} accentColor={accentColor} eventStyle={eventStyle} t={t} locale={locale} /></div>)}
                      />
                    </div>
                  ) : <DayNoteLines notes={notes.slice(0, listed.notes)} tone="module" style={isMuted ? { ...GRID_NOTE_STYLE, opacity: TEXT_OPACITY.dim } : GRID_NOTE_STYLE} />}
                  {!plans && <div className="flex flex-col gap-px overflow-hidden" style={isMuted ? { opacity: TEXT_OPACITY.dim } : undefined}>
                    {shown.map((ev) => {
                      const pill = <GridPill key={ev.id} event={ev} date={date} theme={theme} textColor={textColor} moduleBackground={moduleBackground} accentColor={accentColor} eventStyle={eventStyle} t={t} locale={locale} />;
                      return ev.opacity == null ? pill : <div key={ev.id} style={{ opacity: ev.opacity }}>{pill}</div>;
                    })}
                    {overflow > 0 && (
                      <MoreCount
                        date={date} events={dayEvents} count={overflow} {...modernMore}
                        accentColor={accentColor} textColor={textColor} moduleBackground={moduleBackground} t={t} locale={locale}
                      />
                    )}
                    {listed.events.kind === 'dots' && <DayDots events={dayEvents} accentColor={accentColor} />}
                  </div>}
                </div>
              );
            })}
            {plans && (
              <WeekBarsLayer
                {...look} plan={plans[wi]} columns={gridTemplate} columnOffset={showWeekNumbers ? 1 : 0}
                top={`calc(${1.4 * dayLabelScale + 0.1}em + ${CELL_TOP_PAD_PX}px)`}
                fades={week.map((date) => (grid.isMuted(date, isSameDay(date, today)) ? TEXT_OPACITY.dim : undefined))}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
