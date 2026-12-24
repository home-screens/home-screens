'use client';

import { isSameDay, startOfWeek, addDays } from 'date-fns';
import { eventsForDay, weekStartsOnFor, clampGridMaxEventsPerCell, clampGridDayLabelScale, gridCellEvents } from '@/lib/calendar-utils';
import { dayDecorFor, mergeCellDecor } from '@/lib/calendar-rules';
import { DayBadges } from '../shared/DayBadges';
import { DayArtLayer } from '../shared/DayArtLayer';
import { TEXT_OPACITY, ink } from '@/lib/constants';
import { useTranslate, useFormattingLocale, formatDateSync } from '@/i18n';
import type { CalendarConfig, CalendarEvent, ModuleStyle } from '@/types/config';
import type { EventDisplayStyle } from './support';
import { withAlpha } from '@/lib/hex-color';
import {
  CELL_TOP_PAD_PX, DayCellEvents, DayDots, MORE_LINE_EM, PILL_LINE_EM, PILL_PAD_PX,
  WeekNumberCell, gridTemplateFor, scaledEm, useWeekRowHeight,
} from './grid';
import { DayNoteLines } from '../shared/DayNoteLine';
import { dayNotesFor, type DayNotes } from '@/lib/day-notes';
import { openDayCellProps, openDayProps, useDaySheetOpener } from '../shared/useDaySheet';

/** Space between the week grid's pills (`gap-0.5`), px. */
const PILL_GAP_PX = 2;

export function WeekView({ events, config, style, today, now, anchor, accentColor, eventStyle, dayNotes }: {
  events: CalendarEvent[];
  accentColor: string;
  eventStyle: EventDisplayStyle;
  config: CalendarConfig;
  style: ModuleStyle;
  today: Date;
  now: Date;
  /** The day the view draws from (look-ahead); `today` when absent. `today` still marks the real day. */
  anchor?: Date;
  /** The family's day notes; absent or empty when the Day notes switch is off. */
  dayNotes?: DayNotes;
}) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const openDay = useDaySheetOpener();
  const showWeekNumbers = config.showWeekNumbers ?? false;
  const weekStart = startOfWeek(anchor ?? today, { weekStartsOn: weekStartsOnFor(config.startDay) });
  const daysInWeek = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  // Scales the header's date furniture only: the day names, the day circles
  // and the badges under them. The event cells below keep their own sizes.
  const dayLabelScale = clampGridDayLabelScale(config.gridDayLabelScale);
  const gridTemplate = gridTemplateFor(config);
  const dayRows = daysInWeek.map((date) => {
    const dayEvents = eventsForDay(events, date, eventStyle.timezone);
    return { date, dayEvents, decor: dayDecorFor(config, date, dayEvents, { today, now, timezone: eventStyle.timezone, isDark: true }) };
  });

  // The columns share the month grid's rule: a pill or the "+N more" under
  // them is never cut by a card too short for the household's cap.
  const [bodyRef, { rowHeight, fontSize }] = useWeekRowHeight(1);
  const listIn = (dayEvents: CalendarEvent[]) => gridCellEvents({
    heights: dayEvents.map(() => PILL_LINE_EM * fontSize + PILL_PAD_PX),
    room: rowHeight > 0 ? Math.max(1, rowHeight - CELL_TOP_PAD_PX) : 0,
    moreHeight: MORE_LINE_EM * fontSize,
    gap: PILL_GAP_PX,
    max: clampGridMaxEventsPerCell(config.gridMaxEventsPerCell, 'week'),
  });

  return (
    <div className="flex flex-col h-full">
      <div className="grid gap-px mb-1" style={{ gridTemplateColumns: gridTemplate }}>
        {showWeekNumbers && (
          <div className="flex items-center justify-center px-1">
            <span style={{ fontSize: scaledEm(0.6, dayLabelScale), opacity: TEXT_OPACITY.tertiary }}>{t('calendar.weekShort')}</span>
          </div>
        )}
        {dayRows.map(({ date, dayEvents, decor }) => {
          const isToday = isSameDay(date, today);
          const notes = dayNotesFor(dayNotes, date);
          // With taps on, the whole day heading (name, number, badges) opens the day.
          const dayTap = openDayProps(openDay, date, dayEvents, t, locale, notes.length > 0);
          return (
            <div key={date.toISOString()} {...dayTap} role={dayTap ? 'button' : undefined} className={`text-center py-1 min-w-0${dayTap ? ' cursor-pointer' : ''}`}>
              <p className="uppercase tracking-wider" style={{ fontSize: scaledEm(0.6, dayLabelScale), opacity: isToday ? TEXT_OPACITY.primary : TEXT_OPACITY.tertiary }}>
                {formatDateSync(date, 'EEE', { locale })}
              </p>
              <div
                className="inline-flex items-center justify-center rounded-full"
                style={{
                  // The circle is sized in its own em, so the scaled
                  // font-size below already grows it.
                  width: '1.8em',
                  height: '1.8em',
                  fontSize: scaledEm(0.85, dayLabelScale),
                  fontWeight: isToday ? 700 : 500,
                  backgroundColor: isToday ? withAlpha(accentColor, 0.8) : 'transparent',
                  opacity: isToday ? TEXT_OPACITY.primary : TEXT_OPACITY.secondary,
                }}
              >
                {formatDateSync(date, 'd', { locale })}
              </div>
              <DayBadges badges={decor.badges} style={{ justifyContent: 'center', display: 'flex', fontSize: scaledEm(0.75, dayLabelScale) }} />
              {/* Under the date, so every column's events still start on one line. */}
              <DayNoteLines notes={notes} tone="module" style={{ fontSize: '0.6em', padding: '0.18em 0.4em', marginTop: '0.35em' }} />
            </div>
          );
        })}
      </div>

      <div ref={bodyRef} className="grid gap-px flex-1 overflow-hidden" style={{ gridTemplateColumns: gridTemplate }}>
        {showWeekNumbers && (
          <WeekNumberCell date={weekStart} config={config} className="pt-1" fontSize={0.6} />
        )}
        {dayRows.map(({ date, dayEvents, decor }) => {
          // The rest of the column under the heading opens the day too.
          const cellTap = openDayCellProps(openDay, date, dayEvents);
          const listed = listIn(dayEvents);
          return (
            <div
              key={date.toISOString()}
              {...cellTap}
              className={`flex flex-col p-0.5 overflow-hidden rounded${cellTap ? ' cursor-pointer' : ''}`}
              style={mergeCellDecor({ background: ink(0.03) }, decor)}
            >
              {decor.backgroundImage != null && <DayArtLayer decor={decor} />}
              {listed.kind === 'dots' ? <DayDots events={dayEvents} accentColor={accentColor} /> : <DayCellEvents date={date} events={dayEvents} eventStyle={eventStyle} maxPerCell={listed.shown} textColor={style.textColor} moduleBackground={style.backgroundColor} accentColor={accentColor} t={t} locale={locale} gapClass="gap-0.5" showTime={config.showTime !== false} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
