'use client';

import { useMemo } from 'react';
import { useFormattingLocale, useTranslate, formatNumber, formatRelativeTime } from '@/i18n';
import { formatBytes } from '@/lib/format-bytes';
import {
  TEMP_HOT_FROM_C,
  TEMP_SCALE_C,
  TEMP_WARM_FROM_C,
  busyBand,
  busyTone,
  fillTone,
  memoryBand,
  memoryUsedPercent,
  storageBand,
  storageFreePercent,
  temperatureBand,
  temperatureFraction,
  temperatureTone,
  toUnit,
  type HealthComputer,
  type HealthConcern,
  type HealthReadings,
  type HealthTone,
  type TemperatureUnit,
} from '@/lib/system-health';
import type { SystemHealthReading } from '@/types/config';
import { BUSY_STOPS, FILL_STOPS, TEMP_STOPS, type GradientStops } from './health-draw';

/** One reading, ready to draw: the number, its unit, its plain word and colour, where it sits on a gauge. */
export interface ReadingFace {
  reading: SystemHealthReading;
  label: string;
  /** "153", "7", "41". */
  value: string;
  /** "°F", "%", "GB free". */
  unit: string;
  word: string;
  tone: HealthTone;
  fraction: number;
  stops: GradientStops;
  /** A line of detail: "1.3 of 4 GB used". Blank when there is none. */
  detail: string;
  /** What a small tile says under its ring while all is well: the word, or "41 GB free", "1.3 of 4 GB". */
  short: string;
  /** Band edges on the gauge, 0 to 1. */
  ticks: number[];
}

/** The concerns a notice line speaks for, mapped to its words. */
const NOTICE_KEYS: Partial<Record<HealthConcern, string>> = {
  slowedForHeat: 'system-health.notices.slowedForHeat',
  hot: 'system-health.notices.hot',
  powerWeak: 'system-health.notices.powerWeak',
  storageAlmostFull: 'system-health.notices.storageAlmostFull',
  storageGettingFull: 'system-health.notices.storageGettingFull',
  memoryAlmostFull: 'system-health.notices.memoryAlmostFull',
  memoryGettingFull: 'system-health.notices.memoryGettingFull',
};

/** Which "also show" reading a concern belongs to, so an unticked reading raises no notice. */
export const CONCERN_READING: Partial<Record<HealthConcern, 'power' | 'storage' | 'memory'>> = {
  powerWeak: 'power',
  storageAlmostFull: 'storage',
  storageGettingFull: 'storage',
  memoryAlmostFull: 'memory',
  memoryGettingFull: 'memory',
};

/**
 * The words and numbers every System Health view draws from, in the wall's
 * language and the card's temperature unit.
 */
