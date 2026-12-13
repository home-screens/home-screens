import type { ProvidedStateKey } from './shared-state-types';
import type { TranslateFn } from '@/i18n';
import {
  memoryUsedPercent,
  needsAttention,
  storageFreePercent,
  temperatureBand,
  toUnit,
  type HealthComputer,
} from './system-health';

/**
 * How the wall's own computer is doing, on the shared state bus: published by
 * the display shell (`useSharedDisplayData`) from the same read a System
 * Health card on that wall makes, so a layout can show a "too hot" screen, a
 * rule can jump to one, or a Text module can say "{system.temperature}°"
 * whether or not a System Health card is placed.
 *
 * A display that cannot share readings (a smart TV's browser) publishes
 * nothing, and a reading the computer does not have (no temperature sensor)
 * leaves its key out.
 */
const SYSTEM_STATE_KEYS = {
  temperature: 'system.temperature',
  temperatureBand: 'system.temperature_band',
  busy: 'system.busy',
  memoryUsed: 'system.memory_used',
  storageFree: 'system.storage_free',
  powerOk: 'system.power_ok',
  attention: 'system.attention',
  uptimeDays: 'system.uptime_days',
} as const;

export const SYSTEM_STATE_KEY_LIST: readonly string[] = Object.values(SYSTEM_STATE_KEYS);

/**
 * The values for one computer, in the household's degrees. Whole numbers
 * throughout, so a numeric condition compares what the card shows.
 */
export function deriveSystemState(
  computer: Pick<HealthComputer, 'freshness' | 'readings'>,
  units: 'metric' | 'imperial',
): Record<string, string | number | boolean> {
  const r = computer.readings;
  if (!r) return {};
  const out: Record<string, string | number | boolean> = {
    [SYSTEM_STATE_KEYS.busy]: Math.round(r.busy),
    [SYSTEM_STATE_KEYS.memoryUsed]: Math.round(memoryUsedPercent(r)),
    [SYSTEM_STATE_KEYS.storageFree]: Math.round(storageFreePercent(r)),
    [SYSTEM_STATE_KEYS.attention]: needsAttention(computer),
  };
  if (r.tempC != null) {
    out[SYSTEM_STATE_KEYS.temperature] = Math.round(toUnit(r.tempC, units === 'metric' ? 'celsius' : 'fahrenheit'));
    out[SYSTEM_STATE_KEYS.temperatureBand] = temperatureBand(r.tempC);
  }
  if (r.powerWeak != null) out[SYSTEM_STATE_KEYS.powerOk] = !r.powerWeak;
  if (r.uptimeSeconds != null) out[SYSTEM_STATE_KEYS.uptimeDays] = Math.floor(r.uptimeSeconds / 86_400);
  return out;
}

/** What the editor's condition picker offers. No precondition: the hub always has readings. */
export function systemProvidedStateKeys(t: TranslateFn): ProvidedStateKey[] {
  return [
    { key: SYSTEM_STATE_KEYS.temperature, label: t('stateKeys.system.temperature'), sampleValues: ['131'] },
    { key: SYSTEM_STATE_KEYS.temperatureBand, label: t('stateKeys.system.temperatureBand'), sampleValues: ['cool', 'normal', 'warm', 'hot'] },
    { key: SYSTEM_STATE_KEYS.busy, label: t('stateKeys.system.busy'), sampleValues: ['7'] },
    { key: SYSTEM_STATE_KEYS.memoryUsed, label: t('stateKeys.system.memoryUsed'), sampleValues: ['33'] },
    { key: SYSTEM_STATE_KEYS.storageFree, label: t('stateKeys.system.storageFree'), sampleValues: ['71'] },
    { key: SYSTEM_STATE_KEYS.powerOk, label: t('stateKeys.system.powerOk'), sampleValues: ['true', 'false'] },
    { key: SYSTEM_STATE_KEYS.attention, label: t('stateKeys.system.attention'), sampleValues: ['true', 'false'] },
    { key: SYSTEM_STATE_KEYS.uptimeDays, label: t('stateKeys.system.uptimeDays'), sampleValues: ['14'] },
  ];
}
