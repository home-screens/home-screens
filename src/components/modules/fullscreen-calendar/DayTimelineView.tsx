'use client';

import { useMemo } from 'react';
import { isSameDay } from 'date-fns';
import { isEventOnDay, formatEventTime, birthdayAge } from '@/lib/calendar-utils';
import { sanitizeEventDescription } from '@/lib/event-description';
import { useTranslate, useFormattingLocale } from '@/i18n';
import { MapPin } from 'lucide-react';
import { estimateTextWidth } from '../clock/fit-width';
import { clampStyle, dayDecorFor } from './view-support';
import { eventSurface } from '@/lib/calendar-event-surface';
import { DEFAULT_EVENT_COLOR } from '@/lib/calendar-color';
import { EVENT_BLOCK_BASE_ZINDEX } from '@/lib/fullscreen-overlap';
import { eventGlyph, eventOpacity, mergeCellDecor } from '@/lib/calendar-rules';
import { DayBadges } from '../shared/DayBadges';
import { DayArtLayer } from '../shared/DayArtLayer';
import { computeTimedEventLayout, eventHoursOnDay } from '@/lib/calendar-event-layout';
import type { CalendarScale, CalendarViewProps } from './view-support';
import { useContainerHeight, HiddenCountPill, HourGutter, hourGutterWidth, HourLines, NowLine, NowBadge, RollingWindowStrip, timedBlockModel, wholeLinesOnly } from './shared-time-grid';
import { openDayProps, useDaySheetOpener } from '../shared/useDaySheet';
import { resolveHourWindow } from '@/lib/calendar-hour-window';
import { eventAriaLabel } from './list-view-bits';
import Glyph from '@/components/ui/Glyph';
import { eventOwner } from '@/lib/calendar-people';
import { TagPrefix } from '../shared/EventMarker';


/** A block's title and time line, as shares of the view's type, and their line height. */
const TITLE_FONT = 1.1;
const TIME_FONT = 0.8;
const LINE = 1.5;

// Tinted morning/afternoon/evening bands. Each zone spans [start, end) hours and
// is clamped to the visible [hourStart, hourEnd] window; it renders only when the
// clamped span has positive height.
const ZONES = [
  { start: 0, end: 12, tint: 'rgba(251,191,36,0.03)', labelKey: 'fullscreen-calendar.zones.morning' },
  { start: 12, end: 17, tint: 'rgba(59,130,246,0.03)', labelKey: 'fullscreen-calendar.zones.afternoon' },
  { start: 17, end: 24, tint: 'rgba(139,92,246,0.03)', labelKey: 'fullscreen-calendar.zones.evening' },
] as const;

/** The zone tag's place and type, in the grid's base units and the view's font size. */
const ZONE_TAG_OFFSET_BU = 0.3;
const ZONE_TAG_FONT = 0.55;
const ZONE_TAG_LINE_HEIGHT = 1.2;
const ZONE_TAG_PAD_Y_BU = 0.12;

interface ZoneGeometry {
  hourStart: number;
  hourEnd: number;
  hourHeight: number;
  scale: CalendarScale;
  fontSize: number;
}

/** The zone's band, px down the grid, or null when none of it is in the visible hours. */
function zoneBand(zone: (typeof ZONES)[number], { hourStart, hourEnd, hourHeight }: ZoneGeometry): { top: number; height: number } | null {
  const clampedStart = Math.max(zone.start, hourStart);
  const clampedEnd = Math.min(zone.end, hourEnd);
  if (clampedStart >= clampedEnd) return null;
  return { top: (clampedStart - hourStart) * hourHeight, height: (clampedEnd - clampedStart) * hourHeight };
}

/** Where the zone's tag ("MORNING") sits, px down the grid: at the top left of its band. */
function zoneTagSpan(zone: (typeof ZONES)[number], geometry: ZoneGeometry): { top: number; bottom: number } | null {
  const band = zoneBand(zone, geometry);
  if (!band) return null;
  const { scale, fontSize } = geometry;
  const top = band.top + scale.bu * ZONE_TAG_OFFSET_BU;
  return { top, bottom: top + fontSize * ZONE_TAG_FONT * ZONE_TAG_LINE_HEIGHT + scale.bu * ZONE_TAG_PAD_Y_BU * 2 };
}

