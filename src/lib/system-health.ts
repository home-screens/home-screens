/**
 * The rules behind every System Health reading, shared by the wall's module,
 * the shared-state bus, the hub's `/api/display/health` and the editor's
 * Stats page, so all of them say the same thing about the same number.
 *
 * Pure: no server or browser imports. One reading is one block here (its
 * value, its band, the tone the wall paints it in), so the next reading is
 * one more block plus its words.
 *
 * The temperature bands are the Raspberry Pi's own. A Pi 4 or 5 starts
 * slowing itself down at 80 °C and never runs past 85 °C; under 70 °C is
 * ordinary for a Pi showing a wall. The Pi also says, through
 * `vcgencmd get_throttled`, when it is holding back for heat at any
 * temperature (a Pi 3 B+ does from 60 °C), and that signal wins over the
 * number.
 */

import type { HardwareStats } from './hardware-stats';

/** Below this a Pi is Cool. */
export const TEMP_COOL_BELOW_C = 50;
/** From here a Pi is Warm: fine, worth knowing. */
export const TEMP_WARM_FROM_C = 70;
/** From here a Pi 4 or 5 starts slowing itself down. */
export const TEMP_HOT_FROM_C = 80;
/** The ends of every temperature gauge and thermometer. */
export const TEMP_SCALE_C = { min: 30, max: 90 } as const;

/** Busy from here is Very busy. */
const BUSY_HIGH_FROM = 75;
/** Under this is Resting. */
const BUSY_RESTING_BELOW = 25;
/** Memory used from here is Getting full, and from the next Almost full. */
const MEMORY_FULL_FROM = { gettingFull: 85, almostFull: 95 } as const;
/** Storage free below these shares is Getting full, then Almost full. */
const STORAGE_FREE_BELOW = { gettingFull: 15, almostFull: 5 } as const;
/** Storage free below this many bytes is Almost full whatever the share. */
const STORAGE_ALMOST_FULL_BYTES = 1024 ** 3;

/**
 * A display-only Pi reports every 30 s. Four missed reports reads as "not
 * answering": long enough for a reboot or a Wi-Fi blip to pass unremarked.
 */
const HEALTH_STALE_AFTER_MS = 120_000;

/** One point a trend line is drawn from: the warmest and busiest moment of a 5-minute slot. */
export const HEALTH_SAMPLE_MS = 5 * 60_000;

/** How often a wall asks: a display-only Pi reports every 30 seconds. */
export const HEALTH_REFRESH_MS = 30_000;

/** How long the hub remembers, which is what the longest trend shows. */
export const HEALTH_HISTORY_MS = 24 * 60 * 60_000;

/** The numbers a card shows for one computer. */
export interface HealthReadings {
  /** Degrees Celsius; null where the computer has no sensor it shares. */
  tempC: number | null;
  /** How busy, 0 to 100: the one-minute load over the cores, capped at 100. */
  busy: number;
  memoryUsed: number;
  memoryTotal: number;
  storageFree: number;
  storageTotal: number;
  /** The power supply is too weak right now; null where the computer cannot tell. */
  powerWeak: boolean | null;
  /** The Pi is holding itself back for heat right now; null where it cannot tell. */
  slowedForHeat: boolean | null;
  uptimeSeconds: number | null;
  /** "Raspberry Pi 5", "Raspberry Pi 3 B+"; null on a computer that is not a Pi. */
  model: string | null;
}

/** `live` reported lately; `stale` reported once and then stopped; `none` never shares readings (a smart TV). */
export type HealthFreshness = 'live' | 'stale' | 'none';

export interface HealthComputer {
  /** The display's id, or `hub` for the hub when it is not itself a display. */
  id: string;
  /** The display's name; null for a hub with no displays set up. */
  name: string | null;
  /** This computer is the hub, Home Screens itself. */
  isHub: boolean;
  freshness: HealthFreshness;
  /** When the readings were taken (ISO); null with no readings. */
  reportedAt: string | null;
  readings: HealthReadings | null;
}

/** One 5-minute slot of history. */
export interface HealthSample {
  /** Start of the slot, ms since epoch. */
  t: number;
  /** The warmest reading in the slot, °C; null without a sensor. */
  tempC: number | null;
  /** The busiest reading in the slot, 0 to 100. */
  busy: number;
  /** Memory used at the slot's last reading, 0 to 100. */
  memory: number;
}

