'use client';

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { keepMostWanted, wantedFirst } from '@/lib/calendar-order';
import { isSameDay } from 'date-fns';
import { dayMonthPattern, formatDateSync, useFormattingLocale, useTranslate } from '@/i18n';
import { birthdayAge, eventsForDay, formatEventTimeCompact, gridPillTimeLabel, isAllDayEvent, parseEventWallTime } from '@/lib/calendar-utils';
import { barOpacity, planWeek, type BarCellPlan, type WeekPlan } from '@/lib/calendar-week-bars';
import { DEFAULT_EVENT_COLOR } from '@/lib/calendar-color';
import { eventOwner, type EventOwner } from '@/lib/calendar-people';
import { EventMarker, TagPrefix } from '../shared/EventMarker';
import { eventBg, eventSurface } from '@/lib/calendar-event-surface';
import { eventGlyph, eventOpacity, mergeCellDecor } from '@/lib/calendar-rules';
import type { DayDecor } from '@/lib/calendar-rules';
import { DayArtLayer } from '../shared/DayArtLayer';
import { DayBadges } from '../shared/DayBadges';
import { DayNoteLines } from '../shared/DayNoteLine';
import { WeekBarPill } from '../shared/WeekBarPill';
import { dayNotesFor } from '@/lib/day-notes';
import Glyph from '@/components/ui/Glyph';
import { clampStyle, dayCellFill, dayDecorFor, resolveTodayHighlight } from './view-support';
import { openDayCellProps, openDayProps, useDaySheetOpener } from '../shared/useDaySheet';
import type { CalendarScale, CalendarViewProps } from './view-support';
import type { FullscreenCalendarConfig, TimeFormat } from '@/types/config';
import { WallButton } from '../shared/WallButton';

/**
 * The day cell the fullscreen day-grids share (month, rolling weeks):
 * `GridDayCell` is the cell itself (borders, fills, the today edge, the
 * birthday tint, day art) and `GridCellBody` what is in it (the day-number
 * row, notes, all-day bars, birthday rows, timed pills and the overflow
 * count). What each grid still decides for a cell: its pill budget
 * (`maxEvents`), how faded it is (`opacity`: the month grid has days outside
 * its month), whether the day is a weekend (by column in the month grid, by
 * date in the rolling one) and `showMonthName` (rolling grids cross months
 * mid-row, so their 1sts render "MMM d").
 */

/**
 * A day note in a day-grid cell: one line at 0.9 of the cell's type with
 * 0.15 of it as padding above and below, then a small gap. Bigger than the
 * event titles on purpose: it is the thing to notice from across the room.
 */
const GRID_NOTE_FONT = 0.9;

/** The height a day's notes take from a cell's pill budget, px (one line each). */
export function gridNotesHeight(count: number, fontSize: number, scale: CalendarScale): number {
  return count * (fontSize * GRID_NOTE_FONT * 1.3 + fontSize * 0.3 + scale.bu * 0.28);
}

const gridNoteStyle = (fontSize: number, scale: CalendarScale): React.CSSProperties =>
  ({ fontSize: fontSize * GRID_NOTE_FONT, padding: `${fontSize * 0.15}px ${fontSize * 0.385}px`, marginBottom: scale.bu * 0.28 });

/**
 * How many pills a day cell has room for when the grid picks the number
 * itself: the row's height (measured, or the estimate from the module's
 * height before the first measurement) less the day-number row and the day's
 * notes, in pill heights. A wrapped title can take two lines, so it is
 * budgeted double. Never fewer than two.
 */
export function autoMaxEvents(opts: {
  /** Measured height of the grid, 0 before the first measurement. */
  containerH: number;
  rows: number;
  fontSize: number;
  noteHeight: number;
  wrapTitles: boolean;
  scale: CalendarScale;
}): number {
  const { containerH, rows, fontSize, noteHeight, wrapTitles, scale } = opts;
  const approxCellHeight = (containerH > 0 ? containerH : scale.height - scale.bu * 7) / rows;
  const pillHeight = fontSize * (wrapTitles ? 2.0 : 1.0);
  return Math.max(2, Math.floor((approxCellHeight - fontSize * 2 - noteHeight) / pillHeight));
}

/**
 * "+N more" as the button that opens the day: a pill in the accent's tint,
 * shared by the day grids and the family grid. A block as wide as its words,
 * not an inline box, so it adds no line box of its own above the pill.
 */