function ZoneBand({
  zone,
  geometry,
  label,
  showTag,
}: {
  zone: (typeof ZONES)[number];
  geometry: ZoneGeometry;
  label: string;
  /** False when an event block sits where the tag would go (see DayTimelineView). */
  showTag: boolean;
}) {
  const band = zoneBand(zone, geometry);
  if (!band) return null;
  const { scale, fontSize } = geometry;
  return (
    <>
      <div style={{
        position: 'absolute',
        top: band.top,
        left: 0,
        right: 0,
        height: band.height,
        background: zone.tint,
        pointerEvents: 'none',
      }} />
      {/* Drawn only where no event block sits, so a tag never covers an
          event's title and an event never cuts a tag short ("EVENING" read
          as "ENING" under one that crossed into the evening). Above the
          blocks all the same, below the now line (10). */}
      {showTag && (
        <div data-testid="day-zone-tag" style={{
          position: 'absolute',
          top: band.top + scale.bu * ZONE_TAG_OFFSET_BU,
          left: scale.bu * 0.5,
          fontSize: fontSize * ZONE_TAG_FONT,
          lineHeight: ZONE_TAG_LINE_HEIGHT,
          fontWeight: 500,
          textTransform: 'uppercase',
          letterSpacing: '0.08em',
          color: 'var(--cal-text-tertiary)',
          background: 'var(--cal-bg)',
          borderRadius: scale.bu * 0.3,
          padding: `${scale.bu * ZONE_TAG_PAD_Y_BU}px ${scale.bu * 0.35}px`,
          pointerEvents: 'none',
          zIndex: 9,
        }}>
          {label}
        </div>
      )}
    </>
  );
}

