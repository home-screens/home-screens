'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDays, isSameDay } from 'date-fns';
import { isEventOnDay, formatEventTime } from '@/lib/calendar-utils';
import {
  buildPersonRows, eventsForRow, busyBlocksForDay, clusterBusyBlocks, freeGaps, commonFreeGaps,
  EVERYONE_COLOR, EVERYONE_ROW_ID,
  type BusyBlock, type FreeGap, type PersonRow,
} from '@/lib/calendar-people';
import { memberInitials } from '@/lib/family-avatar';
import { PersonAvatar, PeopleHint } from './person-view-bits';
import { useElementBox } from '@/hooks/useElementBox';
import { useTranslate, useFormattingLocale, formatDateSync, fullDateHeading } from '@/i18n';
import type { TranslateFn } from '@/i18n';
import { dayDecorFor, type CalendarEvent, type CalendarScale, type CalendarViewProps } from './view-support';
import { DayBadges } from '../shared/DayBadges';
import { eventSurface } from '@/lib/calendar-event-surface';
import { formatHourLabel } from './shared-time-grid';
import type { TimeFormat } from '@/types/config';
import { DayNoteLines } from '../shared/DayNoteLine';
import { dayNotesFor } from '@/lib/day-notes';

/** Gaps shorter than this are not "free time", just a breather. */
const MIN_GAP_HOURS = 0.5;
/** The "everyone is free" card only counts a span this long. */
const EVERYONE_MIN_HOURS = 1;

/** How tightly the board is set. Sizes are shares of the type size; `cardPad`, `gap` and `foot` of the base unit. */
interface BoardFit {
  /** The least height of a person's row; rows share whatever is left over. 0: they share what there is, however little. */
  row: number;
  track: number;
  avatar: number;
  tomorrowRow: number;
  tomorrowTrack: number;
  cardTitle: number;
  cardPad: number;
  gap: number;
  /** Space under tomorrow, or under the card once tomorrow has been given up. */
  foot: number;
  tomorrow: 'tracks' | 'notes' | 'none';
}
type BoardSizes = Omit<BoardFit, 'tomorrow'>;

const ROOMY: BoardSizes = { row: 4.6, track: 4.2, avatar: 2.6, tomorrowRow: 3.6, tomorrowTrack: 2.4, cardTitle: 3.4, cardPad: 1.8, gap: 2, foot: 1.6 };
/** Everything that is read as large as in `ROOMY`, with less blank space around it. */
const SNUG: BoardSizes = { ...ROOMY, row: 4.35, tomorrowRow: 2.6, cardPad: 1.1, gap: 1.2, foot: 0.6 };
const TIGHT: BoardSizes = { ...SNUG, row: 3.3, track: 2.7, avatar: 2.2, tomorrowRow: 2.3, tomorrowTrack: 1.9, cardTitle: 2.6 };

const between = (at: number): BoardSizes => {
  const mix = (key: keyof BoardSizes) => SNUG[key] + (TIGHT[key] - SNUG[key]) * at;
  return {
    ...SNUG, row: mix('row'), track: mix('track'), avatar: mix('avatar'),
    tomorrowRow: mix('tomorrowRow'), tomorrowTrack: mix('tomorrowTrack'), cardTitle: mix('cardTitle'),
  };
};
const SIZES = [ROOMY, SNUG, between(1 / 3), between(2 / 3), TIGHT];

/**
 * The settings to try, loosest first, until the board fits. A big household on
 * a landscape wall does not fit the first, and the rows then ran over the card
 * that says when everyone is free. Blank space goes first, then sizes a little
 * at a time, so a board that misses by a few pixels loses only those. Then
 * what the board can do without, back at full size each time: tomorrow's
 * tracks (the card still says when everyone is free tomorrow), tomorrow's
 * notes, and last each person's status line, with the rows sharing the height.
 */
function boardFits(tracks: boolean, notes: boolean): BoardFit[] {
  const kept: BoardFit['tomorrow'][] = [...(tracks ? ['tracks' as const] : []), ...(notes ? ['notes' as const] : []), 'none'];
  return [
    ...kept.flatMap((tomorrow) => SIZES.map((sizes) => ({ ...sizes, tomorrow }))),
    // Full-size tracks here too: each is capped by its row, so they fill what the rows get.
    { ...TIGHT, row: 0, track: ROOMY.track, avatar: 1.7, tomorrow: 'none' },
  ];
}

