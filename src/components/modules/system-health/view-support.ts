import {
  healthConcerns,
  type HealthComputer,
  type HealthConcern,
  type HealthReadings,
  type HealthSample,
  type HealthTone,
} from '@/lib/system-health';
import type { SystemHealthExtra, SystemHealthReading, SystemHealthView } from '@/types/config';
import { CONCERN_READING, type HealthModel, type ReadingFace } from './health-model';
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

/** How strongly a silent computer's last readings are drawn: still there, plainly not now. */
export const SILENT_FADE = 0.5;

/** What a card says about a computer that has stopped reporting. */
export interface Silence {
  /** For a view with room for one short word where the reading's word goes: "Not answering". */
  word: string;
  /** For a view with a line to spare: "Last heard 12 minutes ago", or "Not answering" with no time. */
  line: string;
}

/**
 * The one rule for a computer that has gone quiet, which every view follows:
 * its last readings are drawn faded, and the card says so in words, since a
 * faded number still reads as live from across the room. Null while the
 * computer reports.
 */
export function silenceOf(computer: Pick<HealthComputer, 'freshness' | 'reportedAt'>, model: HealthModel, clock: Pick<HealthClock, 'nowMs'>): Silence | null {
  if (computer.freshness !== 'stale') return null;
  return { word: model.t('system-health.concerns.notAnswering'), line: model.lastHeard(computer.reportedAt, clock.nowMs) };
}

/** The line under a card, whole, and in a few words for a card with no room for the whole advice. */
export interface HealthNoticeText {
  text: string;
  /** "Slowing down", "Power too weak", "Not answering". */
  short: string;
  tone: HealthTone;
  /** The reading the concern is about (heat is about the temperature); none for a computer gone quiet. */
  about?: SystemHealthExtra;
}

/**
 * The line under a card. A computer that has gone quiet says when it was last
 * heard from, in place of any concern: its last readings are history, and the
 * silence is the news. Otherwise the most serious concern: heat always, the
 * others only when their reading is ticked under "Also show".
 */
export function noticeFor(
  computer: HealthComputer,
  extras: readonly SystemHealthExtra[],
  model: HealthModel,
  clock: Pick<HealthClock, 'nowMs'>,
): HealthNoticeText | null {
  const silence = silenceOf(computer, model, clock);
  if (silence) return { text: silence.line, short: silence.word, tone: 'quiet' };
  // A Pi that says it is slowing down for heat says more than "too hot" does.
  for (const concern of ordered(healthConcerns(computer))) {
    if (concern === 'notAnswering') continue;
    const reading = CONCERN_READING[concern];
    if (!HEAT.has(concern) && (!reading || !extras.includes(reading))) continue;
    const text = model.notice(concern);
    if (!text) continue;
    const tone: HealthTone = HEAT.has(concern) || concern.endsWith('AlmostFull') ? 'hot' : 'warm';
    return { text, short: model.t(`system-health.concerns.${concern}`), tone, about: HEAT.has(concern) ? 'temperature' : reading };
  }
  return null;
}

/**
 * The word under a reading drawn in words, on a card with no room left for
 * its notice: the reading's own word when that already says what the notice
 * would ("Too hot" for a Pi slowing down for heat), else the notice's few
 * words in its colour ("Power too weak"), so a card too small for the advice
 * still says what needs a look.
 */
export function wordInPlaceOfNotice(face: ReadingFace, notice: HealthNoticeText | null): { word: string; tone: HealthTone } {
  if (!notice || (notice.about === face.reading && notice.tone === face.tone)) return { word: face.word, tone: face.tone };
  return { word: notice.short, tone: notice.tone };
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
