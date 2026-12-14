'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { describeSchedule } from '@/lib/schedule-summary';
import { EVERY_DAY } from '@/lib/schedule';
import { isSunTime } from '@/lib/sun-clock';
import { formatClockMinutes, householdTimeFormat } from '@/lib/clock-time';
import FieldHint from '@/components/ui/FieldHint';

import {
  computeWeekSegments,
  dragScheduleEdge,
  fittingHourTicks,
  subtractRanges,
  DRAG_SNAP_MINUTES,
  HOUR_TICKS,
  MINUTES_PER_DAY,
  type EdgeDrag,
  type WeekSegment,
} from '@/lib/schedule-timeline';
import type { ModuleSchedule, TimeFormat } from '@/types/config';

/** Row height plus its bottom margin, used to map a drag's Y to a day row. */
const ROW_PITCH = 21;

type Edge = EdgeDrag['edge'];

interface ScheduleWeekStripProps {
  /** `opened`: the sentence says when the screen can be opened, not when it shows. */
  wording?: 'show' | 'opened';
  schedule: ModuleSchedule;
  timeFormat: TimeFormat | undefined;
  /**
   * A repeating schedule picks any set of days; a span picks the one day it
   * starts on, so its chips behave like radio buttons.
   */
  shape: 'repeat' | 'span';
  /** Toggle a day on or off. The caller enforces "at least one day stays on". */
  onToggleDay: (day: number) => void;
  /** Commit a dragged edge. `endDayOffset` is only sent for a span. */
  onDragEdge: (patch: { startTime?: string; endTime?: string; endDayOffset?: number }) => void;
}

const pct = (min: number) => `${(min / MINUTES_PER_DAY) * 100}%`;

/**
 * The week as a picture: seven 24-hour tracks with the module's lit stretches
 * drawn on them, each day's chip in the gutter of the row it controls, and a
 * drag handle on each end of a stretch.
 *
 * This is the whole of the schedule editor's explanation. It replaced a summary
 * sentence and a separate row of day chips, both of which described an
 * overnight window as "4:00 PM to 8:00 AM" and left users to guess which day it
 * ended on. Three rules carry it:
 *
 *  - A squared-off band end means the stretch continues onto the next row; a
 *    rounded end means it stops. Same convention as a wrapped line of text.
 *  - Hovering an unpicked day draws a dashed ghost of what picking it would
 *    add, including the spill onto the following morning, so the start-day rule
 *    is demonstrated before the click rather than explained after it.
 *  - Dragging an end sets the stretch's length, capped at 24 hours for a
 *    repeating window and at the end of the last day its offset can name for
 *    a span, so a repeating schedule can never be dragged far enough for two
 *    picked days to light the same hour. A grip stops where the time it
 *    would store means another day because of the sun at the other end, or
 *    short of 24 hours from a sun start (`dragScheduleEdge`), and a line
 *    under the strip says why while it is held there.
 *
 * The bands come from the display's own `isModuleVisible` (see
 * `computeWeekSegments`), so the picture cannot disagree with the wall.
 */