export function moreButtonStyle(fontSize: number, scale: CalendarScale): React.CSSProperties {
  return {
    display: 'flex',
    width: 'fit-content',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: 1,
    padding: `0 ${scale.bu * 0.45}px`,
    border: 'none',
    borderRadius: 999,
    background: 'var(--cal-accent-bg)',
    color: 'var(--cal-accent)',
    fontFamily: 'inherit',
    fontSize,
    fontWeight: 700,
    lineHeight: MORE_LINE_HEIGHT,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
  };
}

/** "+N more" with taps off: a quiet count. */
function plainMoreStyle(fontSize: number, scale: CalendarScale): React.CSSProperties {
  return { fontSize: fontSize * 0.5, fontWeight: 600, color: 'var(--cal-text-tertiary)', padding: `0 ${scale.bu * 0.2}px` };
}

/** The "+N more" pill's type, as a share of the cell's, and its line height: the room to keep for it. */
const MORE_FONT = 0.55;
const MORE_LINE_HEIGHT = 1.5;

/** The blank strip under an element's last line of words, which may run past an edge without a word being cut. */
function blankBelow(el: HTMLElement): number {
  const { paddingBottom, lineHeight, fontSize } = getComputedStyle(el);
  const leading = (parseFloat(lineHeight) - parseFloat(fontSize) * 1.2) / 2;
  return (parseFloat(paddingBottom) || 0) + (leading > 0 ? leading : 0);
}

/** The top line of a day cell: the number, its badges, and the count when no line under it has room for one. */
function DayNumberRow({ ref, day, isToday, marksMonthStart, hasBirthday, decor, dayTap, moreOnTop, height, fontSize, scale }: {
  ref?: React.Ref<HTMLDivElement>;
  day: Date;
  /** Today, with its marker on. */
  isToday: boolean;
  marksMonthStart: boolean;
  hasBirthday: boolean;
  decor: DayDecor;
  dayTap: ReturnType<typeof openDayProps>;
  /** What the count says; 0 draws none. */
  moreOnTop: number;
  /** Set where every cell's rows have to start on the same line. */
  height?: number;
  fontSize: number;
  scale: CalendarScale;
}) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  return (
    <div
      ref={ref}
      {...dayTap}
      role={dayTap ? 'button' : undefined}
      className="flex items-center"
      style={{ gap: scale.bu * 0.15, marginBottom: scale.bu * 0.15, cursor: dayTap ? 'pointer' : undefined, ...(height == null ? {} : { height }) }}
    >
      {isToday ? (
        <span className="fsc-today-pulse" style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: fontSize * 1.5,
          height: fontSize * 1.5,
          borderRadius: '50%',
          background: 'var(--cal-accent)',
          color: 'var(--cal-on-accent, #fff)',
          fontSize: fontSize * 0.8,
          fontWeight: 600,
        }}>
          {formatDateSync(day, 'd', { locale })}
        </span>
      ) : (
        <span style={{
          fontSize: fontSize * 0.85,
          fontWeight: 600,
          color: 'var(--cal-text-primary)',
        }}>
          {marksMonthStart ? formatDateSync(day, dayMonthPattern(locale, 'short'), { locale }) : formatDateSync(day, 'd', { locale })}
        </span>
      )}
      {hasBirthday && <span aria-hidden="true" style={{ fontSize: fontSize * 0.7 }}>🎂</span>}
      <DayBadges badges={decor.badges} style={{ fontSize: fontSize * 0.8 }} />
      {/* No row of its own to give: beside the number, whose tap opens the day already. */}
      {moreOnTop > 0 && (
        <span
          data-testid="day-more-on-top"
          style={{
            ...(dayTap ? moreButtonStyle(fontSize * MORE_FONT, scale) : plainMoreStyle(fontSize, scale)),
            marginTop: 0, marginLeft: 'auto', alignSelf: 'center', flexShrink: 0, whiteSpace: 'nowrap',
          }}
        >
          {t('fullscreen-calendar.moreCount', { count: moreOnTop })}
        </span>
      )}
    </div>
  );
}

/** What a cell's rows are drawn from, beside the event itself. */
interface EventRowProps {
  ev: CalendarViewProps['events'][number];
  day: Date;
  fontSize: number;
  scale: CalendarScale;
  owners?: ReadonlyMap<string, EventOwner>;
  timezone?: string;
  timeFormat: TimeFormat;
  showTimes: boolean;
  wrapTitles: boolean;
}