export function DayTimelineView({ events, timezone, config, scale, today, anchor = today, stepped = false, now, timeFormat, owners }: CalendarViewProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const { scrollRef, containerH } = useContainerHeight();
  const openDay = useDaySheetOpener();
  // The day drawn: today at rest, another day after the look-ahead arrows.
  const day = anchor;
  const isToday = isSameDay(now, day);
  // A day stepped back to is over: all of it dims as a past day does elsewhere.
  // A day someone stepped back to is read, not faded.
  const dayIsPast = !stepped && day < today;
  const nowHour = now.getHours() + now.getMinutes() / 60;
  // Fixed configured hours, or a window that follows the clock (see
  // resolveHourWindow); at rest the view shows today, so the window has a
  // "now" to follow whenever the clock and the day agree.
  const { hourStart, hourEnd, rolling } = resolveHourWindow({
    mode: config.hourWindow, rollingHours: config.rollingHours,
    fixedStart: config.dayHourStart ?? 6, fixedEnd: config.dayHourEnd ?? 22,
    nowHour, todayVisible: isToday,
  });
  const totalHours = hourEnd - hourStart;
  const fontSize = scale.bu * scale.typoMul * scale.densityMul;
  const gutterWidth = hourGutterWidth({
    base: scale.bu * 5.5, hourStart, hourEnd, fontSize, labelFont: 0.8, labelInset: scale.bu * 0.6,
    badgeInset: config.showNowLine && isToday ? scale.bu * 0.5 : null, scale, timeFormat, locale,
  });
  const overlapMode = config.eventOverlap ?? 'columns';

  const baseHourHeight = scale.bu * (config.density === 'cozy' ? 6.5 : 5.5);
  const hourHeight = containerH > 0 ? containerH / totalHours : baseHourHeight;
  const gridHeight = totalHours * hourHeight;

  const nowInRange = isToday && nowHour >= hourStart && nowHour <= hourEnd;
  const nowY = (nowHour - hourStart) * hourHeight;

  // Day filtering and overlap layout don't depend on the 60s clock tick, so
  // memoize them instead of recomputing on every re-render. Events entirely
  // outside the hour range are excluded up front: clamping alone would leave
  // them as degenerate inputs that still occupy an overlap column.
  const { dayEvents, allDayEvs, birthdayEvs, timedEvs, overlapLayout, hiddenStarts, hourSpans } = useMemo(() => {
    const dayEvents = events.filter(ev => isEventOnDay(ev, day, timezone));
    const allDay = dayEvents.filter(ev => ev.allDay && ev.kind !== 'birthday');
    const birthdays = dayEvents.filter(ev => ev.kind === 'birthday');
    const timed = dayEvents.filter(ev => !ev.allDay);
    const { overlapLayout, hiddenStarts, hourSpans } = computeTimedEventLayout(timed, day, hourStart, hourEnd, overlapMode, timezone);
    return { dayEvents, allDayEvs: allDay, birthdayEvs: birthdays, timedEvs: timed, overlapLayout, hiddenStarts, hourSpans };
    // `day` is identity-stable until midnight, so this holds across ticks.
  }, [events, day, hourStart, hourEnd, overlapMode, timezone]);

  // The view has no day header of its own (the module header names the
  // day), so day-rule badges get a strip above the all-day row and the
  // look applies to the whole view.
  const decor = dayDecorFor(config, day, dayEvents, { today, now, timezone, isDark: scale.isDark });
  const hiddenEarlier = rolling
    ? timedEvs.filter(ev => eventHoursOnDay(ev, day, timezone).endHour <= hourStart).length
    : 0;
  // Each timed event's block, worked out once: the zone tags keep clear of them.
  const blocks = timedEvs.flatMap(ev => {
    const block = timedBlockModel(ev, { day, single: 'range', hourSpans, overlapLayout, hourStart, hourHeight, minHeight: fontSize * 2.5, owners, timezone, timeFormat, locale, t });
    return block ? [{ ev, block }] : [];
  });
  const zoneGeometry: ZoneGeometry = { hourStart, hourEnd, hourHeight, scale, fontSize };

  return (
    <div style={mergeCellDecor({ display: 'flex', flexDirection: 'column', height: '100%' }, decor)}>
      {decor.backgroundImage != null && <DayArtLayer decor={decor} />}
      {decor.badges.length > 0 && (
        <div style={{ padding: `${scale.bu * 0.6}px ${scale.bu * 1.5}px 0`, fontSize, flexShrink: 0 }}>
          <DayBadges badges={decor.badges} />
        </div>
      )}
      {/* All-day strip */}
      {(allDayEvs.length > 0 || birthdayEvs.length > 0) && (
        <div style={{
          padding: `${scale.bu * 0.8}px ${scale.bu * 1.5}px`,
          borderBottom: '1px solid var(--cal-border)',
          flexShrink: 0,
        }}>
          <div style={{
            fontSize: fontSize * 0.65,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.06em',
            color: 'var(--cal-text-tertiary)',
            marginBottom: scale.bu * 0.3,
          }}>
            {t('calendar.allDay')}
          </div>
          {allDayEvs.map(ev => {
            const color = ev.calendarColor ?? DEFAULT_EVENT_COLOR;
            const glyph = eventGlyph(ev);
            const owner = eventOwner(ev, owners);
            const description = config.dayShowDescription ? sanitizeEventDescription(ev.description) : '';
            return (
              <div key={ev.id} className="fsc-event-block" data-event-id={ev.id} aria-label={eventAriaLabel(t, ev, { allDay: true })} style={{
                padding: `${scale.bu * 0.3}px ${scale.bu * 0.8}px`,
                ...eventSurface(color, scale, 'chip', { radius: 6 }),
                fontSize: fontSize * 0.95,
                fontWeight: 600,
                marginBottom: scale.bu * 0.2,
                opacity: ev.opacity,
              }}>
                <TagPrefix glyph={glyph} owner={owner} color={color} />{ev.title}
                {description && (
                  <div style={{
                    fontSize: fontSize * 0.75,
                    fontWeight: 400,
                    marginTop: scale.bu * 0.2,
                    whiteSpace: 'pre-line',
                    wordBreak: 'break-word',
                    lineHeight: 1.35,
                    color: 'var(--cal-text-secondary)',
                    maxHeight: fontSize * 0.75 * 1.35 * 3,
                    overflow: 'hidden',
                  }}>
                    {description}
                  </div>
                )}
              </div>
            );
          })}
          {birthdayEvs.map(ev => {
            const age = birthdayAge(ev.birthYear, day.getFullYear());
            const label = age != null ? t('fullscreen-calendar.birthdayWithAge', { age }) : t('fullscreen-calendar.birthday');
            return (
              <div key={ev.id} className="fsc-event-block flex items-center" data-event-id={ev.id} aria-label={eventAriaLabel(t, ev, { allDay: true })} style={{
                gap: scale.bu * 0.4,
                padding: `${scale.bu * 0.3}px ${scale.bu * 0.8}px`,
                fontSize: fontSize * 0.95,
                fontWeight: 700,
                opacity: eventOpacity(ev, 1),
                color: ev.calendarColor ?? '#EC4899',
                marginBottom: scale.bu * 0.2,
              }}>
                <span aria-hidden="true"><Glyph value={eventGlyph(ev)} /></span>
                <span>{ev.title} · {label}</span>
              </div>
            );
          })}
        </div>
      )}

      {/* Timeline */}
      <div ref={scrollRef} aria-label={t('fullscreen-calendar.ariaLabels.dayTimeline')} style={{ flex: 1, overflow: 'hidden', position: 'relative' }}>
        <div style={{ display: 'flex', height: gridHeight, position: 'relative' }}>
          {/* Time gutter */}
          <div style={{ width: gutterWidth, flexShrink: 0, position: 'relative' }}>
            <HourGutter
              hourStart={hourStart} totalHours={totalHours} hourHeight={hourHeight}
              fontSize={fontSize * 0.8} weight={500} inset={scale.bu * 0.6}
              timeFormat={timeFormat} locale={locale}
            />
            {/* Now badge */}
            {config.showNowLine && nowInRange && (
              <NowBadge nowY={nowY} now={now} scale={scale} fontSize={fontSize} position="left" timeFormat={timeFormat} locale={locale} />
            )}
          </div>

          {/* Events area */}
          <div style={{
            flex: 1,
            position: 'relative',
            borderLeft: '1px solid var(--cal-border-subtle)',
          }}>
            {/* Zone tints + labels */}
            {ZONES.map(zone => {
              const tag = zoneTagSpan(zone, zoneGeometry);
              return (
                <ZoneBand
                  key={zone.labelKey}
                  zone={zone}
                  geometry={zoneGeometry}
                  label={t(zone.labelKey)}
                  showTag={!!tag && !blocks.some(({ block }) => block.top < tag.bottom && block.top + block.height > tag.top)}
                />
              );
            })}

            {/* Hour lines */}
            <HourLines totalHours={totalHours} hourHeight={hourHeight} hourStart={hourStart} />

            {/* Events with overlap layout */}
            {blocks.map(({ ev, block }) => {
              const { layout, top, height, color, glyph, owner, timeLabel, ariaLabel: evAriaLabel } = block;
              const isPast = dayIsPast || (isToday && block.endHour <= nowHour);
              // What the block has for its lines, its bottom padding included:
              // a last line may sit in it, but none is drawn it would slice.
              const padY = scale.bu * 0.6;
              const room = height - padY;
              // A little over the estimate: a time a hair too wide would wrap away.
              const timeWidth = estimateTextWidth(timeLabel ?? '', fontSize * TIME_FONT) * 1.15 + scale.bu * 0.8;
              const oneLine = !!timeLabel && room < fontSize * (TITLE_FONT + TIME_FONT) * LINE + 1;

              return (
                <div
                  key={ev.id}
                  className="fsc-event-block"
                  data-event-id={ev.id}
                  role="article"
                  aria-label={evAriaLabel}
                  style={{
                    position: 'absolute',
                    top,
                    height,
                    left: `calc(${layout.left * 100}% + ${scale.bu * 0.8}px)`,
                    width: `calc(${layout.width * 100}% - ${scale.bu * 1.6}px)`,
                    ...eventSurface(color, scale, 'block', {
                      radius: 8,
                      barWidth: '4px',
                      washAlpha: overlapMode === 'stacked' ? 0.13 : 0.08,
                      // Only a block layered over another needs to hide what
                      // is beneath it; the bottom of a stack stays translucent
                      // so the theme's atmosphere shows through as elsewhere.
                      opaque: overlapMode === 'stacked' && layout.zIndex > EVENT_BLOCK_BASE_ZINDEX,
                    }),
                    padding: `${padY}px ${scale.bu * 0.8}px`,
                    overflow: 'hidden',
                    zIndex: layout.zIndex,
                    ...(overlapMode === 'stacked' ? { boxShadow: 'var(--cal-card-shadow)' } : {}),
                    opacity: eventOpacity(ev, isPast && config.dimPastEvents ? 0.4 : 1),
                  }}
                >
                  {/* A block too short for two lines says its time beside the title. In a column too
                      narrow for both, the time wraps to a line the box hides. */}
                  <div style={oneLine
                    ? { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: scale.bu * 0.8, maxHeight: fontSize * TITLE_FONT * LINE, overflow: 'hidden' }
                    : wholeLinesOnly(room)}
                  >
                  <div style={{
                    fontSize: fontSize * TITLE_FONT,
                    fontWeight: 600,
                    lineHeight: LINE,
                    color: 'var(--cal-text-primary)',
                    ...(oneLine ? { ...clampStyle(false), maxWidth: `max(60%, calc(100% - ${timeWidth}px))` } : { width: '100%' }),
                  }}>
                    <TagPrefix glyph={glyph} owner={owner} color={color} />{ev.title}
                  </div>
                  {timeLabel && (
                    <div data-block-time="" style={{
                      fontSize: fontSize * TIME_FONT,
                      lineHeight: LINE,
                      color: 'var(--cal-text-secondary)',
                      ...(oneLine ? { whiteSpace: 'nowrap' } : { width: '100%', marginTop: 1 }),
                    }}>
                      {timeLabel}
                    </div>
                  )}
                  {!oneLine && config.showLocation !== false && ev.location && (
                    <div style={{
                      width: '100%',
                      fontSize: fontSize * 0.7,
                      color: 'var(--cal-text-tertiary)',
                      marginTop: 2,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 3,
                    }}>
                      <MapPin size={fontSize * 0.6} aria-hidden="true" />
                      {ev.location}
                    </div>
                  )}
                  </div>
                  {config.dayShowDescription && height >= fontSize * 5 && (() => {
                    const description = sanitizeEventDescription(ev.description);
                    if (!description) return null;
                    return (
                      <div style={{
                        fontSize: fontSize * 0.75,
                        color: 'var(--cal-text-secondary)',
                        marginTop: scale.bu * 0.3,
                        whiteSpace: 'pre-line',
                        wordBreak: 'break-word',
                        lineHeight: 1.35,
                        overflow: 'hidden',
                      }}>
                        {description}
                      </div>
                    );
                  })()}
                </div>
              );
            })}

            {/* Hidden-overflow indicators (columns mode) */}
            {Array.from(hiddenStarts, ([startHour, count]) => (
              <HiddenCountPill
                key={startHour}
                count={count}
                label={t('fullscreen-calendar.moreCount', { count })}
                top={(startHour - hourStart) * hourHeight + scale.bu * 0.3}
                right={scale.bu * 0.4}
                fontSize={fontSize * 0.65}
                padding={`${scale.bu * 0.1}px ${scale.bu * 0.4}px`}
                tap={openDayProps(openDay, day, dayEvents, t, locale)}
                scale={scale}
              />
            ))}

            {/* Now line */}
            {config.showNowLine && nowInRange && (
              <NowLine
                nowY={nowY}
                now={now}
                ariaLabel={t('fullscreen-calendar.ariaLabels.currentTime', { time: formatEventTime(now, timeFormat, locale) })}
              />
            )}
          </div>
        </div>
      </div>

      {rolling && (
        <RollingWindowStrip hourStart={hourStart} hourEnd={hourEnd} hiddenEarlier={hiddenEarlier} fontSize={fontSize} scale={scale} timeFormat={timeFormat} locale={locale} t={t} />
      )}
    </div>
  );
}
