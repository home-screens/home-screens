'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Clock, Cpu, HardDrive, MemoryStick, Thermometer, Zap, type LucideIcon } from 'lucide-react';
import { TEXT_OPACITY } from '@/lib/constants';
import { withAlpha } from '@/lib/hex-color';
import { formatTimeOfDay, wallClockParts } from '@/lib/timezone';
import { useElementBox } from '@/hooks/useElementBox';
import { HEALTH_SAMPLE_MS, toUnit, type HealthSample, type HealthTone } from '@/lib/system-health';
import type { SystemHealthExtra, TimeFormat } from '@/types/config';
import { Sparkline, TONE_COLOR } from './health-draw';
import type { HealthModel } from './health-model';

export const READING_ICON: Record<SystemHealthExtra, LucideIcon> = {
  temperature: Thermometer,
  busy: Cpu,
  memory: MemoryStick,
  storage: HardDrive,
  power: Zap,
  uptime: Clock,
};

/** The household clock a view writes times in. */
export interface HealthClock {
  timezone?: string;
  timeFormat: TimeFormat;
  locale: string;
  nowMs: number;
}

export function timeText(ms: number, clock: HealthClock): string {
  return formatTimeOfDay(new Date(ms), { timeFormat: clock.timeFormat, locale: clock.locale, timezone: clock.timezone });
}

/** A whole hour for an axis: "6 PM" on a 12-hour clock, "18:00" on a 24-hour one (a bare "18" reads as a number). */
export function hourText(ms: number, clock: HealthClock): string {
  return formatTimeOfDay(new Date(ms), {
    timeFormat: clock.timeFormat, locale: clock.locale, timezone: clock.timezone, hourOnly: clock.timeFormat !== '24h',
  });
}

/** The start of the household's hour holding `ms`, as an instant (a zone half an hour off UTC included). */
export function hourStartOf(ms: number, clock: Pick<HealthClock, 'timezone'>): number {
  const { minuteOfDay } = wallClockParts(new Date(ms), clock.timezone);
  return ms - (minuteOfDay % 60) * 60_000 - (ms % 60_000);
}

/** The household's hour of day at `ms`, 0 to 23. */
export function wallHourOf(ms: number, clock: Pick<HealthClock, 'timezone'>): number {
  return Math.floor(wallClockParts(new Date(ms), clock.timezone).minuteOfDay / 60);
}

/**
 * How wide an element's text is for each pixel of its type size, measured in the
 * browser: big type is sized to its room from this rather than guessed from the
 * number of characters (a 1 is far narrower than an 8, "GB free" wider than "%").
 * The width scales with the type, so sizing from it settles in one pass. A
 * callback ref watched by a ResizeObserver, like `useElementBox`, so a late
 * font or a change of font measures again. The element must not be `inline`.
 * Null until it has been laid out.
 */