function BirthdayRow({ ev, day, fontSize, scale, wrapTitles }: EventRowProps) {
  const t = useTranslate('modules');
  const color = ev.calendarColor ?? '#EC4899';
  const age = birthdayAge(ev.birthYear, day.getFullYear());
  const label = age != null
    ? t('fullscreen-calendar.birthdayAgeShort', { age })
    : t('fullscreen-calendar.birthdayShort');
  return (
    <div className="fsc-event-block" data-event-id={ev.id} style={{
      display: 'flex',
      alignItems: 'center',
      gap: scale.bu * 0.2,
      padding: `${scale.bu * 0.05}px ${scale.bu * 0.2}px`,
      marginBottom: 1,
      overflow: 'hidden',
      opacity: eventOpacity(ev, 1),
    }}>
      <span aria-hidden="true" style={{ fontSize: fontSize * 0.55, flexShrink: 0 }}><Glyph value={eventGlyph(ev)} /></span>
      <span style={{
        fontSize: fontSize * 0.55,
        fontWeight: 700,
        color,
        ...clampStyle(wrapTitles),
      }}>
        {ev.title} {label}
      </span>
    </div>
  );
}

function TimedPill({ ev, day, fontSize, scale, owners, timezone, timeFormat, showTimes, wrapTitles }: EventRowProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const color = ev.calendarColor ?? DEFAULT_EVENT_COLOR;
  const glyph = eventGlyph(ev);
  const owner = eventOwner(ev, owners);
  // The start on the day it starts, nothing on the days between,
  // "Until" on the day it ends: the small grids' rule.
  const time = showTimes
    ? gridPillTimeLabel(
      parseEventWallTime(ev.start, timezone), parseEventWallTime(ev.end, timezone), day,
      (at) => formatEventTimeCompact(at, timeFormat, locale), t,
    )
    : null;
  return (
    <div className="fsc-event-block" data-event-id={ev.id} style={{
      display: 'flex',
      alignItems: 'center',
      gap: scale.bu * 0.2,
      padding: `${scale.bu * 0.05}px ${scale.bu * 0.2}px`,
      marginBottom: 1,
      overflow: 'hidden',
      ...eventSurface(color, scale, 'pill', { radius: 3 }),
      opacity: eventOpacity(ev, 1),
    }}>
      {glyph ? (
        <span aria-hidden="true" style={{ fontSize: fontSize * 0.5, lineHeight: 1, flexShrink: 0 }}><Glyph value={glyph} /></span>
      ) : owner || scale.eventStyle === 'wash' ? (
        // The source-color dot is the only calendar marker a bare
        // `wash` pill has. Under the other styles the surface itself
        // carries the color (a fill or a rule), and a dot would vanish
        // into it or double it up. A name tag is drawn under every
        // style: the surface says which calendar, the tag says who.
        <EventMarker owner={owner} color={color} size={fontSize * 0.35} tagSize={fontSize * 0.8} />
      ) : null}
      {time && (
        <span data-pill-time="" style={{
          fontSize: fontSize * 0.5,
          fontWeight: 600,
          color: 'var(--cal-text-secondary)',
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}>
          {time}
        </span>
      )}
      <span style={{
        fontSize: fontSize * 0.55,
        fontWeight: 500,
        color: 'var(--cal-text-primary)',
        ...clampStyle(wrapTitles),
      }}>
        {ev.title}
      </span>
    </div>
  );
}

export interface GridCellBodyProps {
  day: Date;
  /** The family's notes for this day, one line each under the day number. */
  notes?: readonly string[];
  dayEvents: CalendarViewProps['events'];
  /** Total pill budget for the cell; all-day and birthday rows count against it. */
  maxEvents: number;
  /** Render "MMM d" on the 1st of a month (rolling grids only). */
  showMonthName?: boolean;
  fontSize: number;
  scale: CalendarScale;
  config: FullscreenCalendarConfig;
  today: Date;
  /** Per-day rules decor for this cell; the caller needs it for the wrapper too. */
  decor: DayDecor;
  /** Name tags (see CalendarViewProps.owners). */
  owners?: ReadonlyMap<string, EventOwner>;
  /** For the pills' start times (`gridShowTimes`). */
  timezone?: string;
  timeFormat: TimeFormat;
  /**
   * The household's calendar order (`calendarRanker`): which timed events
   * keep a row when the cell is full. Absent, the earliest keep theirs.
   */
  rank?: (sourceId: string | undefined) => number;
}

function GridCellBody({ day, notes, dayEvents, maxEvents, showMonthName = false, fontSize, scale, config, today, decor, owners, timezone, timeFormat, rank }: GridCellBodyProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const wrapTitles = config.wrapEventTitles === true;
  const showTimes = config.gridShowTimes === true;
  const { showTodayMarker } = resolveTodayHighlight(config);
  const isToday = isSameDay(day, today);
  const marksMonthStart = showMonthName && day.getDate() === 1;

  const allDayEvs = dayEvents.filter(ev => ev.allDay && ev.kind !== 'birthday');
  const birthdayEvs = dayEvents.filter(ev => ev.kind === 'birthday');
  const timedEvs = dayEvents.filter(ev => !ev.allDay);
  const hasBirthday = birthdayEvs.length > 0;
  // What the cell would draw with all the room it wants: every note, all-day
  // bar and birthday, and timed events up to the budget.
  const noteCount = notes?.length ?? 0;
  const timedPlanned = Math.min(timedEvs.length, Math.max(1, maxEvents - allDayEvs.length - birthdayEvs.length));
  const planned = noteCount + allDayEvs.length + birthdayEvs.length + timedPlanned;
  const everything = noteCount + dayEvents.length;
  // The budget is an estimate; the cell is measured. Rows that would run past
  // its bottom edge are given up from the last one, and everything left out,
  // a bar or a note as much as an event, is counted in "+N more", which needs
  // a line of its own. When not even one row fits above that line, the count
  // moves up beside the day number and the rows keep the space. `fitKey` is
  // everything in the cell the fit depends on: when it changes, it starts from
  // the plan, and so it does when the cell is taller than it was fitted to.
  const fitKey = [
    maxEvents, fontSize, scale.width, scale.height, wrapTitles, showTimes,
    ...(notes ?? []), ...dayEvents.map((ev) => `${ev.id} ${ev.title}`),
  ].join('|');
  const [fit, setFit] = useState({ key: fitKey, rows: Infinity, countOnTop: false, height: 0 });
  const fitted = fit.key === fitKey ? fit : { rows: Infinity, countOnTop: false, height: 0 };
  const drawn = Math.min(planned, fitted.rows);
  const overflow = everything - drawn;
  const countOnTop = overflow > 0 && fitted.countOnTop;
  const numberRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLElement | null>(null);
  // Every render, not only when `fitKey` changes: a legend coming or going
  // under the grid changes the cells' height without anything in them changing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const cell = numberRef.current?.closest<HTMLElement>('[role="gridcell"]');
    if (!cell) return;
    const height = cell.clientHeight;
    // Rows were given up in a shorter cell than this: start over from the plan.
    // Only a cell taller than the one last fitted to does this, so it settles.
    if (fitted.rows !== Infinity && height > fitted.height) {
      setFit({ key: fitKey, rows: Infinity, countOnTop: false, height });
      return;
    }
    if (drawn === 0) return;
    // Offsets are whole pixels, so a row may read one past the edge it sits on.
    const limit = height + 1;
    const bottomOf = (el: HTMLElement) => el.offsetTop + el.offsetHeight;
    const rows = Array.from(cell.querySelectorAll<HTMLElement>('[data-day-note], [data-event-id]'));
    const more = countOnTop ? null : moreRef.current;
    const last = more ?? rows[rows.length - 1];
    const readTo = (el: HTMLElement) => bottomOf(el) - blankBelow(el);
    if (!last || readTo(last) <= limit) return;
    const moreHeight = more ? more.offsetHeight - blankBelow(more) + 1 : fontSize * MORE_FONT * (MORE_LINE_HEIGHT + 1.2) / 2 + 1;
    // At least one row fewer each time the count is under the rows, so this always settles.
    const under = countOnTop ? 0 : Math.min(rows.filter((row) => bottomOf(row) <= limit - moreHeight).length, more ? drawn - 1 : drawn);
    setFit(under > 0
      ? { key: fitKey, rows: under, countOnTop: false, height }
      : { key: fitKey, rows: Math.min(rows.filter((row) => readTo(row) <= limit).length, countOnTop ? drawn - 1 : drawn), countOnTop: true, height });
  });
  // The rows that stay, in the order they are drawn: notes, all-day bars,
  // birthdays, then timed events. Within a kind the household's calendar
  // order decides which are kept.
  let left = drawn;
  const take = (of: number) => { const n = Math.min(left, of); left -= n; return n; };
  const shownNotes = notes?.slice(0, take(noteCount)) ?? [];
  const keep = (evs: CalendarViewProps['events']) => keepMostWanted(evs, take(evs.length), wantedFirst(evs, rank, (ev) => ev.sourceId));
  const shownAllDay = keep(allDayEvs);
  const shownBirthdays = keep(birthdayEvs);
  const shownTimed = keep(timedEvs);
  // With taps on, the day number row and "+N more" open the whole day: the
  // cell's buttons. The cell around this makes the rest of it open the day
  // for a finger (openDayCellProps). A day with only a note opens too.
  const dayTap = openDayProps(useDaySheetOpener(), day, dayEvents, t, locale, (notes?.length ?? 0) > 0);
  const look = { day, fontSize, scale, owners, timezone, timeFormat, showTimes, wrapTitles };

  return (
    <>
      <DayNumberRow
        ref={numberRef} day={day} isToday={isToday && showTodayMarker} marksMonthStart={marksMonthStart} hasBirthday={hasBirthday}
        decor={decor} dayTap={dayTap} moreOnTop={countOnTop ? overflow : 0} fontSize={fontSize} scale={scale}
      />

      {shownNotes.length > 0 && (
        <DayNoteLines
          notes={shownNotes}
          tone="fullscreen"
          style={gridNoteStyle(fontSize, scale)}
        />
      )}

      {/* All-day span bars */}
      {shownAllDay.map(ev => {
        const color = ev.calendarColor ?? DEFAULT_EVENT_COLOR;
        const glyph = eventGlyph(ev);
        const owner = eventOwner(ev, owners);
        return (
          <div key={ev.id} className="fsc-event-block" data-event-id={ev.id} style={{
            fontSize: fontSize * 0.55,
            fontWeight: 600,
            color: '#fff',
            padding: `${scale.bu * 0.05}px ${scale.bu * 0.3}px`,
            borderRadius: 2,
            background: color,
            marginBottom: 1,
            opacity: ev.opacity,
            ...clampStyle(wrapTitles),
          }}>
            <TagPrefix glyph={glyph} owner={owner} color={color} />{ev.title}
          </div>
        );
      })}

      {/* Birthdays: bold name-first text, no bar/dot */}
      {shownBirthdays.map((ev) => <BirthdayRow key={ev.id} ev={ev} {...look} />)}

      {/* Event pills */}
      {shownTimed.map((ev) => <TimedPill key={ev.id} ev={ev} {...look} />)}

      {/* Overflow: a pill in the accent when it opens the day */}
      {overflow > 0 && !countOnTop && (dayTap ? (
        // At the event titles' size, as the mockup draws it: the line it
        // replaces was a quiet footnote, the pill is something to tap.
        <WallButton {...dayTap} ref={(el) => { moreRef.current = el; }} style={moreButtonStyle(fontSize * MORE_FONT, scale)}>
          {t('fullscreen-calendar.moreCount', { count: overflow })}
        </WallButton>
      ) : (
        <div ref={(el) => { moreRef.current = el; }} style={plainMoreStyle(fontSize, scale)}>
          {t('fullscreen-calendar.moreCount', { count: overflow })}
        </div>
      ))}
    </>
  );
}

