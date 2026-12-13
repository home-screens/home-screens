/**
 * The last day of System Health readings for each computer, kept in memory
 * for the trend lines, the Chart and the Hours view.
 *
 * One point per 5-minute slot: the warmest and busiest moment in it, and the
 * memory use at its last reading, so a short spike still shows on a line
 * drawn from 288 points. In memory only: a hub restart starts every line
 * over, and the cards say how far back theirs reaches. A day of one
 * computer is a few kilobytes.
 */

import {
  HEALTH_HISTORY_MS,
  HEALTH_SAMPLE_MS,
  memoryUsedPercent,
  type HealthReadings,
  type HealthSample,
} from './system-health';

/** Most computers a hub keeps history for, so a stream of made-up display ids cannot grow it without end. */
const MAX_COMPUTERS = 64;

const history = new Map<string, HealthSample[]>();

/** Note one reading for `key` (`hub`, or a display id for a Pi that reports itself). */
export function recordHealthSample(key: string, readings: HealthReadings, atMs: number = Date.now()): void {
  if (!Number.isFinite(atMs)) return;
  const slot = Math.floor(atMs / HEALTH_SAMPLE_MS) * HEALTH_SAMPLE_MS;
  const memory = Math.round(memoryUsedPercent(readings));
  let samples = history.get(key);
  if (!samples) {
    if (history.size >= MAX_COMPUTERS) return;
    samples = [];
    history.set(key, samples);
  }
  const last = samples[samples.length - 1];
  if (last && last.t === slot) {
    if (readings.tempC != null) last.tempC = last.tempC == null ? readings.tempC : Math.max(last.tempC, readings.tempC);
    last.busy = Math.max(last.busy, readings.busy);
    last.memory = memory;
  } else if (!last || slot > last.t) {
    samples.push({ t: slot, tempC: readings.tempC, busy: readings.busy, memory });
  } else {
    // A late report for a slot already passed: the line only moves forward.
    return;
  }
  const oldest = slot - HEALTH_HISTORY_MS;
  while (samples.length > 0 && samples[0].t <= oldest) samples.shift();
}

/** The samples for `key` from the last `hours`, oldest first. */
export function readHealthHistory(key: string, hours: number, nowMs: number = Date.now()): HealthSample[] {
  const samples = history.get(key);
  if (!samples || hours <= 0) return [];
  const from = nowMs - hours * 60 * 60_000;
  // Strictly inside the window, as the store trims: 72 slots for 6 hours, 288 for a day.
  return samples.filter((s) => s.t > from).map((s) => ({ ...s }));
}

/** Test-only reset. */
export function __resetHealthHistoryForTests(): void {
  history.clear();
}