export default function ScheduleWeekStrip({
  schedule,
  timeFormat,
  shape,
  onToggleDay,
  onDragEdge,
  wording = 'show',
}: ScheduleWeekStripProps) {
  const t = useTranslate('editor');
  const formattingLocale = useFormattingLocale();
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const [dragging, setDragging] = useState<EdgeDrag | null>(null);
  /** The grip being dragged has stopped short of the pointer; see `dragScheduleEdge`. */
  const [heldBack, setHeldBack] = useState(false);
  const rowsRef = useRef<HTMLDivElement | null>(null);

  // date-fns backed; re-deriving on every unrelated parent render is wasted work.
  const shortDays = useMemo(
    () => getLocalizedDayNames(formattingLocale, 'short'),
    [formattingLocale],
  );
  const fullDays = useMemo(
    () => getLocalizedDayNames(formattingLocale, 'full'),
    [formattingLocale],
  );

  const inverted = !!schedule.invert;
  /** When the module is actually on. Solid bands. */
  const segments = useMemo(() => computeWeekSegments(schedule), [schedule]);
  /**
   * The window the times and days describe. Same thing as `segments` normally,
   * but under `invert` the solid bands are its complement, so the window has to
   * be drawn separately: it is what the grips edit, and without it the panel
   * shows a picked day whose row is dark and looks broken.
   */
  const windowSegments = useMemo(
    () => (inverted ? computeWeekSegments({ ...schedule, invert: undefined }) : segments),
    [inverted, schedule, segments],
  );
  const selectedDays = schedule.daysOfWeek ?? EVERY_DAY;

  // The drag listeners live for many renders; they read the current schedule
  // through this rather than closing over the one at pointerdown.
  const scheduleRef = useRef(schedule);
  scheduleRef.current = schedule;

  /**
   * What hovering an unpicked chip would add: the segments of the schedule as
   * it would be, minus the ones already lit. Computed off the real predicate
   * rather than assumed, so it stays correct under `invert`, where adding a day
   * takes light away and the preview is correctly empty.
   */
  const ghosts = useMemo(() => {
    if (hoverDay === null || dragging || selectedDays.includes(hoverDay)) return [];
    const next = computeWeekSegments({
      ...schedule,
      // A span moves its one start day; a repeating schedule adds another.
      daysOfWeek:
        shape === 'span' ? [hoverDay] : [...selectedDays, hoverDay].sort((a, b) => a - b),
    });
    const out: WeekSegment[] = [];
    for (const seg of next) {
      for (const part of subtractRanges(seg, segments.filter((s) => s.day === seg.day))) {
        out.push({ ...seg, ...part });
      }
    }
    return out;
  }, [hoverDay, dragging, schedule, segments, selectedDays, shape]);

  /** Pointer position → the day row and the snapped minute under it. */
  const pointToSlot = useCallback((clientX: number, clientY: number) => {
    // Hit-test the row under the pointer directly rather than deriving it
    // from a remembered container top and a hardcoded row pitch: a fixed
    // arithmetic offset silently goes stale the moment anything above the
    // strip reflows between the drag's start and a later pointermove, and a
    // captured `clientY` is never re-validated against the row it was aimed
    // at. Hit-testing always reflects the row actually under the cursor right
    // now, so it self-corrects regardless of any such shift.
    // Only a row of this strip counts. The drag listens on the window, so the
    // pointer can be over another strip (a second time condition below this
    // one), whose rows carry days of their own.
    const under = document
      .elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>('[data-track]');
    const hit = under && rowsRef.current?.contains(under) ? under : null;
    const dayAttr = hit?.dataset.day;
    let day: number;
    let track: DOMRect | undefined;
    if (dayAttr !== undefined) {
      day = Number(dayAttr);
      track = hit!.getBoundingClientRect();
    } else {
      // Between rows (the gutter margin) or off the strip entirely: fall
      // back to the pitch estimate, clamped to a valid row.
      const box = rowsRef.current?.getBoundingClientRect();
      if (!box) return null;
      day = Math.max(0, Math.min(6, Math.floor((clientY - box.top) / ROW_PITCH)));
      track = rowsRef.current?.querySelector('[data-track]')?.getBoundingClientRect();
    }
    if (!track || track.width === 0) return null;
    const ratio = Math.max(0, Math.min(1, (clientX - track.left) / track.width));
    const minute = Math.round((ratio * MINUTES_PER_DAY) / DRAG_SNAP_MINUTES) * DRAG_SNAP_MINUTES;
    return { day, minute };
  }, []);

  const applyDrag = useCallback(
    (state: EdgeDrag, clientX: number, clientY: number) => {
      const slot = pointToSlot(clientX, clientY);
      if (!slot) return;
      // Read through a ref: the listeners below outlive several renders.
      const { patch, heldBack: stopped } = dragScheduleEdge(scheduleRef.current, state, slot);
      setHeldBack(stopped);
      if (patch) onDragEdge(patch);
    },
    [onDragEdge, pointToSlot],
  );

  /**
   * Listeners go on the window, not the grip. Each pointermove rewrites the
   * schedule, which re-renders the strip and can unmount the very element the
   * drag started on, taking element-bound listeners and any pointer capture
   * with it. The window outlives the bands.
   */
  const startDrag = (edge: Edge, seg: WeekSegment) => (e: ReactPointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const state: EdgeDrag = { edge, anchorDay: seg.closingAnchorDay ?? seg.day, shape };
    setDragging(state);
    const move = (ev: PointerEvent) => applyDrag(state, ev.clientX, ev.clientY);
    const up = () => {
      setDragging(null);
      setHeldBack(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  // The hours as the language writes them alone, on the household's clock:
  // 12 AM / 6 AM / 12 PM / 6 PM / 12 AM, or 00 / 06 / 12 / 18 / 00 (German
  // "00 Uhr", French "00 h"). The final tick is midnight of the next day.
  const clock = householdTimeFormat(timeFormat, formattingLocale);
  const hourLabels = useMemo(
    () => HOUR_TICKS.map((h) => formatClockMinutes((h % 24) * 60, clock, formattingLocale, { hourOnly: true })),
    [clock, formattingLocale],
  );

  // A label never wraps ("00" over "Uhr"): where the track is too narrow for
  // all five, as in a condition several groups deep, the in-between hours are
  // left out (`fittingHourTicks`). The widths come from a hidden copy of all
  // five, read again when the panel or the font changes.
  const ticksRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [shownHours, setShownHours] = useState<readonly number[]>(HOUR_TICKS);
  useLayoutEffect(() => {
    const row = ticksRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return;
    const fit = () => {
      const widths: Record<number, number> = {};
      for (const label of measure.children as HTMLCollectionOf<HTMLElement>) {
        widths[Number(label.dataset.hour)] = label.offsetWidth;
      }
      const next = fittingHourTicks(widths, row.clientWidth);
      setShownHours((current) => (current.join() === next.join() ? current : next));
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [hourLabels]);

  // The strip is the only description of the schedule on screen, and a bar
  // chart says nothing to a screen reader. `describeSchedule` already produces
  // the sentence this used to show, so it moves here rather than being deleted.
  const spokenSummary = useMemo(
    () => describeSchedule(schedule, t, formattingLocale, timeFormat, wording).sentence,
    [schedule, t, formattingLocale, timeFormat, wording],
  );

  const VARIANT_CLASS = {
    solid: 'bg-hs-accent',
    ghost: 'border border-dashed border-hs-accent-hover/65 bg-hs-accent/20',
    window: 'border border-dashed border-hs-text-faint',
  } as const;

  const band = (
    seg: WeekSegment,
    variant: 'solid' | 'ghost' | 'window',
    grips: boolean,
    key: string,
  ) => (
    <span
      key={key}
      aria-hidden="true"
      data-testid={variant === 'ghost' ? 'schedule-ghost' : variant === 'window' ? 'schedule-window' : 'schedule-band'}
      className={`absolute inset-y-0 rounded-full ${VARIANT_CLASS[variant]} ${
        seg.continuesFromPrev ? 'rounded-l-none' : ''
      } ${seg.continuesToNext ? 'rounded-r-none' : ''}`}
      style={{ left: pct(seg.startMin), width: pct(seg.endMin - seg.startMin) }}
    >
      {/* Grips sit only on the real ends of a stretch, and only on the window
          the times describe. A squared-off end is a continuation with nothing
          to grab, and an inverted schedule's solid bands are the complement of
          the window, so a handle on one would edit nothing the user is holding. */}
      {grips && !seg.continuesFromPrev && grip('start', seg)}
      {grips && !seg.continuesToNext && grip('end', seg)}
    </span>
  );

  const grip = (edge: Edge, seg: WeekSegment) => (
    <span
      role="presentation"
      data-testid={`schedule-grip-${edge}`}
      onPointerDown={startDrag(edge, seg)}
      className={`absolute inset-y-0 w-2 cursor-ew-resize touch-none ${
        edge === 'start' ? '-left-0.5' : '-right-0.5'
      }`}
    >
      {/* An end that follows the sun is amber; dragging it makes it a set time. */}
      <span
        data-sun-edge={isSunTime(edge === 'start' ? schedule.startTime : schedule.endTime) ? '' : undefined}
        className={`absolute inset-y-[3px] left-1/2 w-[3px] -translate-x-1/2 rounded-full ${
          isSunTime(edge === 'start' ? schedule.startTime : schedule.endTime) ? 'bg-hs-warning' : 'bg-white/80'
        }`}
      />
    </span>
  );

  return (
    <div data-testid="schedule-week-strip" className={dragging ? 'select-none' : undefined}>
      <p className="sr-only">{spokenSummary}</p>

      <div ref={rowsRef} role={shape === 'span' ? 'radiogroup' : undefined}>
        {EVERY_DAY.map((day) => {
          const picked = selectedDays.includes(day);
          return (
            <div key={day} className="flex items-center gap-2 mb-[3px]">
              <button
                type="button"
                // A span has one start day, so its chips are radios; a
                // repeating schedule's are independent switches.
                role={shape === 'span' ? 'radio' : 'switch'}
                aria-checked={picked}
                aria-label={fullDays[day]}
                data-testid={`schedule-day-${day}`}
                onClick={() => onToggleDay(day)}
                onMouseEnter={() => setHoverDay(day)}
                onMouseLeave={() => setHoverDay((d) => (d === day ? null : d))}
                onFocus={() => setHoverDay(day)}
                onBlur={() => setHoverDay((d) => (d === day ? null : d))}
                className={`w-[34px] shrink-0 h-[18px] leading-[18px] text-center text-[10px] rounded transition-colors ${
                  picked
                    ? 'bg-hs-accent text-white font-semibold'
                    : 'bg-hs-card text-hs-text-faint hover:bg-hs-hover hover:text-hs-text-secondary'
                }`}
              >
                {shortDays[day]}
              </button>
              {/* No overflow-hidden: a clipped rounded track would quietly round
                  off the square band ends that carry the "continues" signal. */}
              <div
                data-track
                data-day={day}
                data-testid={`schedule-track-${day}`}
                className="relative flex-1 h-[18px] rounded-sm bg-hs-card"
              >
                {ghosts.filter((s) => s.day === day).map((s, i) => band(s, 'ghost', false, `g${i}`))}
                {segments
                  .filter((s) => s.day === day)
                  .map((s, i) => band(s, 'solid', !inverted, `s${i}`))}
                {inverted &&
                  windowSegments
                    .filter((s) => s.day === day)
                    .map((s, i) => band(s, 'window', true, `w${i}`))}
              </div>
            </div>
          );
        })}
      </div>

      <div
        ref={ticksRef}
        data-testid="schedule-hour-ticks"
        className="relative flex justify-between text-[9px] text-hs-text-faint mt-1 ml-[42px]"
        aria-hidden="true"
      >
        {HOUR_TICKS.map((hour, i) => (
          shownHours.includes(hour) && (
            <span key={hour} className="whitespace-nowrap">{hourLabels[i]}</span>
          )
        ))}
        {/* No width of its own, so it never widens the panel it sits in. */}
        <span ref={measureRef} className="invisible absolute left-0 top-0 flex w-0 overflow-hidden">
          {HOUR_TICKS.map((hour, i) => (
            <span key={hour} data-hour={hour} className="shrink-0 whitespace-nowrap">{hourLabels[i]}</span>
          ))}
        </span>
      </div>

      {dragging && heldBack && (
        <FieldHint role="status" data-testid="schedule-drag-held" className="mt-1">
          {t('scheduleEditor.sun.dragHeld')}
        </FieldHint>
      )}
    </div>
  );
}