/** An event line in the grids that draw long bars: its type at a 1.5 line height and the pills' padding. */
const barLineHeight = (fontSize: number, scale: CalendarScale) => fontSize * 0.55 * 1.5 + scale.bu * 0.1;
/** The day-number row there: as tall as today's circle in every cell, so the lines start level. */
const barHeadHeight = (fontSize: number) => fontSize * 1.5;
const BAR_GAP_PX = 1;
const cellPad = (scale: CalendarScale) => scale.bu * 0.3;

export interface GridBars {
  weeks: WeekPlan<CalendarViewProps['events'][number]>[];
  /** The plan for the cell at this place in the grid. */
  cell: (index: number) => BarCellPlan<CalendarViewProps['events'][number]>;
}

/**
 * The grid's weeks laid out with one long bar per event over several days, or
 * null while they are drawn on each day (`multiDayEvents`). Rows are all one
 * line tall here, so the room is worked out and nothing is measured after.
 */
export function useGridBars({ cells, events, dayNotes, config, scale, fontSize, containerH, max = Infinity, today, timezone, rank }: {
  /** Every day of the grid, whole weeks. */
  cells: readonly Date[];
  events: CalendarViewProps['events'];
  dayNotes: CalendarViewProps['dayNotes'];
  config: FullscreenCalendarConfig;
  scale: CalendarScale;
  fontSize: number;
  /** Measured height of the grid, 0 before the first measurement. */
  containerH: number;
  /** The family's own number of events a day, where the view has one. */
  max?: number;
  today: Date;
  timezone?: string;
  rank?: (sourceId: string | undefined) => number;
}): GridBars | null {
  const on = config.multiDayEvents === 'bars';
  return useMemo(() => {
    if (!on) return null;
    const rows = cells.length / 7;
    const cellHeight = (containerH > 0 ? containerH : scale.height - scale.bu * 7) / rows;
    const metrics = {
      // Under the padding, the number row and the gap below it, less the cell's bottom border.
      room: Math.max(1, cellHeight - cellPad(scale) - barHeadHeight(fontSize) - scale.bu * 0.15 - 1),
      line: barLineHeight(fontSize, scale),
      gap: BAR_GAP_PX,
      moreHeight: fontSize * MORE_FONT * MORE_LINE_HEIGHT + 1,
      noteHeight: gridNotesHeight(1, fontSize, scale),
      dotHeight: 0,
    };
    const weeks = Array.from({ length: rows }, (_, w) => {
      const days = cells.slice(w * 7, w * 7 + 7);
      return planWeek({
        days,
        eventsByDay: days.map((day) => {
          const own = eventsForDay(events, day, timezone);
          // All-day events, birthdays, then timed ones, as the cells without bars list them.
          const order = (ev: (typeof own)[number]) => (ev.kind === 'birthday' ? 1 : isAllDayEvent(ev) ? 0 : 2);
          return [0, 1, 2].flatMap((kind) => own.filter((ev) => order(ev) === kind));
        }),
        notesByDay: days.map((day) => dayNotesFor(dayNotes, day).length),
        metrics, max, today, timezone, rank,
      });
    });
    return { weeks, cell: (index) => weeks[Math.floor(index / 7)].cells[index % 7] };
  }, [on, cells, events, dayNotes, scale, fontSize, containerH, max, today, timezone, rank]);
}

