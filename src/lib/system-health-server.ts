/**
 * Answers `GET /api/display/health`: whose readings a System Health card
 * shows, and the readings themselves.
 *
 * Which computer is which:
 * - A display-only Pi reports itself through `scripts/reporter.sh`, kept on
 *   its display status (`hwStats`).
 * - The hub reads its own (`getLocalHealthStats`). With displays set up, the
 *   display `/display` renders (`findMainDisplay`) is the hub's own screen;
 *   with none, the one wall is.
 * - Any other display that has never reported is a browser that cannot share
 *   readings, such as a smart TV's.
 *
 * Nothing here names the computer on the network: no hostname, address or
 * package list goes to a wall.
 */

import type { ScreenConfiguration } from '@/types/config';
import { findMainDisplay } from './display-filter';
import { getDisplayStatus } from './display-commands';
import { getLocalHealthStats } from './hardware-stats-server';
import { readHealthHistory, recordHealthSample } from './system-health-history';
import {
  HEALTH_SAMPLE_MS,
  freshnessOf,
  readingsFrom,
  sortForAttention,
  type HealthAnswer,
  type HealthComputer,
} from './system-health';
import type { HardwareStats } from './hardware-stats';

/** The history key of the hub's own readings, whatever display shows them. */
const HUB_HISTORY_KEY = 'hub';

/** Which computer a card asked for. */
export type HealthTarget =
  | { kind: 'self'; displayId: string | undefined }
  | { kind: 'hub' }
  | { kind: 'display'; displayId: string };

let samplerStarted = false;

/**
 * Keep the hub's own trend line filling while no wall is asking (a hub whose
 * wall sleeps at night still has a line in the morning). Started by the first
 * health read rather than at boot, so a hub nobody looks at never samples.
 * Unref'd so it never holds the process open.
 */
function ensureHubSampler(): void {
  if (samplerStarted) return;
  samplerStarted = true;
  const timer = setInterval(() => {
    void hubReadings().catch(() => undefined);
  }, HEALTH_SAMPLE_MS);
  timer.unref?.();
}

async function hubReadings() {
  const stats = await getLocalHealthStats();
  const readings = readingsFrom(stats);
  recordHealthSample(HUB_HISTORY_KEY, readings, Date.parse(stats.reportedAt));
  return { stats, readings };
}

/** Note a display-only Pi's report for its trend line. Called by the reporter's route. */
export function recordReporterSample(displayId: string, hwStats: HardwareStats): void {
  recordHealthSample(displayId, readingsFrom(hwStats), Date.parse(hwStats.reportedAt));
}

async function hubComputer(config: ScreenConfiguration): Promise<{ computer: HealthComputer; historyKey: string }> {
  const main = findMainDisplay(config.displays);
  const { stats, readings } = await hubReadings();
  return {
    computer: {
      id: main?.id ?? HUB_HISTORY_KEY,
      name: main?.name ?? null,
      isHub: true,
      freshness: 'live',
      reportedAt: stats.reportedAt,
      readings,
    },
    historyKey: HUB_HISTORY_KEY,
  };
}

/** One display's computer: its own report, else the hub's when it is the hub's screen, else none. */
async function displayComputer(
  config: ScreenConfiguration,
  displayId: string,
  nowMs: number,
): Promise<{ computer: HealthComputer; historyKey: string }> {
  const displays = config.displays ?? [];
  const node = displays.find((d) => d.id === displayId);
  const reported = getDisplayStatus(displayId)?.hwStats;
  if (node && reported) {
    return {
      computer: {
        id: displayId,
        name: node.name,
        isHub: false,
        freshness: freshnessOf(reported.reportedAt, nowMs),
        reportedAt: reported.reportedAt,
        readings: readingsFrom(reported),
      },
      historyKey: displayId,
    };
  }
  if (node && findMainDisplay(displays)?.id === displayId) return hubComputer(config);
  return {
    computer: { id: displayId, name: node?.name ?? null, isHub: false, freshness: 'none', reportedAt: null, readings: null },
    historyKey: displayId,
  };
}

async function resolveComputer(
  config: ScreenConfiguration,
  target: HealthTarget,
  nowMs: number,
): Promise<{ computer: HealthComputer; historyKey: string }> {
  // With no displays set up there is one computer: the hub, and its wall.
  if (!config.displays || config.displays.length === 0) return hubComputer(config);
  if (target.kind === 'hub') return hubComputer(config);
  if (target.kind === 'display') return displayComputer(config, target.displayId, nowMs);
  const id = target.displayId ?? findMainDisplay(config.displays)?.id;
  return id ? displayComputer(config, id, nowMs) : hubComputer(config);
}

export interface HealthQuery {
  target: HealthTarget;
  /** Hours of history to include; 0 for none. */
  historyHours: number;
  /** Include every display, for the Every display view. */
  allDisplays: boolean;
}

export async function answerHealth(
  config: ScreenConfiguration,
  query: HealthQuery,
  nowMs: number = Date.now(),
): Promise<HealthAnswer> {
  ensureHubSampler();
  const { computer, historyKey } = await resolveComputer(config, query.target, nowMs);
  const answer: HealthAnswer = { computer };
  if (query.historyHours > 0) answer.history = readHealthHistory(historyKey, query.historyHours, nowMs);
  if (query.allDisplays) {
    const displays = config.displays ?? [];
    const all = displays.length === 0
      ? [computer]
      : await Promise.all(displays.map(async (d) => (await displayComputer(config, d.id, nowMs)).computer));
    answer.displays = sortForAttention(all);
  }
  return answer;
}

/** Test-only reset. */
export function __resetHealthSamplerForTests(): void {
  samplerStarted = false;
}
