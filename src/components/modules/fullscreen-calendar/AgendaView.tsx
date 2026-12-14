'use client';

import { eventOwner } from '@/lib/calendar-people';
import { EventMarker } from '../shared/EventMarker';
import { useMemo } from 'react';
import { addDays, isSameDay, startOfWeek } from 'date-fns';
import {
  parseEventWallTime, formatEventTime, eventEndLabel,
  bucketEventsForDay, eventStatusSlot, boundaryBetween, weekStartsOnFor, eventKindLabel, isWeekendDay,
  eventRowTimeLabel, isPastInAgendaGroup, withSavedSuffix, clampAgendaDays,
  type EventDaySegment,
} from '@/lib/calendar-utils';
import { sanitizeEventDescription } from '@/lib/event-description';
import { useTranslate, useFormattingLocale, fullDateHeading } from '@/i18n';
import { MapPin } from 'lucide-react';
import { clippedListFade, dayCellFill, dayDecorFor, resolveTodayHighlight, wallScrollLook } from './view-support';
import { eventSurface } from '@/lib/calendar-event-surface';
import { DEFAULT_EVENT_COLOR } from '@/lib/calendar-color';
import { eventGlyph, eventOpacity, mergeCellDecor } from '@/lib/calendar-rules';
import { DayBadges } from '../shared/DayBadges';
import { DayArtLayer } from '../shared/DayArtLayer';
import type { CalendarEvent, CalendarViewProps } from './view-support';
import { DayWeatherBadge, EventWeatherLine } from './WeatherInline';
import { CountdownPill, EventProgressBar, WeekSeparator, MonthSeparator, EVENT_TIME_TEXT, eventAriaLabel, ViewEmptyState } from './list-view-bits';
import { VIEW_TRAITS } from './view-traits';
import Glyph from '@/components/ui/Glyph';
import { DayNoteLines } from '../shared/DayNoteLine';
import { dayNotesFor } from '@/lib/day-notes';
import { WallScroller } from '../shared/WallScroller';

interface DayGroupEvent {
  ev: CalendarEvent;
  segment: EventDaySegment;
}

// With agendaShowFinishedToday, finished rows sort first under Today and the
// view has no row cap (and scrolls only on a touch wall), so a busy day could
// push every upcoming row below the fold. Keep only the most recent few
// finished rows.
const FINISHED_TODAY_MAX = 3;