/** An all-day event, or a week's stretch of one over several days: solid in its calendar's colour. */
function GridBar({ ev, before = false, after = false, inset, opacity, fontSize, scale, owners, timezone, timeFormat, showTimes, style }: Omit<EventRowProps, 'day' | 'wrapTitles'> & {
  before?: boolean;
  after?: boolean;
  inset?: number;
  opacity?: number | string;
  style?: React.CSSProperties;
}) {
  const locale = useFormattingLocale();
  const color = ev.calendarColor ?? DEFAULT_EVENT_COLOR;
  const glyph = eventGlyph(ev);
  const owner = glyph ? undefined : eventOwner(ev, owners);
  return (
    <WeekBarPill
      eventId={ev.id}
      title={ev.title}
      before={before}
      after={after}
      height={`${barLineHeight(fontSize, scale)}px`}
      inset={inset}
      padding={scale.bu * 0.3}
      radius={3}
      background={color}
      color="#fff"
      opacity={opacity ?? ev.opacity}
      fontSize={fontSize * 0.55}
      fontWeight={600}
      className="fsc-event-block"
      style={style}
      lead={(
        <>
          {glyph
            ? <span aria-hidden="true" style={{ fontSize: fontSize * 0.5, lineHeight: 1, flexShrink: 0 }}><Glyph value={glyph} /></span>
            : owner && <EventMarker owner={owner} color={color} size={fontSize * 0.35} tagSize={fontSize * 0.8} />}
          {showTimes && !before && !isAllDayEvent(ev) && (
            <span data-pill-time="" style={{ fontSize: fontSize * 0.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums', flexShrink: 0, opacity: 0.85 }}>
              {formatEventTimeCompact(parseEventWallTime(ev.start, timezone), timeFormat, locale)}
            </span>
          )}
        </>
      )}
    />
  );
}

/**
 * Every bar of the grid, laid over its cells on the same columns and rows.
 * Only the bars take a tap; the rest falls through to the cells. Goes last
 * inside the grid, which must be `position: relative`.
 */
export function GridBarsLayer({ bars, columns, columnOffset = 0, fades, config, fontSize, scale, owners, timezone, timeFormat }: {
  bars: GridBars;
  columns: string;
  /** 1 with a week-number column in front. */
  columnOffset?: number;
  /** Each cell's fade; undefined at full strength. */
  fades: readonly (number | string | undefined)[];
  config: FullscreenCalendarConfig;
} & Pick<EventRowProps, 'fontSize' | 'scale' | 'owners' | 'timezone' | 'timeFormat'>) {
  const first = cellPad(scale) + barHeadHeight(fontSize) + scale.bu * 0.15;
  const line = barLineHeight(fontSize, scale) + BAR_GAP_PX;
  return (
    <div style={{
      position: 'absolute', top: 0, right: 0, bottom: 0, left: 0,
      display: 'grid',
      gridTemplateColumns: columns,
      gridTemplateRows: `repeat(${bars.weeks.length}, minmax(0, 1fr))`,
      pointerEvents: 'none',
    }}>
      {bars.weeks.flatMap((week, w) => week.bars.map((bar) => {
        const fade = barOpacity(bar, fades.slice(w * 7, w * 7 + 7));
        return (
          // The cell's fade and the event's own multiply, as they do inside a cell.
          <div key={`${w}-${bar.event.id}`} style={{
            gridRow: w + 1,
            gridColumn: `${bar.from + 1 + columnOffset} / ${bar.to + 2 + columnOffset}`,
            alignSelf: 'start',
            minWidth: 0,
            marginTop: first + bar.lane * line,
            opacity: fade,
            pointerEvents: 'auto',
          }}>
            <GridBar
              ev={bar.event} before={bar.before} after={bar.after} inset={cellPad(scale)}
              fontSize={fontSize} scale={scale} owners={owners} timezone={timezone} timeFormat={timeFormat} showTimes={config.gridShowTimes === true}
            />
          </div>
        );
      }))}
    </div>
  );
}

/** What a cell draws around the bars that cross it: its own events on the lines they leave free, its notes, then the rest. */
function GridBarsCellBody({ plan, day, notes, dayEvents, showMonthName = false, fontSize, scale, config, today, decor, owners, timezone, timeFormat }: Omit<GridCellBodyProps, 'maxEvents' | 'rank'> & { plan: BarCellPlan<CalendarViewProps['events'][number]> }) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const { showTodayMarker } = resolveTodayHighlight(config);
  const dayTap = openDayProps(useDaySheetOpener(), day, dayEvents, t, locale, (notes?.length ?? 0) > 0);
  const look = { fontSize, scale, owners, timezone, timeFormat, showTimes: config.gridShowTimes === true };
  const row = (ev: CalendarViewProps['events'][number] | null, key: string) => (
    <div key={key} style={{ height: barLineHeight(fontSize, scale), marginBottom: BAR_GAP_PX, overflow: 'hidden' }}>
      {ev && (ev.kind === 'birthday' ? <BirthdayRow ev={ev} day={day} wrapTitles={false} {...look} />
        : isAllDayEvent(ev) ? <GridBar ev={ev} {...look} />
          : <TimedPill ev={ev} day={day} wrapTitles={false} {...look} />)}
    </div>
  );
  return (
    <>
      <DayNumberRow
        day={day} isToday={isSameDay(day, today) && showTodayMarker} marksMonthStart={showMonthName && day.getDate() === 1}
        hasBirthday={dayEvents.some((ev) => ev.kind === 'birthday')} decor={decor} dayTap={dayTap}
        moreOnTop={plan.moreFits ? 0 : plan.more} height={barHeadHeight(fontSize)} fontSize={fontSize} scale={scale}
      />
      {plan.lines.map((ev, lane) => row(ev, ev?.id ?? `lane-${lane}`))}
      {plan.notes > 0 && (
        <DayNoteLines
          notes={notes?.slice(0, plan.notes) ?? []}
          tone="fullscreen"
          style={gridNoteStyle(fontSize, scale)}
        />
      )}
      {plan.below.map((ev) => row(ev, ev.id))}
      {plan.more > 0 && plan.moreFits && (dayTap ? (
        <WallButton {...dayTap} style={moreButtonStyle(fontSize * MORE_FONT, scale)}>
          {t('fullscreen-calendar.moreCount', { count: plan.more })}
        </WallButton>
      ) : (
        <div style={plainMoreStyle(fontSize, scale)}>{t('fullscreen-calendar.moreCount', { count: plan.more })}</div>
      ))}
    </>
  );
}

export interface GridDayCellProps extends Omit<GridCellBodyProps, 'decor' | 'notes'> {
  notes: readonly string[];
  /** 0 to 6 across the row: the last column has no right border. */
  column: number;
  isWeekend: boolean;
  /** How faded the whole cell is: a past day, or one outside the month drawn. */
  opacity?: number | string;
  now: Date;
  /** Set while events over several days are one long bar (`useGridBars`): what this cell draws around them. */
  barPlan?: BarCellPlan<CalendarViewProps['events'][number]>;
}

/**
 * One day of a fullscreen day-grid: the cell and everything in it. With taps
 * on, the whole cell opens the day, outside its events.
 */
export function GridDayCell({ column, isWeekend, opacity, now, barPlan, ...body }: GridDayCellProps) {
  const { day, dayEvents, notes, config, scale, today, timezone } = body;
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const { showTodayBg, showTodayMarker } = resolveTodayHighlight(config);
  const isToday = isSameDay(day, today);
  const hasBirthday = dayEvents.some(ev => ev.kind === 'birthday');
  const decor = dayDecorFor(config, day, dayEvents, { today, now, timezone, isDark: scale.isDark });
  const cellTap = openDayCellProps(useDaySheetOpener(), day, dayEvents, notes.length > 0);

  return (
    <div
      role="gridcell"
      aria-label={t('fullscreen-calendar.ariaLabels.monthCell', { date: formatDateSync(day, dayMonthPattern(locale), { locale }), count: dayEvents.length })}
      {...cellTap}
      style={mergeCellDecor({
        cursor: cellTap ? 'pointer' : undefined,
        borderRight: column < 6 ? '1px solid var(--cal-border-subtle)' : undefined,
        borderBottom: '1px solid var(--cal-border-subtle)',
        borderLeft: isToday && showTodayMarker ? '2px solid var(--cal-accent)' : undefined,
        padding: cellPad(scale),
        position: 'relative',
        overflow: 'hidden',
        opacity,
        background: dayCellFill(isToday, showTodayBg, isWeekend, config)
          ?? (hasBirthday
            // Cell-level "a birthday is here" signal, not any one
            // kid's color: a fixed tint avoids picking one
            // source's color arbitrarily when several birthdays
            // land on the same day.
            ? eventBg('#EC4899', scale.isDark ? 0.16 : 0.10, scale.isDark)
            : undefined),
      }, decor)}
    >
      {decor.backgroundImage != null && <DayArtLayer decor={decor} />}
      {barPlan ? <GridBarsCellBody {...body} plan={barPlan} decor={decor} /> : <GridCellBody {...body} decor={decor} />}
    </div>
  );
}

/** The weekday names over a day-grid; passing `today` tints today's (the rolling grid, whose columns move). */
export function GridWeekdayHeader({ dates, columns, fontSize, scale, today, leading }: {
  dates: readonly Date[];
  /** The grid's `grid-template-columns`, shared with the cells below. */
  columns: string;
  fontSize: number;
  scale: CalendarScale;
  /** Set to tint today's weekday in the accent. */
  today?: Date;
  /** A cell before the weekdays (the month grid's week-number column). */
  leading?: React.ReactNode;
}) {
  const locale = useFormattingLocale();
  return (
    <div role="row" style={{
      display: 'grid',
      gridTemplateColumns: columns,
      borderBottom: '1px solid var(--cal-border)',
      flexShrink: 0,
    }}>
      {leading}
      {dates.map((d, i) => (
        <div key={i} role="columnheader" style={{
          textAlign: 'center',
          padding: `${scale.bu * 0.5}px 0`,
          fontSize: fontSize * 0.7,
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.08em',
          color: today && isSameDay(d, today) ? 'var(--cal-accent)' : 'var(--cal-text-tertiary)',
        }}>
          {formatDateSync(d, 'EEE', { locale })}
        </div>
      ))}
    </div>
  );
}