export function useTypeWidth<T extends HTMLElement = HTMLElement>(): [(el: T | null) => void, number | null] {
  const [perPx, setPerPx] = useState<number | null>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const attach = useCallback((el: T | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el) return;
    const measure = () => {
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (!(px > 0) || el.offsetWidth === 0) return;
      const next = el.offsetWidth / px;
      setPerPx((was) => (was != null && Math.abs(was - next) < 0.01 ? was : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(measure);
    observer.current.observe(el);
  }, []);
  return [attach, perPx];
}

/**
 * The small line across the top of a card: an icon and a name on the left, a
 * quieter label on the right. On a card too narrow for both the label wraps
 * onto a second line the header's height hides, so it drops out whole rather
 * than cutting the title short.
 */
export function HealthHeader({ icon: Icon, title, aside }: { icon: LucideIcon; title: string; aside?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between shrink-0 overflow-hidden" style={{ fontSize: '0.78em', columnGap: '0.6em', height: '1.4em', lineHeight: '1.4em' }}>
      <span className="flex items-center min-w-0 max-w-full" style={{ gap: '0.45em', opacity: TEXT_OPACITY.heading, fontWeight: 500 }}>
        <Icon size="1.15em" aria-hidden="true" style={{ flexShrink: 0 }} />
        <span className="truncate">{title}</span>
      </span>
      {aside && <span className="whitespace-nowrap" style={{ opacity: TEXT_OPACITY.dim }}>{aside}</span>}
    </div>
  );
}

/** A tinted line under a card for its most serious concern. */
export function HealthNotice({ text, tone, testId = 'system-health-notice' }: { text: string; tone: HealthTone; testId?: string }) {
  const color = TONE_COLOR[tone];
  const Icon = tone === 'hot' ? AlertTriangle : Zap;
  return (
    <div
      data-testid={testId}
      role="status"
      className="flex items-start shrink-0 rounded-lg"
      style={{
        gap: '0.5em',
        marginTop: '0.75em',
        padding: '0.5em 0.65em',
        fontSize: '0.75em',
        lineHeight: 1.35,
        background: withAlpha(color, 0.13),
        border: `1px solid ${withAlpha(color, 0.28)}`,
      }}
    >
      <Icon size="1.15em" aria-hidden="true" style={{ color, flexShrink: 0, marginTop: '0.05em' }} />
      <span>{text}</span>
    </div>
  );
}

/** The values of one reading along the history, in the card's units; nulls dropped. */
export function seriesOf(history: readonly HealthSample[], reading: 'temperature' | 'busy' | 'memory', model: HealthModel): number[] {
  if (reading === 'temperature') {
    return history.flatMap((s) => (s.tempC == null ? [] : [toUnit(s.tempC, model.unit)]));
  }
  return history.map((s) => (reading === 'busy' ? s.busy : s.memory));
}

/**
 * "Last 6 hours", or "Since 10:20 AM" while the hub has not yet watched that
 * long (it remembers in memory, so a restart starts the line over).
 */
export function windowLabel(history: readonly HealthSample[], hours: number, model: HealthModel, clock: HealthClock): string {
  const first = history[0]?.t;
  const windowStart = clock.nowMs - hours * 3_600_000;
  if (first != null && first > windowStart + 2 * HEALTH_SAMPLE_MS) {
    return model.t('system-health.trend.since', { time: timeText(first, clock) });
  }
  return model.t('system-health.trend.hours', { count: hours });
}

/** A trend line the width of its card, with its window on the left and its range on the right. */
export function TrendLine({
  values,
  color,
  label,
  rangeText,
  heightEm = 2.6,
  style,
}: {
  values: readonly number[];
  color: string;
  label: string;
  /** "151° to 159°"; drawn only once there is a line. */
  rangeText: string;
  heightEm?: number;
  style?: React.CSSProperties;
}) {
  const [ref, box] = useElementBox();
  if (values.length < 2) {
    return (
      <div className="shrink-0" style={{ fontSize: '0.68em', opacity: TEXT_OPACITY.tertiary, textAlign: 'center', ...style }}>
        {label}
      </div>
    );
  }
  return (
    <div className="shrink-0" style={style} data-testid="system-health-trend">
      <div ref={ref} style={{ height: `${heightEm}em` }}>
        <Sparkline values={values} width={box.width} height={box.height} color={color} />
      </div>
      <div className="flex justify-between" style={{ fontSize: '0.68em', opacity: TEXT_OPACITY.dim, marginTop: '0.25em', gap: '1em' }}>
        <span className="truncate">{label}</span>
        <span className="shrink-0">{rangeText}</span>
      </div>
    </div>
  );
}

/** A plain centred message inside a card: no readings, or no reading of the chosen kind. */
export function HealthMessage({ children, testId = 'system-health-message' }: { children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} className="flex-1 flex items-center justify-center text-center" style={{ padding: '0 1em' }}>
      <p style={{ fontSize: '0.85em', lineHeight: 1.4, opacity: TEXT_OPACITY.secondary, maxWidth: '18em' }}>{children}</p>
    </div>
  );
}

export function toneColor(tone: HealthTone): string {
  return TONE_COLOR[tone];
}