/** How much of a first name has to stay in one piece. A longer one cut after this many letters is still read. */
const FIRST_NAME_LETTERS = 5;

/**
 * What the names are given when the column cuts one of them shorter than that,
 * tried in order: the pictures beside them give way, then the names are set a
 * little smaller.
 */
const NAME_ROOM = [
  { avatar: Infinity, name: 1.2 },
  { avatar: 1.7, name: 1.2 },
  { avatar: 1.7, name: 1.05 },
  { avatar: 1.1, name: 1.05 },
  { avatar: 1.1, name: 0.9 },
];

/** Whether the start of a first name on the board runs onto a second line, which is often hidden. */
function cutsFirstName(board: HTMLElement): boolean {
  return Array.from(board.querySelectorAll('[data-person-name]')).some(({ firstChild }) => {
    const word = firstChild?.textContent?.search(/[\s-]|$/) ?? 0;
    if (!firstChild || word === 0) return false;
    const range = document.createRange();
    range.setStart(firstChild, 0);
    range.setEnd(firstChild, Math.min(word, FIRST_NAME_LETTERS));
    return new Set(Array.from(range.getClientRects(), (line) => Math.round(line.top))).size > 1;
  });
}

interface PersonDay {
  row: PersonRow;
  blocks: BusyBlock[];
  /** Free spans still ahead (from now on); drives the labels and the card. */
  gaps: FreeGap[];
  /** Every free span of the day, drawn hatched so the track always tells the day's story. */
  dayGaps: FreeGap[];
}

/**
 * One track per person for today (and a compact tomorrow): busy blocks
 * in the person's color, free gaps hatched and labeled with their length,
 * and a card naming when everyone is free. Shared events (the Everyone
 * row's) are busy for every track, since dinner is dinner for the whole
 * household.
 */
