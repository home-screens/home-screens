'use client';

import { useState } from 'react';
import { addDays, isSameDay, startOfDay } from 'date-fns';
import { Clock, MapPin, CalendarDays, EyeOff, Pencil, Repeat, Trash2, Undo2 } from 'lucide-react';
import { parseEventWallTime, isEventOnDay, formatEventTime, eventEndLabel, eventKindGlyph, eventKindLabel } from '@/lib/calendar-utils';
import { sanitizeEventDescription } from '@/lib/event-description';
import { useTranslate, useFormattingLocale, formatDayRange, formatRelativeTime, fullDateHeading } from '@/i18n';
import type { FullscreenThemeTokens } from '@/lib/fullscreen-themes';
import type { CalendarEvent, EventTapStyle, TimeFormat } from '@/types/config';
import { householdTimeFormat } from '@/lib/clock-time';
import { refusalSentence } from '@/lib/hub-request';
import { WallOverlay, WallSheetPanel } from './WallOverlay';
import { wallPressProps } from './wallPress';
import { WallAskInSheet } from './WallAskInSheet';
import type { WallRemoveResult } from './useWallCalendarAdding';
import type { WallHideResult } from './useWallHideEvent';
import { canHideEveryTime } from '@/lib/hidden-events';
import type { HiddenEventScope } from '@/types/hidden-events';

import { mixSafe } from '@/lib/color-mix-safe';
// A kiosk nobody is standing at must not show an event detail forever.
export const EVENT_DETAIL_AUTO_DISMISS_MS = 45_000;

export interface EventTimeText {
  /** "5:30 PM – 7:00 PM", "9:00 PM" for an event with no length, "All Day", or "All Day · Aug 7 – 9". */
  main: string;
  /** Relative context: "in 2 hours", "Happening now", "Today", or ''. */
  sub: string;
}

/**
 * Main time line + relative sub-line for an event detail. Pure so the date
 * math is unit-testable against a frozen `now` (E2E runs at arbitrary
 * wall-clock times and cannot assert this deterministically).
 */
export function describeEventTime(
  event: CalendarEvent,
  now: Date,
  locale: string,
  labels: { allDay: string; today: string; happeningNow: string },
  savedTimeFormat?: TimeFormat,
  timezone?: string,
): EventTimeText {
  const timeFormat = householdTimeFormat(savedTimeFormat, locale);
  // Both callers pass a display-timezone `now` (useTZClock / createTZDate),
  // so the event bounds are read on the same wall clock: mixing a true epoch
  // instant with the shifted `now` drifts by the OS↔display offset.
  const start = parseEventWallTime(event.start, timezone);
  const end = parseEventWallTime(event.end, timezone);

  if (event.allDay) {
    let main = labels.allDay;
    // All-day ends are exclusive (a one-day event on Aug 7 ends Aug 8).
    const lastDay = addDays(end, -1);
    if (!isSameDay(start, lastDay) && lastDay > start) {
      main += ` · ${formatDayRange(start, lastDay, locale, { month: 'short', year: false })}`;
    }
    // isEventOnDay's all-day branch does half-open interval overlap against
    // [date, date+1day): it needs a midnight, not a mid-day timestamp, or
    // tomorrow's event would read as "today" from this afternoon.
    if (isEventOnDay(event, startOfDay(now), timezone)) return { main, sub: labels.today };
    // Compare midnights, not elapsed time: a Friday event on a Wednesday is
    // "in 2 days", never "tomorrow" because only ~34 hours remain.
    if (start > now) return { main, sub: formatRelativeTime(startOfDay(now), start, { locale }) };
    return { main, sub: '' };
  }

  const startLabel = formatEventTime(start, timeFormat, locale);
  const endLabel = eventEndLabel(start, end, timeFormat, locale);
  // An event that ends on a later day says which: "6:00 PM – 8:00 PM" read
  // as two hours for a sleepover that ends the next evening.
  const endDay = endLabel !== null && !isSameDay(start, end)
    ? `${end.toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' })} · `
    : '';
  const main = endLabel === null ? startLabel : `${startLabel} – ${endDay}${endLabel}`;
  if (now >= start && now < end) return { main, sub: labels.happeningNow };
  if (start > now) return { main, sub: formatRelativeTime(now, start, { locale }) };
  return { main, sub: '' };
}