/** What `GET /api/display/health` answers. */
export interface HealthAnswer {
  computer: HealthComputer;
  /** Oldest first; present when asked for. */
  history?: HealthSample[];
  /** Every display, the ones that need a look first; present when asked for. */
  displays?: HealthComputer[];
}

/** The fields of a hardware report System Health reads. */
export type HealthSourceFields = Pick<HardwareStats,
  'piModel' | 'cpuCores' | 'cpuTempC' | 'load1' | 'throttled'
  | 'memoryTotal' | 'memoryFree' | 'diskTotal' | 'diskFree' | 'uptimeSeconds'>;

/**
 * What `vcgencmd get_throttled` says about right now. Bit 0 is weak power.
 * Bits 1 and 2 (clock capped, throttled) follow weak power when bit 0 is set,
 * so only without it do they mean heat; bit 3 is the soft temperature limit,
 * which is heat by definition.
 */
function decodeThrottled(raw: string | null | undefined): { powerWeak: boolean; slowedForHeat: boolean } | null {
  if (typeof raw !== 'string') return null;
  const m = /^0x([0-9a-f]+)$/i.exec(raw.trim());
  if (!m) return null;
  const bits = parseInt(m[1], 16);
  if (!Number.isFinite(bits)) return null;
  const powerWeak = (bits & 0x1) !== 0;
  const softLimit = (bits & 0x8) !== 0;
  const held = (bits & 0x6) !== 0;
  return { powerWeak, slowedForHeat: softLimit || (held && !powerWeak) };
}

/**
 * The model as a person says it: "Raspberry Pi 5 Model B Rev 1.0" is a
 * "Raspberry Pi 5", "Raspberry Pi 3 Model B Plus Rev 1.3" a "Raspberry Pi 3 B+".
 */
function shortModel(model: string | null | undefined): string | null {
  if (typeof model !== 'string') return null;
  let s = model.replace(/\0/g, '').trim();
  if (!s) return null;
  s = s.replace(/\s+Rev\s+[\w.]+$/i, '');
  s = s.replace(/\s+Model\s+([AB])\s+Plus\b/i, ' $1+');
  // The 4 and 5 come only as Model B (the 400 and 500 are keyboards and say so).
  s = s.replace(/^(Raspberry Pi [45])\s+Model\s+B$/i, '$1');
  s = s.replace(/\s+Model\s+([AB])\b/i, ' $1');
  return s;
}

function clampPercent(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, n));
}

/** The readings a hardware report gives, or null when it says nothing usable. */
export function readingsFrom(source: HealthSourceFields): HealthReadings {
  const cores = source.cpuCores > 0 ? source.cpuCores : 1;
  const flags = decodeThrottled(source.throttled?.raw);
  const memoryTotal = Math.max(0, source.memoryTotal);
  const memoryUsed = Math.max(0, memoryTotal - Math.max(0, source.memoryFree));
  return {
    tempC: typeof source.cpuTempC === 'number' && Number.isFinite(source.cpuTempC) ? source.cpuTempC : null,
    busy: Math.round(clampPercent((source.load1 / cores) * 100)),
    memoryUsed,
    memoryTotal,
    storageFree: Math.max(0, source.diskFree),
    storageTotal: Math.max(0, source.diskTotal),
    powerWeak: flags ? flags.powerWeak : null,
    slowedForHeat: flags ? flags.slowedForHeat : null,
    uptimeSeconds: typeof source.uptimeSeconds === 'number' && Number.isFinite(source.uptimeSeconds) ? source.uptimeSeconds : null,
    model: shortModel(source.piModel),
  };
}

/** `live` while reports keep coming, `stale` once they stop. */
export function freshnessOf(reportedAt: string | null | undefined, nowMs: number): Exclude<HealthFreshness, 'none'> {
  const at = typeof reportedAt === 'string' ? Date.parse(reportedAt) : NaN;
  if (!Number.isFinite(at)) return 'stale';
  return nowMs - at > HEALTH_STALE_AFTER_MS ? 'stale' : 'live';
}

