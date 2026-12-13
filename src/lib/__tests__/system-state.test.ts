import { describe, expect, it } from 'vitest';
import { SYSTEM_STATE_KEY_LIST, deriveSystemState, systemProvidedStateKeys } from '../system-state';
import type { HealthComputer, HealthReadings } from '../system-health';

const GB = 1024 ** 3;

function computer(r: Partial<HealthReadings> | null = {}, freshness: HealthComputer['freshness'] = 'live'): HealthComputer {
  return {
    id: 'kitchen', name: 'Kitchen', isHub: true, freshness, reportedAt: '2026-12-13T12:00:00.000Z',
    readings: r === null ? null : {
      tempC: 55.4, busy: 7, memoryUsed: 1 * GB, memoryTotal: 4 * GB, storageFree: 41 * GB, storageTotal: 58 * GB,
      powerWeak: false, slowedForHeat: false, uptimeSeconds: 14 * 86_400 + 500, model: 'Raspberry Pi 5', ...r,
    },
  };
}

describe('system state keys', () => {
  it('publishes whole numbers in the household degrees', () => {
    expect(deriveSystemState(computer(), 'imperial')).toEqual({
      'system.temperature': 132,
      'system.temperature_band': 'normal',
      'system.busy': 7,
      'system.memory_used': 25,
      'system.storage_free': 71,
      'system.power_ok': true,
      'system.attention': false,
      'system.uptime_days': 14,
    });
    expect(deriveSystemState(computer(), 'metric')['system.temperature']).toBe(55);
  });

  it('says it needs a look for a weak power supply, and that the power is not fine', () => {
    const facts = deriveSystemState(computer({ powerWeak: true }), 'metric');
    expect(facts['system.power_ok']).toBe(false);
    expect(facts['system.attention']).toBe(true);
  });

  it('leaves out what the computer cannot tell, and everything for one that never shares', () => {
    const facts = deriveSystemState(computer({ tempC: null, powerWeak: null, uptimeSeconds: null }), 'metric');
    expect(Object.keys(facts)).not.toContain('system.temperature');
    expect(Object.keys(facts)).not.toContain('system.temperature_band');
    expect(Object.keys(facts)).not.toContain('system.power_ok');
    expect(Object.keys(facts)).not.toContain('system.uptime_days');
    expect(deriveSystemState(computer(null, 'none'), 'metric')).toEqual({});
  });

  it('offers every key it publishes in the editor', () => {
    const offered = systemProvidedStateKeys((key) => key).map((k) => k.key);
    expect(offered.sort()).toEqual([...SYSTEM_STATE_KEY_LIST].sort());
  });
});