export function FreeTimeView({ events, timezone, config, scale, today, now, timeFormat, people, dayNotes }: CalendarViewProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const fontSize = scale.bu * scale.typoMul * scale.densityMul;
  const hourStart = Math.max(0, Math.min(23, config.freeTimeHourStart ?? 7));
  const hourEnd = Math.max(hourStart + 1, Math.min(24, config.freeTimeHourEnd ?? 22));
  const showTomorrow = config.freeTimeShowTomorrow !== false;
  const tomorrow = addDays(today, 1);
  const nowHour = now.getHours() + now.getMinutes() / 60;
  const isToday = isSameDay(now, today);
  const nowInRange = isToday && nowHour >= hourStart && nowHour <= hourEnd;
  // Free time only counts from now on: before the window opens the whole
  // day is ahead, after it closes nothing is left today (a board read at
  // 10 PM must not offer "7 AM – 8 AM" as tonight's free hour).
  const dayOver = isToday && nowHour >= hourEnd;
  const fromHour = isToday ? Math.max(hourStart, Math.min(nowHour, hourEnd)) : hourStart;

  const everyoneLabel = t('fullscreen-calendar.everyone');
  const householdLabel = t('fullscreen-calendar.freeTime.household');
  const model = useMemo(() => {
    const windowEvents = events.filter((ev) => isEventOnDay(ev, today, timezone) || isEventOnDay(ev, tomorrow, timezone));
    const allRows = buildPersonRows(windowEvents, people, { everyoneLabel, everyoneColor: EVERYONE_COLOR, includeEveryone: true });
    const everyoneRow = allRows.find((r) => r.id === EVERYONE_ROW_ID) ?? null;
    let personRows = allRows.filter((r) => r.id !== EVERYONE_ROW_ID);
    // Shared events are busy for everybody; with nobody configured or seen,
    // the household is one track.
    const shared = everyoneRow ? eventsForRow(windowEvents, everyoneRow, allRows) : [];
    if (personRows.length === 0) {
      personRows = [{ id: '__household__', name: householdLabel, color: EVERYONE_COLOR, initials: memberInitials(householdLabel), sourceIds: null }];
    }
    const forDay = (day: Date, fromHour: number): PersonDay[] => personRows.map((row) => {
      const own = row.sourceIds ? eventsForRow(windowEvents, row, allRows) : windowEvents;
      const seen = new Set(own.map((ev) => ev.id));
      const merged: CalendarEvent[] = [...own, ...shared.filter((ev) => !seen.has(ev.id))];
      const blocks = busyBlocksForDay(merged, day, hourStart, hourEnd, timezone);
      // Gaps are only counted from now on: what was free this morning is gone.
      const gaps = fromHour >= hourEnd ? [] : freeGaps(blocks, fromHour, hourEnd, MIN_GAP_HOURS);
      const dayGaps = freeGaps(blocks, hourStart, hourEnd, MIN_GAP_HOURS);
      return { row, blocks, gaps, dayGaps };
    });
    const todayRows = forDay(today, fromHour);
    const tomorrowRows = showTomorrow ? forDay(tomorrow, hourStart) : [];
    const everyoneToday = commonFreeGaps(todayRows.map((r) => r.gaps), EVERYONE_MIN_HOURS);
    const everyoneTomorrow = commonFreeGaps(tomorrowRows.map((r) => r.gaps), EVERYONE_MIN_HOURS);
    return { todayRows, tomorrowRows, everyoneToday, everyoneTomorrow };
  }, [events, people, today, tomorrow, timezone, hourStart, hourEnd, fromHour, showTomorrow, everyoneLabel, householdLabel]);

  const { todayRows, tomorrowRows, everyoneToday, everyoneTomorrow } = model;
  // Today's note sits beside the module's title; tomorrow's opens the Tomorrow list.
  const tomorrowNotes = showTomorrow ? dayNotesFor(dayNotes, tomorrow) : [];
  // Day rules: each day's badges beside its heading. Badges only; a rule's
  // colour or picture has no day cell here.
  const badgesFor = (day: Date) => dayDecorFor(config, day, events.filter((ev) => isEventOnDay(ev, day, timezone)), { today, now, timezone, isDark: scale.isDark }).badges;
  const todayBadges = badgesFor(today);
  const tomorrowBadges = showTomorrow ? badgesFor(tomorrow) : [];
  const span = hourEnd - hourStart;
  const x = (h: number) => `${(((h - hourStart) / span) * 100).toFixed(3)}%`;
  // Wide enough for a real calendar name ("Smith family") next to the
  // avatar; the fallback rows are named after sources, not first names.
  const nameColW = scale.bu * (scale.orientation === 'landscape' ? 14 : 20);
  // Rows share the height but never balloon: one calendar in the fallback
  // must not become a single 1500px track. Leftover space stays empty.
  const rowMaxH = fontSize * 10;
  const noPeople = !people || people.length === 0;
  const sidePad = scale.bu * 3;
  // Measured before paint, from the loosest setting each time the day, the
  // people or the size changes, and a step tighter until nothing is past the
  // bottom edge. A legend under the board comes and goes while the module stays
  // as tall as it was, so a board taller than it was fitted to starts over too.
  const rootRef = useRef<HTMLDivElement>(null);
  const [boxRef, box] = useElementBox('padding');
  const setRoot = useCallback((el: HTMLDivElement | null) => { rootRef.current = el; boxRef(el); }, [boxRef]);
  const layoutKey = [
    scale.width, scale.height, fontSize, scale.orientation, timeFormat, locale, today.getTime(), everyoneTomorrow.length,
    ...todayRows.map(({ row }) => row.name), tomorrowRows.length, ...tomorrowNotes,
  ].join('|');
  const [attempt, setAttempt] = useState({ key: layoutKey, step: 0, height: 0, room: 0 });
  const fits = boardFits(tomorrowRows.length > 0, tomorrowNotes.length > 0);
  const lastStep = fits.length - 1;
  const { step, height: fittedTo, room } = attempt.key === layoutKey ? attempt : { step: 0, height: 0, room: 0 };
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const height = el.clientHeight;
    if (step > 0 && height > fittedTo) setAttempt({ key: layoutKey, step: 0, height, room: 0 });
    else if (step < lastStep && el.scrollHeight > height + 1) setAttempt({ key: layoutKey, step: step + 1, height, room: 0 });
    // Only once the height is settled. What a name is given never makes a row taller.
    else if (room < NAME_ROOM.length - 1 && cutsFirstName(el)) setAttempt({ key: layoutKey, step, height, room: room + 1 });
  }, [step, lastStep, fittedTo, room, layoutKey, model, box.height]);
  const fit = fits[Math.min(step, lastStep)];
  const squeezed = fit.row === 0;
  const nameRoom = NAME_ROOM[room];
  const tomorrowTracks = fit.tomorrow === 'tracks' ? tomorrowRows : [];
  const showsTomorrow = showTomorrow && fit.tomorrow !== 'none' && (tomorrowTracks.length > 0 || tomorrowNotes.length > 0);
  const fmtHour = (h: number) => formatHourAt(today, h, timeFormat, locale);
  const fmtRange = (g: FreeGap) => `${fmtHour(g.start)} – ${fmtHour(g.end)}`;
  const fmtLen = (g: FreeGap) => formatGapLength(g.end - g.start, t);

  return (
    <div ref={setRoot} data-fit={step} aria-label={t('fullscreen-calendar.viewLabels.freeTime')} style={{ height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      {/* Today heading + hour axis */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: scale.bu * 1.2, padding: `${scale.bu * 1.6}px ${sidePad}px ${scale.bu * 0.4}px` }}>
        <span style={{ fontFamily: "var(--font-dm-serif), 'DM Serif Display', Georgia, serif", fontSize: fontSize * 3, color: 'var(--cal-text-primary)' }}>
          {t('fullscreen-calendar.freeTime.today')}
        </span>
        <span style={{ fontSize: fontSize * 1.3, color: 'var(--cal-text-secondary)' }}>
          {fullDateHeading(today, locale, 'short')} {'·'} {formatEventTime(now, timeFormat, locale)}
        </span>
        <DayBadges badges={todayBadges} style={{ fontSize: fontSize * 1.5, alignSelf: 'center', color: 'var(--cal-text-primary)' }} />
      </div>
      <HourAxis hourStart={hourStart} hourEnd={hourEnd} nameColW={nameColW} sidePad={sidePad} fontSize={fontSize} locale={locale} timeFormat={timeFormat} />

      {/* Today: one track per person. The block grows with the household but
          stops at the row cap, so the card follows a short household closely
          instead of sitting at the bottom of an empty board. */}
      <div style={{ flex: '1 1 auto', minHeight: squeezed ? 0 : undefined, maxHeight: todayRows.length * rowMaxH, display: 'flex', flexDirection: 'column', justifyContent: 'flex-start' }}>
        {todayRows.map(({ row, blocks, gaps, dayGaps }) => (
          <div key={row.id} style={{
            flex: '1 1 0', minHeight: squeezed ? 0 : undefined, maxHeight: rowMaxH, overflow: squeezed ? 'hidden' : undefined,
            display: 'grid', gridTemplateColumns: `${nameColW}px 1fr`, gridTemplateRows: squeezed ? 'minmax(0, 1fr)' : undefined, alignItems: 'center',
            padding: `0 ${sidePad}px`, borderTop: '1px solid var(--cal-border-subtle)',
          }}>
            <PersonLabel row={row} gaps={gaps} freeNow={nowInRange && gaps[0] != null && gaps[0].start <= fromHour + 1 / 60} dayOver={dayOver} fontSize={fontSize} minHeight={fontSize * fit.row} avatarSize={fontSize * Math.min(fit.avatar, nameRoom.avatar)} nameSize={fontSize * nameRoom.name} lines={fit.row >= 4 ? 2 : 1} showStatus={!squeezed} scale={scale} fmtHour={fmtHour} t={t} />
            <Track blocks={blocks} gaps={dayGaps} fromHour={isToday ? fromHour : hourStart} nowX={nowInRange ? x(nowHour) : null} x={x} fontSize={fontSize} scale={scale} height={fontSize * fit.track} maxHeight={squeezed ? '86%' : undefined} fmtLen={fmtLen} t={t} />
          </div>
        ))}
      </div>
      {noPeople && <PeopleHint fontSize={fontSize} padding={`${scale.bu * 1.2}px ${sidePad}px 0`} t={t} />}

      {/* Everyone card */}
      <div style={{
        margin: `${scale.bu * fit.gap}px ${sidePad}px ${step > 0 && !showsTomorrow ? scale.bu * fit.foot : 0}px`, flexShrink: 0,
        borderRadius: scale.bu * 1.6, padding: `${scale.bu * fit.cardPad}px ${scale.bu * 2.6}px`,
        background: 'var(--cal-accent-bg)', border: '1px solid var(--cal-accent-surface)', boxShadow: 'var(--cal-card-shadow)',
      }} role="status">
        <div style={{ fontSize: fontSize * 1.05, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: 'var(--cal-accent)' }}>
          {everyoneToday.length > 0
            ? t('fullscreen-calendar.freeTime.everyoneFree')
            : dayOver ? t('fullscreen-calendar.freeTime.today') : t('fullscreen-calendar.freeTime.nobodyFree')}
        </div>
        <div style={{ fontSize: fontSize * fit.cardTitle, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.1, marginTop: scale.bu * 0.6, color: 'var(--cal-text-primary)' }}>
          {everyoneToday.length > 0
            ? t('fullscreen-calendar.freeTime.rangeToday', { range: fmtRange(everyoneToday[0]) })
            : dayOver ? t('fullscreen-calendar.freeTime.dayDone') : t('fullscreen-calendar.freeTime.noCommonTimeToday')}
        </div>
        <div style={{ fontSize: fontSize * 1.5, color: 'var(--cal-text-secondary)', marginTop: scale.bu * 0.6 }}>
          {[
            everyoneToday.slice(1).length > 0
              ? t('fullscreen-calendar.freeTime.alsoToday', { ranges: everyoneToday.slice(1).map(fmtRange).join(', ') })
              : null,
            showTomorrow
              ? (everyoneTomorrow.length > 0
                ? t('fullscreen-calendar.freeTime.tomorrowFrom', { range: fmtRange(everyoneTomorrow[0]) })
                : t('fullscreen-calendar.freeTime.tomorrowNone'))
              : null,
          ].filter(Boolean).join(' ')}
        </div>
      </div>

      {/* Tomorrow, compact: its note first, and the section shows for a note alone */}
      {showsTomorrow && (
        <div style={{ margin: `${scale.bu * fit.gap}px ${sidePad}px ${scale.bu * fit.foot}px`, flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: fontSize * 0.8, marginBottom: scale.bu * 0.6 }}>
            <span style={{ fontSize: fontSize * 1.05, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: 'var(--cal-text-tertiary)' }}>
              {t('fullscreen-calendar.freeTime.tomorrow', { day: formatDateSync(tomorrow, 'EEEE', { locale }) })}
            </span>
            <DayBadges badges={tomorrowBadges} style={{ fontSize: fontSize * 1.3, color: 'var(--cal-text-primary)' }} />
          </div>
          <DayNoteLines
            notes={tomorrowNotes}
            tone="fullscreen"
            style={{ fontSize: fontSize * 1.1, padding: `${fontSize * 0.35}px ${fontSize * 0.7}px`, marginBottom: scale.bu * 0.6, borderRadius: 6 }}
          />
          {tomorrowTracks.map(({ row, blocks, dayGaps }) => (
            <div key={row.id} style={{ display: 'grid', gridTemplateColumns: `${nameColW}px 1fr`, alignItems: 'center', height: fontSize * fit.tomorrowRow, borderTop: '1px solid var(--cal-border-subtle)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: scale.bu * 0.6, fontSize: fontSize * 1.1, fontWeight: 600, color: 'var(--cal-text-primary)', minWidth: 0, paddingRight: scale.bu * 0.8 }}>
                <PersonAvatar row={row} size={fontSize * 1.9} fontSize={fontSize * 0.7} />
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{row.name}</span>
              </div>
              <Track blocks={blocks} gaps={dayGaps} fromHour={hourStart} nowX={null} x={x} fontSize={fontSize * 0.85} scale={scale} height={fontSize * fit.tomorrowTrack} fmtLen={fmtLen} compact t={t} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function HourAxis({ hourStart, hourEnd, nameColW, sidePad, fontSize, locale, timeFormat }: {
  hourStart: number; hourEnd: number; nameColW: number; sidePad: number; fontSize: number; locale: string; timeFormat: TimeFormat;
}) {
  const hours = Array.from({ length: hourEnd - hourStart }, (_, i) => hourStart + i);
  // Label every hour like the schedule gutter; only a very long window
  // (18h+) thins to every other hour so labels never collide.
  const step = hours.length > 17 ? 2 : 1;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `${nameColW}px 1fr`, padding: `0 ${sidePad}px` }}>
      <div />
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${hours.length}, 1fr)`, fontSize: fontSize * 0.75, color: 'var(--cal-text-tertiary)', fontVariantNumeric: 'tabular-nums', padding: `${fontSize * 0.4}px 0` }}>
        {hours.map((h, i) => (
          <span key={h} style={{ whiteSpace: 'nowrap', visibility: i % step === 0 ? 'visible' : 'hidden' }}>
            {formatHourLabel(h, timeFormat, locale)}
          </span>
        ))}
      </div>
    </div>
  );
}

function PersonLabel({ row, gaps, freeNow, dayOver, fontSize, minHeight, avatarSize, nameSize, lines, showStatus, scale, fmtHour, t }: {
  row: PersonRow; gaps: FreeGap[]; freeNow: boolean; dayOver: boolean; fontSize: number; avatarSize: number; nameSize: number;
  /** The least height of the person's row: a status that wraps to more lines makes it taller. */
  minHeight: number;
  /** The most lines the name takes. */
  lines: number;
  showStatus: boolean; scale: CalendarScale; fmtHour: (h: number) => string; t: TranslateFn;
}) {
  const next = gaps[0];
  // A gap already underway is "free until 6 PM", not "free after now": the
  // forward gaps start their cursor at now, so gaps[0] beginning at now
  // means the person is free this minute.
  const status = next
    ? (freeNow
      ? t('fullscreen-calendar.freeTime.freeUntil', { time: fmtHour(next.end) })
      : t('fullscreen-calendar.freeTime.freeAfter', { time: fmtHour(next.start) }))
    : dayOver ? t('fullscreen-calendar.freeTime.doneForToday') : t('fullscreen-calendar.freeTime.busyAllDay');
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: scale.bu * 0.8, minWidth: 0, minHeight, paddingRight: scale.bu * 0.8 }}>
      <PersonAvatar row={row} size={avatarSize} fontSize={Math.min(fontSize * 0.9, avatarSize * 0.45)} />
      <div style={{ minWidth: 0 }}>
        <div data-person-name="" style={{ fontSize: nameSize, fontWeight: 650, color: 'var(--cal-text-primary)', lineHeight: 1.1, display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word' }}>{row.name}</div>
        {showStatus && <div style={{ fontSize: fontSize * 0.78, color: 'var(--cal-text-tertiary)', marginTop: 2, lineHeight: 1.2 }}>{status}</div>}
      </div>
    </div>
  );
}

/**
 * One person's day as a bar: hatched free spans and colored busy blocks
 * over a visible track. Everything before `fromHour` (now, on today) is
 * dimmed as one region, so the morning still tells its story without
 * competing with what is left; free-span length labels only count the
 * part that is still ahead.
 */
function Track({ blocks, gaps, fromHour, nowX, x, fontSize, scale, height, maxHeight, fmtLen, compact, t }: {
  blocks: BusyBlock[];
  gaps: FreeGap[];
  fromHour: number;
  nowX: string | null;
  x: (h: number) => string;
  fontSize: number;
  scale: CalendarScale;
  height: number;
  /** A cap in the row's own height, where the rows share what is left. */
  maxHeight?: string;
  fmtLen: (g: FreeGap) => string;
  compact?: boolean;
  t: TranslateFn;
}) {
  const inset = compact ? 3 : 5;
  return (
    <div style={{
      position: 'relative', height, maxHeight, borderRadius: scale.bu * 0.8, overflow: 'hidden',
      background: 'var(--cal-surface)', border: '1px solid var(--cal-border)',
    }}>
      {gaps.map((g) => {
        const ahead = g.end > fromHour ? { start: Math.max(g.start, fromHour), end: g.end } : null;
        // The label's left inset resolves against the gap div's width, not
        // the track's, so it must be a gap-relative percentage.
        const aheadLeft = ahead ? `${(((ahead.start - g.start) / (g.end - g.start)) * 100).toFixed(3)}%` : '0%';
        return (
          <div
            key={`${g.start}-${g.end}`}
            data-free-gap=""
            style={{
              position: 'absolute', top: inset, bottom: inset, left: x(g.start), width: `calc(${x(g.end)} - ${x(g.start)})`,
              borderRadius: scale.bu * 0.6,
              backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 6px, var(--cal-text-tertiary) 6px 7px)',
              opacity: 0.55,
            }}
          >
            {!compact && ahead && ahead.end - ahead.start >= MIN_GAP_HOURS && (
              // A length wider than its gap is left out, not run under the next
              // event: beside the empty full-height span it wraps to a second
              // line, and the box shows only the first.
              <span style={{
                position: 'absolute', top: 0, bottom: 0, left: aheadLeft, right: 0, overflow: 'hidden',
                display: 'flex', flexWrap: 'wrap', alignItems: 'center', alignContent: 'flex-start', justifyContent: 'center',
              }}>
                <span style={{ width: 0, height: '100%' }} />
                <span data-gap-length="" style={{
                  fontSize: fontSize * 0.85, fontWeight: 700, color: 'var(--cal-text-primary)', whiteSpace: 'nowrap', flexShrink: 0,
                  background: 'var(--cal-surface)', borderRadius: scale.bu * 0.6, lineHeight: 1,
                  // The room beside the words is only for show: a gap as wide as the words is wide enough.
                  padding: `0 ${fontSize * 0.5}px`, margin: `0 ${fontSize * -0.5}px`,
                }}>
                  {fmtLen(ahead)}
                </span>
              </span>
            )}
          </div>
        );
      })}
      {/* Colored spans first, then one label per overlap run on top of them.
          Two blocks in the same run would otherwise print their titles into
          the same strip and superimpose into unreadable text. */}
      {blocks.map((b) => (
        <div
          key={b.id}
          className="fsc-event-block"
          data-event-id={b.id}
          title={b.title}
          aria-label={b.title}
          role="img"
          style={{
            position: 'absolute', top: inset, bottom: inset, left: x(b.start), width: `calc(${x(b.end)} - ${x(b.start)})`,
            ...eventSurface(b.color, scale, 'block', { radius: scale.bu * 0.6, washAlpha: 0.32 }),
            zIndex: 2,
          }}
        />
      ))}
      {clusterBusyBlocks(blocks).map((c) => (
        <div
          key={`label-${c.primary.id}`}
          aria-hidden="true"
          // Carries the run's tap target too: it covers the whole run, so a
          // tap anywhere on it opens the event the label names.
          data-event-id={c.primary.id}
          style={{
            position: 'absolute', top: inset, bottom: inset, left: x(c.start), width: `calc(${x(c.end)} - ${x(c.start)})`,
            display: 'flex', alignItems: 'center', gap: scale.bu * 0.5, padding: `0 ${scale.bu * 0.6}px`,
            fontSize: fontSize * 0.95, fontWeight: 600, color: 'var(--cal-text-primary)',
            whiteSpace: 'nowrap', overflow: 'hidden',
            zIndex: 2,
          }}
        >
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.primary.title}</span>
          {c.blocks.length > 1 && (
            <span style={{ flexShrink: 0, fontWeight: 500, color: 'var(--cal-text-secondary)' }}>
              {t('fullscreen-calendar.moreCount', { count: c.blocks.length - 1 })}
            </span>
          )}
        </div>
      ))}
      {/* What is already behind us, dimmed as one region */}
      {fromHour > 0 && (
        <div aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, width: x(fromHour), background: 'var(--cal-bg)', opacity: 0.55, zIndex: 3, pointerEvents: 'none' }} />
      )}
      {nowX && (
        <div aria-hidden="true" style={{ position: 'absolute', top: 0, bottom: 0, left: nowX, width: 2, background: 'var(--cal-accent)', zIndex: 4, filter: 'drop-shadow(0 0 4px var(--cal-accent))' }} />
      )}
    </div>
  );
}

/** "7:30 PM" (or "19:30") for a fractional hour on `day`. */
function formatHourAt(day: Date, hour: number, timeFormat: TimeFormat, locale: string): string {
  const whole = Math.floor(hour);
  const minutes = Math.round((hour - whole) * 60);
  // The end of the day: "24:00" in the language's own pattern ("24.00" in Danish), "12 AM" on a 12-hour clock.
  if (whole >= 24) return timeFormat === '24h' ? formatHourLabel(0, '24h', locale).replace(/^0+/, '24') : formatHourLabel(24, timeFormat, locale);
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), whole, minutes);
  return formatEventTime(d, timeFormat, locale);
}

/** "3½ h", "45 min". Half hours get the ½ glyph, which needs no locale. */
function formatGapLength(hours: number, t: TranslateFn): string {
  if (hours < 1) return t('fullscreen-calendar.freeTime.minutes', { count: Math.round(hours * 60) });
  const whole = Math.floor(hours);
  const half = hours - whole >= 0.5;
  return t('fullscreen-calendar.freeTime.hours', { hours: `${whole}${half ? '½' : ''}` });
}