/* ─── Bands ─────────────────────────────────────────── */

/** The colour family a reading is painted in. */
export type HealthTone = 'cool' | 'ok' | 'warm' | 'hot' | 'quiet';

export type TemperatureBand = 'cool' | 'normal' | 'warm' | 'hot';
export type BusyBand = 'resting' | 'working' | 'veryBusy';
export type FillBand = 'plenty' | 'gettingFull' | 'almostFull';

export function temperatureBand(tempC: number): TemperatureBand {
  if (tempC >= TEMP_HOT_FROM_C) return 'hot';
  if (tempC >= TEMP_WARM_FROM_C) return 'warm';
  if (tempC < TEMP_COOL_BELOW_C) return 'cool';
  return 'normal';
}

export function busyBand(busy: number): BusyBand {
  if (busy >= BUSY_HIGH_FROM) return 'veryBusy';
  if (busy < BUSY_RESTING_BELOW) return 'resting';
  return 'working';
}

export function memoryUsedPercent(r: Pick<HealthReadings, 'memoryUsed' | 'memoryTotal'>): number {
  return r.memoryTotal > 0 ? clampPercent((r.memoryUsed / r.memoryTotal) * 100) : 0;
}

export function storageFreePercent(r: Pick<HealthReadings, 'storageFree' | 'storageTotal'>): number {
  return r.storageTotal > 0 ? clampPercent((r.storageFree / r.storageTotal) * 100) : 100;
}

export function memoryBand(r: Pick<HealthReadings, 'memoryUsed' | 'memoryTotal'>): FillBand {
  const used = memoryUsedPercent(r);
  if (used >= MEMORY_FULL_FROM.almostFull) return 'almostFull';
  if (used >= MEMORY_FULL_FROM.gettingFull) return 'gettingFull';
  return 'plenty';
}

export function storageBand(r: Pick<HealthReadings, 'storageFree' | 'storageTotal'>): FillBand {
  if (r.storageTotal <= 0) return 'plenty';
  const free = storageFreePercent(r);
  if (free < STORAGE_FREE_BELOW.almostFull || r.storageFree < STORAGE_ALMOST_FULL_BYTES) return 'almostFull';
  if (free < STORAGE_FREE_BELOW.gettingFull) return 'gettingFull';
  return 'plenty';
}

export function temperatureTone(band: TemperatureBand): HealthTone {
  return band === 'normal' ? 'ok' : band;
}

export function busyTone(band: BusyBand): HealthTone {
  return band === 'veryBusy' ? 'warm' : 'ok';
}

export function fillTone(band: FillBand): HealthTone {
  return band === 'almostFull' ? 'hot' : band === 'gettingFull' ? 'warm' : 'ok';
}

/** Where a temperature sits on the gauge, 0 to 1. */
export function temperatureFraction(tempC: number): number {
  return Math.max(0, Math.min(1, (tempC - TEMP_SCALE_C.min) / (TEMP_SCALE_C.max - TEMP_SCALE_C.min)));
}

/* ─── What needs a look ─────────────────────────────── */

/**
 * Something about a computer worth saying, most serious first for that one
 * computer: one that has gone quiet says so before anything its last
 * readings said. Everything up to and including `memoryGettingFull` needs a
 * look; `warm` and `veryBusy` are only worth knowing. Across displays the
 * order is `ALL_CONCERNS`, where a problem happening now comes first.
 */
export type HealthConcern =
  | 'notAnswering'
  | 'hot'
  | 'slowedForHeat'
  | 'powerWeak'
  | 'storageAlmostFull'
  | 'memoryAlmostFull'
  | 'storageGettingFull'
  | 'memoryGettingFull'
  | 'warm'
  | 'veryBusy';

const ONLY_WORTH_KNOWING: ReadonlySet<HealthConcern> = new Set(['warm', 'veryBusy']);

