import {
  healthConcerns,
  type HealthComputer,
  type HealthConcern,
  type HealthReadings,
  type HealthSample,
  type HealthTone,
} from '@/lib/system-health';
import type { SystemHealthExtra, SystemHealthReading, SystemHealthView } from '@/types/config';
import { CONCERN_READING, type HealthModel } from './health-model';
import type { HealthClock } from './parts';

/** A card's settings with every default filled in. */
export interface HealthSettings {
  view: SystemHealthView;
  reading: SystemHealthReading;
  extras: SystemHealthExtra[];
  trendHours: 0 | 6 | 24;
}

export interface HealthViewProps {
  computer: HealthComputer;
  readings: HealthReadings;
  history: HealthSample[];
  settings: HealthSettings;
  model: HealthModel;
  clock: HealthClock;
  /** The card's type size in pixels (Style > Font size), which every `em` hangs off. */
  fontPx: number;
}

const HEAT: ReadonlySet<HealthConcern> = new Set(['hot', 'slowedForHeat']);

/**
 * The concern a card's notice line speaks for: heat always, the others only
 * when their reading is ticked under "Also show". Not answering has its own
 * line, so it is never the notice.
 */
export function noticeFor(computer: HealthComputer, extras: readonly SystemHealthExtra[], model: HealthModel): { text: string; tone: HealthTone } | null {
  // A Pi that says it is slowing down for heat says more than "too hot" does.
  for (const concern of ordered(healthConcerns(computer))) {
    if (concern === 'notAnswering') continue;
    const reading = CONCERN_READING[concern];
    if (!HEAT.has(concern) && (!reading || !extras.includes(reading))) continue;
    const text = model.notice(concern);
    if (!text) continue;
    const tone: HealthTone = HEAT.has(concern) || concern.endsWith('AlmostFull') ? 'hot' : 'warm';
    return { text, tone };
  }
  return null;
}

/** Slowing down for heat ahead of plain too hot; the rest as they come. */
function ordered(concerns: HealthConcern[]): HealthConcern[] {
  return concerns.includes('slowedForHeat') ? ['slowedForHeat', ...concerns.filter((c) => c !== 'slowedForHeat')] : concerns;
}

/** The main reading followed by the ticked extras, each once. */
export function orderedReadings(settings: HealthSettings): SystemHealthExtra[] {
  const out: SystemHealthExtra[] = [settings.reading];
  for (const extra of settings.extras) if (!out.includes(extra)) out.push(extra);
  return out;
}

/** The readings a trend line can follow. */
export function trendable(reading: SystemHealthExtra): reading is 'temperature' | 'busy' | 'memory' {
  return reading === 'temperature' || reading === 'busy' || reading === 'memory';
}

export type { HealthClock };
