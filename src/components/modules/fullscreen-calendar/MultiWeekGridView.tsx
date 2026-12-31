'use client';

import { calendarRanker } from '@/lib/calendar-order';
import { useMemo } from 'react';
import { addDays, startOfWeek } from 'date-fns';
import { clampWeeksToShow, isEventOnDay, weekStartsOnFor } from '@/lib/calendar-utils';
import { weekNumberFor } from '@/lib/week-number';
import { useFormattingLocale } from '@/i18n';
import { GridBarsLayer, GridDayCell, GridWeekdayHeader, autoMaxEvents, gridNotesHeight, useGridBars } from './grid-view-bits';
import { dayNotesFor } from '@/lib/day-notes';
import { dayGridFontSize } from '@/lib/day-grid-type';
import { multiWeekRangeTitle } from './view-traits';
import { useContainerHeight } from './shared-time-grid';
import type { CalendarViewProps } from './view-support';

/**
 * Multi-week grid: whole weeks (2-12) as a 7-column grid whose first row is
 * the week today is in. Unlike the rolling weeks, the columns are weekdays
 * and stay put: today moves along the first row through the week, the days
 * behind it dim, and the grid moves up a row when a new week starts. The
 * grid crosses months, so the 1st of each renders "MMM d". The look-ahead
 * arrows move the whole grid a week.
 */
export function MultiWeekGridView({ events, timezone, config, scale, today, anchor = today, stepped = false, now, timeFormat, calendarOrder, owners, dayNotes }: CalendarViewProps) {
  // The household's calendar order: which timed events keep a row in a full cell.
  const rank = useMemo(() => (calendarOrder?.length ? calendarRanker(calendarOrder) : undefined), [calendarOrder]);
  const locale = useFormattingLocale();
  const showWeekNumbers = config.showWeekNumbers === true;
  const wrapTitles = config.wrapEventTitles === true;
  const weekStartsOn = weekStartsOnFor(config.startDay);
  const weeks = clampWeeksToShow(config.weeksToShow);
  // The grid's type follows its cells, as the month grid's does.
  const fontSize = dayGridFontSize({
    width: (scale.width - (showWeekNumbers ? scale.bu * 3 : 0)) / 7,
    height: (scale.height - scale.bu * 7) / weeks,
    textScale: scale.typoMul * scale.densityMul,
    settingFont: scale.bu * scale.typoMul * scale.densityMul,
  });
  const { scrollRef, containerH } = useContainerHeight();

  const cells = useMemo(
    () => {
      const first = startOfWeek(anchor, { weekStartsOn });
      return Array.from({ length: weeks * 7 }, (_, i) => addDays(first, i));
    },
    // `anchor` is identity-stable until midnight, so this holds across ticks.
    [anchor, weeks, weekStartsOn],
  );
  const dowDates = useMemo(() => cells.slice(0, 7), [cells]);
  const columns = showWeekNumbers ? `${scale.bu * 3}px repeat(7, 1fr)` : 'repeat(7, 1fr)';
  // Weeks someone stepped back to are read, not faded.
  const fadeOf = (day: Date) => (!stepped && day < today && config.dimPastEvents ? 'var(--cal-past-opacity)' : undefined);
  const bars = useGridBars({
    cells, events, dayNotes, config, scale, fontSize, containerH, today, timezone, rank,
  });

  return (
    <div role="grid" aria-label={multiWeekRangeTitle(anchor, weeks, weekStartsOn, locale)} style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <GridWeekdayHeader
        dates={dowDates}
        columns={columns}
        fontSize={fontSize}
        scale={scale}
        leading={showWeekNumbers ? <div role="columnheader" /> : undefined}
      />

      <div ref={scrollRef} style={{
        position: 'relative',
        display: 'grid',
        gridTemplateColumns: columns,
        gridTemplateRows: `repeat(${weeks}, 1fr)`,
        flex: 1,
        minHeight: 0,
      }}>
        {cells.map((day, i) => {
          const dow = i % 7;
          const notes = dayNotesFor(dayNotes, day);
          return (
            <div key={day.toISOString()} style={{ display: 'contents' }}>
              {showWeekNumbers && dow === 0 && (
                <div style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'center',
                  paddingTop: scale.bu * 0.4,
                  fontSize: fontSize * 0.5,
                  fontWeight: 500,
                  color: 'var(--cal-text-tertiary)',
                  borderBottom: '1px solid var(--cal-border-subtle)',
                }}>
                  {weekNumberFor(day, config.startDay)}
                </div>
              )}
              <GridDayCell
                day={day}
                column={dow}
                // Sat/Sun columns: the last two when the week starts Monday,
                // the outer two when it starts Sunday
                isWeekend={weekStartsOn === 1 ? dow >= 5 : (dow === 0 || dow === 6)}
                opacity={fadeOf(day)}
                notes={notes}
                dayEvents={events.filter(ev => isEventOnDay(ev, day, timezone))}
                // Always as many as the measured row fits: rows are 2-12 here
                // where the month grid's are 5-6, so one fixed number cannot suit.
                maxEvents={autoMaxEvents({ containerH, rows: weeks, fontSize, noteHeight: gridNotesHeight(notes.length, fontSize, scale), wrapTitles, scale })}
                showMonthName
                fontSize={fontSize}
                scale={scale}
                config={config}
                today={today}
                now={now}
                timezone={timezone}
                timeFormat={timeFormat}
                owners={owners}
                rank={rank}
                barPlan={bars?.cell(i)}
              />
            </div>
          );
        })}
        {bars && (
          <GridBarsLayer
            bars={bars} columns={columns} columnOffset={showWeekNumbers ? 1 : 0} fades={cells.map(fadeOf)}
            config={config} fontSize={fontSize} scale={scale} owners={owners} timezone={timezone} timeFormat={timeFormat}
          />
        )}
      </div>
    </div>
  );
}