/** Every concern about a computer, most serious first. A computer that never shares readings has none. */
export function healthConcerns(computer: Pick<HealthComputer, 'freshness' | 'readings'>): HealthConcern[] {
  const out: HealthConcern[] = [];
  if (computer.freshness === 'stale') out.push('notAnswering');
  const r = computer.readings;
  if (!r) return out;
  const band = r.tempC != null ? temperatureBand(r.tempC) : null;
  if (band === 'hot') out.push('hot');
  if (r.slowedForHeat) out.push('slowedForHeat');
  if (r.powerWeak) out.push('powerWeak');
  const storage = storageBand(r);
  const memory = memoryBand(r);
  if (storage === 'almostFull') out.push('storageAlmostFull');
  if (memory === 'almostFull') out.push('memoryAlmostFull');
  if (storage === 'gettingFull') out.push('storageGettingFull');
  if (memory === 'gettingFull') out.push('memoryGettingFull');
  if (band === 'warm') out.push('warm');
  if (busyBand(r.busy) === 'veryBusy') out.push('veryBusy');
  return out;
}

/** Whether a computer needs a grown-up to look at it. */
export function needsAttention(computer: Pick<HealthComputer, 'freshness' | 'readings'>): boolean {
  return healthConcerns(computer).some((c) => !ONLY_WORTH_KNOWING.has(c));
}

/** The Face view's mood: the most serious thing about the computer, or how warm it is when all is well. */
export type HealthMood = 'sleep' | 'hot' | 'power' | 'full' | 'warm' | 'cool' | 'ok' | 'quiet';

export function healthMood(computer: Pick<HealthComputer, 'freshness' | 'readings'>): HealthMood {
  if (computer.freshness === 'none' || !computer.readings) return 'quiet';
  const concerns = healthConcerns(computer);
  if (concerns.includes('notAnswering')) return 'sleep';
  if (concerns.includes('hot') || concerns.includes('slowedForHeat')) return 'hot';
  if (concerns.includes('powerWeak')) return 'power';
  if (concerns.some((c) => c === 'storageAlmostFull' || c === 'memoryAlmostFull' || c === 'storageGettingFull' || c === 'memoryGettingFull')) return 'full';
  if (concerns.includes('warm')) return 'warm';
  const t = computer.readings.tempC;
  return t != null && temperatureBand(t) === 'cool' ? 'cool' : 'ok';
}

/**
 * The order the Every display view lists displays in: those that need a look
 * first (most serious first), then the rest by name, then those that never
 * share readings.
 */
export function sortForAttention(computers: readonly HealthComputer[]): HealthComputer[] {
  const rank = (c: HealthComputer) => {
    if (c.freshness === 'none') return 1000;
    const first = healthConcerns(c).find((k) => !ONLY_WORTH_KNOWING.has(k));
    return first ? ALL_CONCERNS.indexOf(first) : 100;
  };
  return [...computers].sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
}

/**
 * How serious each concern is across displays, most serious first. A
 * problem happening now (too hot, slowing down, weak power, almost out of
 * room) comes before a display that has gone quiet, which may only be
 * switched off: one unplugged months ago must never keep a hot Pi off the
 * card. A disk or memory slowly filling up can wait behind the quiet one.
 */
const ALL_CONCERNS: readonly HealthConcern[] = [
  'hot', 'slowedForHeat', 'powerWeak', 'storageAlmostFull', 'memoryAlmostFull',
  'notAnswering', 'storageGettingFull', 'memoryGettingFull', 'warm', 'veryBusy',
];

/* ─── Units ─────────────────────────────────────────── */

export type TemperatureUnit = 'celsius' | 'fahrenheit';

/** A card's unit: its own choice, else the household's weather units. */
export function resolveTemperatureUnit(
  chosen: TemperatureUnit | undefined,
  weatherUnits: 'metric' | 'imperial' | undefined,
): TemperatureUnit {
  if (chosen === 'celsius' || chosen === 'fahrenheit') return chosen;
  return weatherUnits === 'metric' ? 'celsius' : 'fahrenheit';
}

/** A Celsius reading in `unit`, unrounded. */
export function toUnit(tempC: number, unit: TemperatureUnit): number {
  return unit === 'fahrenheit' ? tempC * 9 / 5 + 32 : tempC;
}

/** How many hours of history a trend setting asks for; 0 for none. */
export function trendHours(trend: 'off' | '6h' | '24h' | undefined): 0 | 6 | 24 {
  return trend === 'off' ? 0 : trend === '24h' ? 24 : 6;
}