export function AgendaView({ events, timezone, config, scale, today, anchor = today, stepped = false, now, timeFormat, weather, failingSourceIds, owners, dayNotes, scroll = false }: CalendarViewProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const fontSize = scale.bu * scale.typoMul * scale.densityMul;
  const daysAhead = clampAgendaDays(config.agendaDaysAhead);
  const isLandscape = scale.orientation === 'landscape';
  const showDescription = config.agendaShowDescription === true;
  const showLocation = config.showLocation !== false;
  const { showTodayBg, showTodayMarker } = resolveTodayHighlight(config);
  const weekStartsOn = weekStartsOnFor(config.startDay);
  const emptyDayText = config.emptyDayText?.trim();

  // The run of days from today at rest, or from where the look-ahead arrows
  // stepped (the module has already dropped what ends before that day).
  const dayGroups = useMemo(() => {
    const groups: { date: Date; events: DayGroupEvent[]; boundary: ReturnType<typeof boundaryBetween> }[] = [];
    for (let i = 0; i < daysAhead; i++) {
      const date = addDays(anchor, i);
      // All-day rows first, including middle days of split multi-day
      // events, which promote to all-day rendering.
      let dayEvents: DayGroupEvent[] = bucketEventsForDay(events, date, timezone);
      if (isSameDay(date, today) && config.agendaShowFinishedToday === true) {
        const finished = dayEvents.filter(({ ev, segment }) =>
          ev.allDay !== true && segment !== 'middle' && parseEventWallTime(ev.end, timezone) <= now);
        const dropped = new Set(finished.slice(0, Math.max(0, finished.length - FINISHED_TODAY_MAX)).map(d => d.ev.id));
        if (dropped.size > 0) dayEvents = dayEvents.filter(d => !dropped.has(d.ev.id));
      }

      // A day with a note is not empty, even with Hide empty days on.
      if (config.agendaHideEmptyDays && dayEvents.length === 0 && dayNotesFor(dayNotes, date).length === 0) continue;
      // Boundary vs the previous RENDERED group, computed here on the full
      // ordered list: landscape splits groups across two columns, and a
      // per-column computation would drop any separator landing at the top
      // of the right column.
      const prev = groups.length > 0 ? groups[groups.length - 1].date : null;
      const boundary = prev ? boundaryBetween(prev, date, config.agendaSeparators, weekStartsOn) : null;
      groups.push({ date, events: dayEvents, boundary });
    }
    return groups;
  }, [events, anchor, today, now, daysAhead, config.agendaHideEmptyDays, config.agendaShowFinishedToday, config.agendaSeparators, weekStartsOn, timezone, dayNotes]);

  function renderDayGroup({ date, events: dayEvents, boundary }: (typeof dayGroups)[number]) {
    const isGroupToday = isSameDay(date, today);
    // Only days stepped back to are before today; they dim as past days do elsewhere.
    // Days someone stepped back to are read, not faded.
    const isPastDay = !stepped && date < today && !isGroupToday;
    const decor = dayDecorFor(config, date, dayEvents.map(({ ev }) => ev), { today, now, timezone, isDark: scale.isDark });
    const dayFill = dayCellFill(isGroupToday, showTodayBg, isWeekendDay(date), config);
    const notes = dayNotesFor(dayNotes, date);

    return (
      <div key={date.toISOString()} style={mergeCellDecor({
        opacity: isPastDay && config.dimPastEvents ? 'var(--cal-past-opacity)' : undefined,
        background: dayFill,
        paddingLeft: dayFill ? scale.bu * 0.8 : undefined,
        paddingRight: dayFill ? scale.bu * 0.8 : undefined,
        borderRadius: dayFill || decor.background || decor.backgroundImage || decor.borderColor ? scale.bu * 0.5 : undefined,
      }, decor)}>
        {decor.backgroundImage != null && <DayArtLayer decor={decor} />}
        {boundary === 'month' && (
          <MonthSeparator monthStart={date} scale={scale} fontSize={fontSize} locale={locale} />
        )}
        {boundary === 'week' && (
          <WeekSeparator weekStart={startOfWeek(date, { weekStartsOn })} scale={scale} fontSize={fontSize} t={t} locale={locale} />
        )}

        {/* Date header */}
        <div style={{
          fontFamily: "var(--font-dm-serif), 'DM Serif Display', Georgia, serif",
          fontSize: fontSize * 1.5,
          color: 'var(--cal-text-primary)',
          padding: `${scale.bu * 1.2}px 0 ${scale.bu * 0.7}px`,
          position: 'sticky',
          top: 0,
          background: dayFill
            ? `linear-gradient(${dayFill}, ${dayFill}), var(--cal-band-bg)`
            : 'var(--cal-band-bg)',
          backdropFilter: 'var(--cal-bar-backdrop)',
          WebkitBackdropFilter: 'var(--cal-bar-backdrop)',
          zIndex: 5,
          display: 'flex',
          alignItems: 'center',
          gap: scale.bu * 0.6,
        }}>
          {fullDateHeading(date, locale)}
          {isGroupToday && showTodayMarker && (
            <span style={{
              fontFamily: "var(--font-inter), 'Inter', system-ui, sans-serif",
              fontSize: fontSize * 0.65,
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--cal-accent)',
            }}>
              &middot; {tCore('today')}
            </span>
          )}
          <DayBadges badges={decor.badges} style={{ fontFamily: "var(--font-inter), 'Inter', system-ui, sans-serif", fontSize: fontSize * 0.9 }} />
          {weather && <DayWeatherBadge weather={weather} day={date} fontSize={fontSize} />}
        </div>

        {notes.length > 0 && (
          <DayNoteLines
            notes={notes}
            tone="fullscreen"
            lines={3}
            style={{ fontSize: fontSize * 1.1, padding: `${fontSize * 0.4}px ${fontSize * 0.7}px`, margin: `${scale.bu * 0.2}px 0 ${scale.bu * 0.5}px`, borderRadius: 6 }}
          />
        )}

        {/* Event cards; a note alone already says something */}
        {dayEvents.length === 0 && notes.length === 0 && (
          <div style={{
            fontSize: fontSize * 0.95,
            fontStyle: 'italic',
            color: 'var(--cal-text-tertiary)',
            padding: `${scale.bu * 0.5}px 0`,
          }}>
            {emptyDayText || t('fullscreen-calendar.noEvents')}
          </div>
        )}

        {dayEvents.map(({ ev, segment }) => {
          const color = ev.calendarColor ?? DEFAULT_EVENT_COLOR;
          const start = parseEventWallTime(ev.start, timezone);
          const end = parseEventWallTime(ev.end, timezone);
          const description = showDescription ? sanitizeEventDescription(ev.description) : '';
          const isAllDayRow = ev.allDay === true || segment === 'middle';
          const isPast = !stepped && isPastInAgendaGroup(end, date, now, isGroupToday, isAllDayRow);
          const status = eventStatusSlot({
            start, end, isAllDayRow, rowDate: date, now, locale, segment,
            showCountdown: config.showCountdown === true,
            showProgressBar: config.showProgressBar === true,
            countdownAllDay: config.countdownAllDay === true,
          });
          const glyph = eventGlyph(ev);
          const owner = eventOwner(ev, owners);
          const kindLabel = eventKindLabel(ev, start.getFullYear(), t, 'fullscreen-calendar');

          if (isAllDayRow) {
            return (
              <div
                key={`${ev.id}-${date.toDateString()}`}
                className="fsc-event-block fsc-tap-row"
                data-event-id={ev.id}
                role="article"
                aria-label={eventAriaLabel(t, ev, { allDay: true })}
                style={{
                  ...eventSurface(color, scale, 'card', { radius: 10 }),
                  padding: `${scale.bu * 0.6}px ${scale.bu * 1.0}px`,
                  marginBottom: scale.bu * 0.6,
                  position: 'relative',
                  opacity: ev.opacity,
                }}
              >
                <div style={{
                  ...EVENT_TIME_TEXT,
                  fontSize: fontSize * 0.65,
                  fontWeight: 600,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                }}>
                  {kindLabel ?? t('calendar.allDay')}
                </div>
                <div className="flex items-center gap-1.5" style={{
                  fontSize: fontSize * 1.2,
                  fontWeight: 600,
                  color: 'var(--cal-text-primary)',
                }}>
                  {glyph ? <span aria-hidden="true"><Glyph value={glyph} /></span> : owner && <EventMarker owner={owner} color={color} size={fontSize * 0.5} tagSize={fontSize * 1.2} />}
                  {ev.title}
                </div>
                {/* Where an all-day event is, as the Week list's all-day rows say it. */}
                {showLocation && ev.location && (
                  <div style={{
                    fontSize: fontSize * 0.7,
                    color: 'var(--cal-text-tertiary)',
                    marginTop: scale.bu * 0.2,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 4,
                  }}>
                    <MapPin size={fontSize * 0.6} aria-hidden="true" />
                    {ev.location}
                  </div>
                )}
                {description && (
                  <div style={{
                    fontSize: fontSize * 0.8,
                    color: 'var(--cal-text-secondary)',
                    marginTop: scale.bu * 0.25,
                    whiteSpace: 'pre-line',
                    wordBreak: 'break-word',
                  }}>
                    {description}
                  </div>
                )}
                {status.countdown && (
                  <span style={{ position: 'absolute', top: scale.bu * 0.6, right: scale.bu * 0.8 }}>
                    <CountdownPill label={status.countdown} fontSize={fontSize} />
                  </span>
                )}
              </div>
            );
          }

          const startLabel = formatEventTime(start, timeFormat, locale);
          const endLabel = eventEndLabel(start, end, timeFormat, locale);
          const timeLabel = withSavedSuffix(
            eventRowTimeLabel({ segment, startLabel, endLabel, t, ns: 'fullscreen-calendar' }),
            ev, failingSourceIds, t,
          );
          const ariaLabel = eventAriaLabel(t, ev, { startLabel, endLabel });

          return (
            <div
              key={`${ev.id}-${date.toDateString()}`}
              className="fsc-event-block fsc-tap-row"
              data-event-id={ev.id}
              role="article"
              aria-label={ariaLabel}
              style={{
                ...eventSurface(color, scale, 'card', { radius: 10 }),
                padding: `${scale.bu * 0.7}px ${scale.bu * 1.0}px`,
                marginBottom: scale.bu * 0.6,
                opacity: eventOpacity(ev, isPast && config.dimPastEvents ? 0.4 : 1),
                position: 'relative',
              }}
            >
              <div style={{
                ...EVENT_TIME_TEXT,
                fontSize: fontSize * 0.8,
                marginBottom: scale.bu * 0.1,
              }}>
                {timeLabel}
              </div>
              <div className="flex items-center gap-1.5" style={{
                fontSize: fontSize * 1.4,
                fontWeight: 600,
                color: 'var(--cal-text-primary)',
              }}>
                {glyph ? <span aria-hidden="true" style={{ fontSize: '0.8em' }}><Glyph value={glyph} /></span> : owner && <EventMarker owner={owner} color={color} size={fontSize * 0.55} tagSize={fontSize * 1.35} />}
                {ev.title}
              </div>
              {showLocation && ev.location && (
                <div style={{
                  fontSize: fontSize * 0.7,
                  color: 'var(--cal-text-tertiary)',
                  marginTop: scale.bu * 0.2,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 4,
                }}>
                  <MapPin size={fontSize * 0.6} aria-hidden="true" />
                  {ev.location}
                </div>
              )}
              {weather && (
                <EventWeatherLine weather={weather} start={ev.start} timezone={timezone} fontSize={fontSize} marginTop={scale.bu * 0.25} />
              )}
              {description && (
                <div style={{
                  fontSize: fontSize * 0.85,
                  color: 'var(--cal-text-secondary)',
                  marginTop: scale.bu * 0.3,
                  whiteSpace: 'pre-line',
                  wordBreak: 'break-word',
                  lineHeight: 1.35,
                }}>
                  {description}
                </div>
              )}
              {ev.sourceName && (
                // The calendar's name, as large as the time line above so it
                // reads from across the room, with the calendar's own colour
                // even on an event that was given another.
                <div data-agenda-calendar="" style={{
                  fontSize: fontSize * 0.8,
                  fontWeight: 500,
                  color: 'var(--cal-text-tertiary)',
                  marginTop: scale.bu * 0.3,
                  display: 'flex',
                  alignItems: 'center',
                  gap: fontSize * 0.35,
                }}>
                  <div style={{
                    width: fontSize * 0.5,
                    height: fontSize * 0.5,
                    flexShrink: 0,
                    borderRadius: '50%',
                    background: ev.sourceColor ?? color,
                  }} />
                  {ev.sourceName}
                </div>
              )}
              {status.countdown && (
                <span style={{ position: 'absolute', top: scale.bu * 0.7, right: scale.bu * 0.8 }}>
                  <CountdownPill label={status.countdown} fontSize={fontSize} />
                </span>
              )}
              {status.progress != null && (
                <EventProgressBar fraction={status.progress} fontSize={fontSize} />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  function renderColumn(groups: typeof dayGroups) {
    return groups.map(renderDayGroup);
  }

  // Hide empty days on and nothing in the whole window: the words an empty
  // calendar shows, not a blank board that looks broken.
  if (dayGroups.length === 0) return <ViewEmptyState scale={scale} label={t(VIEW_TRAITS.agenda.emptyKey)} />;

  // Every day in the window is drawn; the box shows what fits from today
  // down (the fade says there is more), and on a touch wall a finger reads
  // on. Other days stepped to open at their top.
  const scroller = {
    enabled: scroll,
    backLabel: t(anchor.getTime() === today.getTime() ? 'wallScroll.backToToday' : 'wallScroll.backToTop'),
    ...wallScrollLook(scale, fontSize),
    frameStyle: { height: '100%' },
    homeKey: anchor.getTime(),
    testId: 'fsc-agenda-scroll',
  };

  if (isLandscape) {
    // 2-column layout: distribute day groups left-to-right
    const leftGroups: typeof dayGroups = [];
    const rightGroups: typeof dayGroups = [];
    let leftWeight = 0;
    let rightWeight = 0;
    for (const group of dayGroups) {
      const weight = 1 + group.events.length * 1.5;
      if (leftWeight <= rightWeight) {
        leftGroups.push(group);
        leftWeight += weight;
      } else {
        rightGroups.push(group);
        rightWeight += weight;
      }
    }

    // Both columns scroll as one, so the days stay side by side.
    return (
      <WallScroller {...scroller} style={clippedListFade(scale.bu * 2.5)}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          minHeight: '100%',
          gap: scale.bu * 0.5,
        }}>
          <div style={{ minWidth: 0, overflowX: 'clip', padding: `0 ${scale.bu * 1.4}px ${scale.bu * 2}px` }}>
            {renderColumn(leftGroups)}
          </div>
          <div style={{ minWidth: 0, overflowX: 'clip', padding: `0 ${scale.bu * 1.4}px ${scale.bu * 2}px` }}>
            {renderColumn(rightGroups)}
          </div>
        </div>
      </WallScroller>
    );
  }

  return (
    <WallScroller
      {...scroller}
      style={{
        padding: `0 ${scale.bu * 1.4}px ${scale.bu * 2}px`,
        ...clippedListFade(scale.bu * 2.5),
      }}
    >
      {renderColumn(dayGroups)}
    </WallScroller>
  );
}