interface EventDetailOverlayProps {
  event: CalendarEvent;
  variant: EventTapStyle;
  theme: FullscreenThemeTokens;
  /** Resolved event accent (calendar color, already dark-adjusted by the caller). */
  accentColor: string;
  /** Household clock preference; the time range line follows it. */
  timeFormat?: TimeFormat;
  /** Display timezone; event times are read on the same wall clock as `now`. */
  timezone?: string;
  now: Date;
  /**
   * Change and Remove, shown only for an event this wall may change.
   * Remove asks inside the sheet first; `onRemove` answers how it ended.
   * Removed closes the sheet. Turned down, or the hub out of reach, keeps
   * the ask open with the reason in it, so Remove can be pressed again. A
   * grown-up code nobody gave keeps the ask open and says nothing.
   */
  actions?: {
    onChange: () => void;
    onRemove: (scope: 'instance' | 'series') => Promise<WallRemoveResult>;
  };
  /**
   * Hiding this event from every wall and the phone, without touching the
   * calendar it is on. `hidden` is true once it went through: the sheet then
   * says so and offers Undo for as long as it stays open.
   */
  hide?: {
    hidden: boolean;
    onHide: (scope: HiddenEventScope) => Promise<WallHideResult>;
    onUndo: () => Promise<boolean>;
  };
  onClose: () => void;
}

/**
 * Tap-to-open event detail for calendar modules, in a `WallOverlay`. The
 * overlay escapes the zoom-scaled ScreenRenderer, which is exactly why every
 * size here is viewport-relative (clamp/vmin) rather than raw px: the
 * calendar behind it scales with the configured display, the overlay scales
 * with the actual viewport. The scrim keeps the tapped view visible
 * underneath for context. The description shows whole: a long one scrolls
 * with the rest of the details while Change, Remove and Close stay at the
 * foot of the panel.
 */
