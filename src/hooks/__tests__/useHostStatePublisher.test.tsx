// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useHostStatePublisher, type HostStateInput } from '../useHostStatePublisher';
import { sharedStateStore } from '@/lib/shared-state-store';
import { evaluateVisibility } from '@/lib/schedule';
import { WEATHER_STATE_KEYS as K } from '@/lib/weather-state';
import type { ModuleVisibility } from '@/types/config';

const NOW = new Date('2026-08-20T20:30:00Z');

function publish(chance: number | undefined) {
  const input: HostStateInput = {
    weather: { hourly: [{ time: NOW.toISOString(), temp: 70, icon: 'cloud-rain', description: 'Heavy rain', precipProbability: chance }], forecast: [] },
    weatherUnits: 'imperial', calendarEvents: null, notes: null, family: null, system: null, timezone: 'UTC', timeFormat: '12h', locale: 'en-US',
  };
  return input;
}

const rainLikely = { kind: 'numeric', sourceKey: K.precipChanceToday, above: 30, aboveInclusive: true } as const;
const visible = (visibility: ModuleVisibility) => evaluateVisibility(visibility, sharedStateStore.snapshot(), NOW);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  cleanup();
  for (const key of Object.values(K)) sharedStateStore.clearKey(key);
  vi.advanceTimersByTime(60_000);
  vi.useRealTimers();
});

describe('useHostStatePublisher, a chance of rain the source does not send', () => {
  const above = (limit: number) => ({ kind: 'numeric', sourceKey: K.temperature, above: limit }) as const;

  // The answers a card saved before the weather cards stopped drawing "0%"
  // has always had. One that turned to "unknown" would hide the card for good.
  it.each<[string, boolean, ModuleVisibility['conditions']]>([
    ['rain likely', false, [rainLikely]],
    ['unless rain is likely', true, [{ kind: 'not', conditions: [rainLikely] }]],
    ['chance now below 30', true, [{ kind: 'numeric', sourceKey: K.precipChanceNow, below: 30 }]],
    ['chance in the next hours below 30', true, [{ kind: 'numeric', sourceKey: K.precipChanceNextHours, below: 30 }]],
    ['rain likely or warm, and it is warm', true, [{ kind: 'or', conditions: [rainLikely, above(60)] }]],
    ['rain likely or hot, and it is not', false, [{ kind: 'or', conditions: [rainLikely, above(90)] }]],
    ['neither rain likely nor hot', true, [{ kind: 'not', conditions: [rainLikely, above(90)] }]],
  ])('%s: %s, whatever the card does before data arrives', (_, shown, conditions) => {
    renderHook(() => useHostStatePublisher(publish(undefined)));
    for (const whenUnknown of [undefined, 'show', 'hide'] as const) {
      expect(visible({ conditions, ...(whenUnknown ? { whenUnknown } : {}) })).toBe(shown);
    }
  });

  it('is unknown only while there is no weather at all', () => {
    const { rerender } = renderHook((input: HostStateInput) => useHostStatePublisher(input), { initialProps: { ...publish(undefined), weather: null } as HostStateInput });
    expect(sharedStateStore.snapshot().has(K.precipChanceToday)).toBe(false);
    rerender(publish(undefined));
    expect(sharedStateStore.snapshot().get(K.precipChanceToday)?.value).toBe('0');
    rerender(publish(80));
    expect(visible({ conditions: [rainLikely] })).toBe(true);
  });
});