export function useHealthModel(unit: TemperatureUnit) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();

  return useMemo(() => {
    const unitSymbol = unit === 'fahrenheit' ? '°F' : '°C';
    const whole = (n: number) => formatNumber(Math.round(n), { locale, maximumFractionDigits: 0 });
    /** A Celsius reading in the card's unit, as a whole number: "153". */
    const temp = (tempC: number) => whole(toUnit(tempC, unit));
    /** With its degree sign: "153°". */
    const tempDeg = (tempC: number) => `${temp(tempC)}°`;
    const bytes = (n: number) => formatBytes(n, locale);
    /**
     * An amount and the whole it is part of, sharing a unit when they can:
     * "1.3 of 4 GB" rather than "1.3 GB of 4.0 GB". A whole number total
     * drops its ".0".
     */
    const pair = (used: number, total: number): { used: string; total: string } => {
      const split = (text: string) => {
        const at = text.lastIndexOf(' ');
        return { number: text.slice(0, at), unit: text.slice(at + 1) };
      };
      const u = split(bytes(used));
      const tt = split(bytes(total));
      const value = Number(tt.number.replace(',', '.'));
      const totalNumber = Number.isFinite(value) && Math.abs(value - Math.round(value)) < 0.05 ? whole(value) : tt.number;
      return u.unit === tt.unit
        ? { used: u.number, total: `${totalNumber} ${tt.unit}` }
        : { used: bytes(used), total: `${totalNumber} ${tt.unit}` };
    };

    function onFor(seconds: number): string {
      const days = Math.floor(seconds / 86_400);
      if (days >= 1) return t('system-health.onFor.days', { count: days });
      const hours = Math.floor(seconds / 3600);
      if (hours >= 1) return t('system-health.onFor.hours', { count: hours });
      return t('system-health.onFor.minutes', { count: Math.max(1, Math.floor(seconds / 60)) });
    }

    /** Time on as a number and its unit, for a row that puts the number on the right. */
    function uptimeParts(seconds: number): { value: string; unit: string } {
      const days = Math.floor(seconds / 86_400);
      if (days >= 1) return { value: whole(days), unit: t('system-health.uptimeUnit.days', { count: days }) };
      const hours = Math.floor(seconds / 3600);
      if (hours >= 1) return { value: whole(hours), unit: t('system-health.uptimeUnit.hours', { count: hours }) };
      const minutes = Math.max(1, Math.floor(seconds / 60));
      return { value: whole(minutes), unit: t('system-health.uptimeUnit.minutes', { count: minutes }) };
    }

    function face(reading: SystemHealthReading, r: HealthReadings): ReadingFace | null {
      const label = t(`system-health.readings.${reading}`);
      if (reading === 'temperature') {
        if (r.tempC == null) return null;
        const band = temperatureBand(r.tempC);
        return {
          reading, label,
          value: temp(r.tempC),
          unit: unitSymbol,
          word: t(`system-health.temperature.${band}`),
          tone: temperatureTone(band),
          fraction: temperatureFraction(r.tempC),
          stops: TEMP_STOPS,
          detail: '',
          short: t(`system-health.temperature.${band}`),
          ticks: [temperatureFraction(TEMP_WARM_FROM_C), temperatureFraction(TEMP_HOT_FROM_C)],
        };
      }
      if (reading === 'busy') {
        const band = busyBand(r.busy);
        return {
          reading, label,
          value: whole(r.busy),
          unit: '%',
          word: t(`system-health.busy.${band}`),
          tone: busyTone(band),
          fraction: r.busy / 100,
          stops: BUSY_STOPS,
          detail: r.uptimeSeconds != null ? onFor(r.uptimeSeconds) : '',
          short: t(`system-health.busy.${band}`),
          ticks: [0.75],
        };
      }
      if (reading === 'memory') {
        const band = memoryBand(r);
        const used = memoryUsedPercent(r);
        return {
          reading, label,
          value: whole(used),
          unit: '%',
          word: t(`system-health.memory.${band}`),
          tone: fillTone(band),
          fraction: used / 100,
          stops: FILL_STOPS,
          detail: t('system-health.usedOf', pair(r.memoryUsed, r.memoryTotal)),
          short: t('system-health.amountOf', pair(r.memoryUsed, r.memoryTotal)),
          ticks: [0.85],
        };
      }
      const band = storageBand(r);
      const [number, size] = bytes(r.storageFree).split(' ');
      return {
        reading, label,
        value: number,
        unit: `${size} ${t('system-health.free')}`,
        word: t(`system-health.storage.${band}`),
        tone: fillTone(band),
        fraction: 1 - storageFreePercent(r) / 100,
        stops: FILL_STOPS,
        detail: t('system-health.usedOf', pair(Math.max(0, r.storageTotal - r.storageFree), r.storageTotal)),
        short: t('system-health.storageFree', { size: bytes(r.storageFree) }),
        ticks: [0.85],
      };
    }

    /** The notice under a card for its most serious concern, or null. */
    function notice(concern: HealthConcern | undefined): string | null {
      const key = concern ? NOTICE_KEYS[concern] : undefined;
      return key ? t(key) : null;
    }

    function lastHeard(reportedAt: string | null, nowMs: number): string {
      const at = reportedAt ? Date.parse(reportedAt) : NaN;
      if (!Number.isFinite(at)) return t('system-health.concerns.notAnswering');
      // From now back to the report: "12 minutes ago".
      return t('system-health.lastHeard', { ago: formatRelativeTime(nowMs, at, { locale }) });
    }

    /** "Kitchen", or "Home Screens" for a hub with no displays. */
    function nameOf(computer: Pick<HealthComputer, 'name' | 'isHub'>): string {
      return computer.name ?? t('system-health.homeScreens');
    }

    return {
      t, locale, unit, unitSymbol, temp, tempDeg, whole, bytes, onFor, uptimeParts, face, notice, lastHeard, nameOf,
      scale: TEMP_SCALE_C,
    };
  }, [t, locale, unit]);
}

export type HealthModel = ReturnType<typeof useHealthModel>;