export function EventDetailOverlay({ event, variant, theme, accentColor, timeFormat, timezone, now, actions, hide, onClose }: EventDetailOverlayProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const [asking, setAsking] = useState<'remove' | 'hide' | null>(null);
  const [busy, setBusy] = useState(false);
  // Why the last Remove did not go through, said in the ask.
  const [removeProblem, setRemoveProblem] = useState<string | null>(null);

  /** Hide went through when this answers; the sheet stays, saying so, with Undo. */
  const runHide = async (scope: HiddenEventScope) => {
    if (!hide) return;
    setBusy(true);
    setRemoveProblem(null);
    const result = await hide.onHide(scope);
    setBusy(false);
    if (result.ok) return setAsking(null);
    // Nobody gave the grown-up code: nothing changed, nothing to say.
    if ('cancelled' in result) return;
    setRemoveProblem(('body' in result ? refusalSentence(result.body, tCore) : null) ?? tCore('refusals.failed'));
  };
  const hidden = hide?.hidden === true;

  const description = sanitizeEventDescription(event.description);
  const start = parseEventWallTime(event.start, timezone);
  const time = describeEventTime(event, now, locale, {
    allDay: t('calendar.allDay'),
    today: tCore('today'),
    happeningNow: t('event-detail.happeningNow'),
  }, timeFormat, timezone);
  const glyph = eventKindGlyph(event.kind);
  const kindLabel = eventKindLabel(event, start.getFullYear(), t, 'event-detail');

  const iconStyle: React.CSSProperties = {
    color: theme.textMuted,
    flexShrink: 0,
    marginTop: 3,
    width: 'clamp(24px, 3.7vmin, 40px)',
    height: 'clamp(24px, 3.7vmin, 40px)',
  };
  const rowGap = 'clamp(12px, 2vmin, 22px)';
  const rowMargin = 'clamp(14px, 2.4vmin, 26px)';
  const secondaryFont = 'clamp(14px, 2.4vmin, 26px)';

  const infoRow = (icon: React.ReactNode, main: React.ReactNode, sub?: string) => (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: rowGap, marginBottom: rowMargin }}>
      {icon}
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 'clamp(17px, 3vmin, 32px)', color: theme.text, lineHeight: 1.3, wordBreak: 'break-word' }}>{main}</div>
        {sub && <div style={{ fontSize: secondaryFont, color: theme.textSecondary, marginTop: 4 }}>{sub}</div>}
      </div>
    </div>
  );

  const sidePadding = 'clamp(24px, 5.9vmin, 64px)';
  // The first button's distance from what is above it. With the details' own
  // foot it adds up to the gap the buttons have always had, so an event that
  // fits looks as it always did.
  const footerGap = 'clamp(20px, 3.3vmin, 36px)';

  const details = (
    <div style={{ padding: `clamp(20px, 3.7vmin, 40px) ${sidePadding} clamp(4px, 0.7vmin, 8px)` }}>
      <div style={{
        fontSize: secondaryFont,
        letterSpacing: '0.14em',
        textTransform: 'uppercase',
        color: theme.textMuted,
        marginBottom: 'clamp(8px, 1.3vmin, 14px)',
      }}>
        {fullDateHeading(start, locale)}
      </div>
      <div style={{
        fontFamily: "var(--font-dm-serif), 'DM Serif Display', Georgia, serif",
        fontSize: 'clamp(28px, 5.4vmin, 58px)',
        lineHeight: 1.12,
        fontWeight: 400,
        color: theme.text,
        marginBottom: 'clamp(20px, 3.3vmin, 36px)',
        wordBreak: 'break-word',
      }}>
        {glyph && <span aria-hidden="true" style={{ marginRight: 'clamp(6px, 1vmin, 12px)' }}>{glyph}</span>}
        {event.title}
      </div>

      {infoRow(<Clock strokeWidth={2.2} style={iconStyle} aria-hidden="true" />, kindLabel ?? time.main, time.sub)}

      {event.location && infoRow(
        <MapPin strokeWidth={2.2} style={iconStyle} aria-hidden="true" />,
        event.location,
      )}

      {event.sourceName && (
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: rowGap, marginBottom: rowMargin }}>
          <CalendarDays strokeWidth={2.2} style={iconStyle} aria-hidden="true" />
          <div style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 'clamp(8px, 1.3vmin, 14px)',
            fontSize: secondaryFont,
            color: theme.textSecondary,
            marginTop: 7,
          }}>
            <span style={{ width: 'clamp(14px, 2vmin, 22px)', height: 'clamp(14px, 2vmin, 22px)', borderRadius: '50%', background: accentColor, flexShrink: 0 }} />
            {event.sourceName}
          </div>
        </div>
      )}

      {/* All of it: this is the one place a description can be read in full. */}
      {description && (
        <div data-testid="event-detail-description" style={{
          borderTop: `1px solid ${theme.borderSubtle}`,
          marginTop: 12,
          paddingTop: 'clamp(16px, 2.8vmin, 30px)',
          fontSize: 'clamp(15px, 2.6vmin, 28px)',
          lineHeight: 1.5,
          color: theme.textSecondary,
          whiteSpace: 'pre-line',
          wordBreak: 'break-word',
        }}>
          {description}
        </div>
      )}

      {event.repeats && infoRow(<Repeat strokeWidth={2.2} style={iconStyle} aria-hidden="true" />, t('event-detail.repeats'))}
    </div>
  );

  const buttons = (
    <div style={{ padding: `0 ${sidePadding} clamp(28px, 5.6vmin, 60px)` }}>
      {actions && asking === 'remove' && (
        <WallAskInSheet
          testId="event-detail-remove-ask"
          theme={theme}
          accentColor={accentColor}
          busy={busy}
          notice={removeProblem}
          title={t('event-detail.removeTitle', { title: event.title })}
          body={t('event-detail.removeBody', { calendar: event.sourceName ?? '' })}
          cancelLabel={t('event-detail.keepIt')}
          choices={event.repeats
            ? [
              { id: 'instance', label: t('event-detail.justThisDay'), detail: tCore('calendarChange.thisDayStays', { day: fullDateHeading(start, locale) }), tone: 'danger' },
              { id: 'series', label: t('event-detail.everyTime'), detail: tCore('calendarChange.everyTimePastFuture'), tone: 'dangerFill' },
            ]
            : [{ id: 'instance', label: t('event-detail.remove'), tone: 'dangerFill' }]}
          onPick={async (id) => {
            setBusy(true);
            setRemoveProblem(null);
            const result = await actions.onRemove(id === 'series' ? 'series' : 'instance');
            setBusy(false);
            if (result.ok) return onClose();
            // Nobody gave the grown-up code: back to the ask, nothing changed, nothing to say.
            if ('cancelled' in result) return;
            setRemoveProblem(('body' in result ? refusalSentence(result.body, tCore) : null) ?? tCore('refusals.calendarWrite.unreachable'));
          }}
          onCancel={() => {
            setAsking(null);
            setRemoveProblem(null);
          }}
        />
      )}

      {hide && asking === 'hide' && (
        <WallAskInSheet
          testId="event-detail-hide-ask"
          theme={theme}
          accentColor={accentColor}
          busy={busy}
          notice={removeProblem}
          title={t('event-detail.hideAsk')}
          cancelLabel={t('event-detail.cancel')}
          choices={[
            { id: 'event', label: t('event-detail.justThisDay'), detail: fullDateHeading(start, locale), tone: 'primary' },
            { id: 'series', label: t('event-detail.everyTime'), detail: t('event-detail.hideEveryTimeDetail'), tone: 'plain' },
          ]}
          onPick={(id) => runHide(id === 'series' ? 'series' : 'event')}
          onCancel={() => {
            setAsking(null);
            setRemoveProblem(null);
          }}
        />
      )}

      {/* Hidden: the sheet says so and keeps Undo for as long as it is open. */}
      {hidden && (
        <div
          role="status"
          data-testid="event-detail-hidden"
          style={{ marginTop: footerGap, fontSize: 'clamp(16px, 2.8vmin, 30px)', lineHeight: 1.35, color: theme.text, wordBreak: 'break-word' }}
        >
          {t('event-detail.hidden', { title: event.title })}
        </div>
      )}
      {!hidden && !asking && removeProblem && (
        <div role="alert" style={{ marginTop: footerGap, fontSize: secondaryFont, lineHeight: 1.35, color: theme.isDark ? '#f87171' : '#b91c1c' }}>{removeProblem}</div>
      )}

      {actions && !asking && !hidden && (
        <div style={{ display: 'flex', gap: 16, marginTop: footerGap }}>
          {[
            { id: 'change', label: t('event-detail.change'), icon: <Pencil strokeWidth={2.4} aria-hidden="true" style={{ width: 'clamp(18px, 3vmin, 32px)', height: 'clamp(18px, 3vmin, 32px)' }} />, onClick: actions.onChange, danger: false },
            { id: 'remove', label: t('event-detail.remove'), icon: <Trash2 strokeWidth={2.4} aria-hidden="true" style={{ width: 'clamp(18px, 3vmin, 32px)', height: 'clamp(18px, 3vmin, 32px)' }} />, onClick: () => setAsking('remove'), danger: true },
          ].map((b) => (
            <button
              key={b.id}
              type="button"
              {...wallPressProps}
              data-testid={`event-detail-${b.id}`}
              onClick={b.onClick}
              style={{
                flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 'clamp(8px, 1.3vmin, 14px)',
                minHeight: 'max(44px, clamp(56px, 8.2vmin, 88px))', borderRadius: 18, fontFamily: 'inherit', cursor: 'pointer',
                fontSize: 'clamp(16px, 2.8vmin, 30px)', fontWeight: 600,
                background: b.danger ? 'transparent' : theme.surfaceAlt,
                border: b.danger ? mixSafe(`2px solid color-mix(in srgb, ${theme.isDark ? '#f87171' : '#b91c1c'} 40%, transparent)`) : `1px solid ${theme.border}`,
                color: b.danger ? (theme.isDark ? '#f87171' : '#b91c1c') : theme.text,
              }}
            >
              {b.icon}{b.label}
            </button>
          ))}
        </div>
      )}

      {/* Close keeps its own row under Change and Remove, so a tap meant for
          Close can never land on Remove. Hide shares the row: it takes
          nothing off any calendar, and Undo is right here once it is pressed. */}
      {!asking && (() => {
        const rowButton: React.CSSProperties = {
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 'clamp(8px, 1.3vmin, 14px)',
          background: theme.surfaceAlt,
          border: `1px solid ${theme.border}`,
          color: theme.text,
          fontSize: 'clamp(16px, 2.8vmin, 30px)',
          fontWeight: 600,
          fontFamily: 'inherit',
          padding: 'clamp(14px, 2.4vmin, 26px) 0',
          borderRadius: 18,
          textAlign: 'center',
          cursor: 'pointer',
          minHeight: 44,
        };
        const iconSize = { width: 'clamp(18px, 3vmin, 32px)', height: 'clamp(18px, 3vmin, 32px)' };
        return (
          <div style={{ display: 'flex', marginTop: actions && !hidden ? 16 : hidden || removeProblem ? 16 : footerGap }}>
            {hide && !hidden && (
              <button
                type="button"
                {...wallPressProps}
                data-testid="event-detail-hide"
                disabled={busy}
                onClick={() => {
                  setRemoveProblem(null);
                  if (canHideEveryTime(event)) setAsking('hide');
                  else void runHide('event');
                }}
                style={{ ...rowButton, marginRight: 16, ...(busy ? { opacity: 0.6 } : {}) }}
              >
                <EyeOff strokeWidth={2.4} aria-hidden="true" style={iconSize} />{t('event-detail.hide')}
              </button>
            )}
            {hide && hidden && (
              <button
                type="button"
                {...wallPressProps}
                data-testid="event-detail-undo"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  const ok = await hide.onUndo();
                  setBusy(false);
                  if (!ok) setRemoveProblem(tCore('refusals.failed'));
                }}
                style={{ ...rowButton, marginRight: 16, ...(busy ? { opacity: 0.6 } : {}) }}
              >
                <Undo2 strokeWidth={2.4} aria-hidden="true" style={iconSize} />{t('event-detail.undo')}
              </button>
            )}
            <button type="button" {...wallPressProps} onClick={onClose} style={rowButton}>
              {t('event-detail.close')}
            </button>
          </div>
        );
      })()}
    </div>
  );

  return (
    <WallOverlay
      label={event.title}
      onClose={onClose}
      autoCloseMs={EVENT_DETAIL_AUTO_DISMISS_MS}
      // A removal may be waiting on the grown-up pad, a separate overlay whose
      // presses never reach this one: the countdown waits with it.
      paused={busy}
      scrim={theme.isDark ? 'rgba(0,0,0,0.62)' : 'rgba(0,0,0,0.52)'}
      style={{ fontFamily: 'var(--font-inter), Inter, system-ui, sans-serif' }}
    >
      <WallSheetPanel variant={variant} theme={theme} data-detail-style={variant} edge={accentColor} footer={buttons}>
        {details}
      </WallSheetPanel>
    </WallOverlay>
  );
}
