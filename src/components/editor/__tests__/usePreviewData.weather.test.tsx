// @vitest-environment jsdom

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/stores/editor-store';
import { usePreviewWeatherStore } from '@/stores/preview-weather-store';
import { sharedStateStore } from '@/lib/shared-state-store';
import { WEATHER_STATE_KEYS } from '@/lib/weather-state';
import type { ScreenConfiguration } from '@/types/config';
import { usePreviewData } from '../usePreviewData';

const mocks = vi.hoisted(() => ({
  notes: null as { notes: unknown[] } | null,
  editorFetch: vi.fn(),
  secretStatus: {
    status: {},
    loading: false,
    error: false,
    hasStatus: true,
  },
}));

vi.mock('@/lib/editor-fetch', () => ({ editorFetch: mocks.editorFetch }));
// The notes board read: the real hook needs the app's translation provider.
vi.mock('@/hooks/useFetchData', () => ({ useFetchData: () => [mocks.notes, null, null] }));
vi.mock('@/hooks/useSecretStatus', () => ({ useSecretStatus: () => mocks.secretStatus }));
vi.mock('../useCalendarFetchQuery', () => ({ useCalendarFetchQuery: () => '' }));

function makeConfig(): ScreenConfiguration {
  return {
    settings: {
      weather: { provider: 'open-meteo', units: 'metric' },
    },
    screens: [{
      id: 'home',
      name: 'Home',
      modules: [{ type: 'weather', config: { provider: 'global' } }],
    }],
  } as unknown as ScreenConfiguration;
}

describe('usePreviewData weather requests', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.editorFetch.mockImplementation(async () =>
      new Response(JSON.stringify({ hourly: [], forecast: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
    useEditorStore.setState({ config: makeConfig() });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    mocks.editorFetch.mockReset();
    mocks.secretStatus.status = {};
  });

  it('does not probe unused regional providers', async () => {
    renderHook(() => usePreviewData());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    const weatherUrls = mocks.editorFetch.mock.calls
      .map(([url]) => String(url))
      .filter((url) => url.startsWith('/api/weather'));

    expect(weatherUrls).toEqual(['/api/weather?provider=open-meteo']);
  });

  it('tells the property panel how many forecast days and hours each source sent', async () => {
    const forecast = [{ date: '2026-10-18' }, { date: '2026-10-19' }, { date: '2026-10-20' }];
    const hour = { temp: 10, description: 'Clear sky', icon: 'sun', precipProbability: 0 };
    const hourly = [{ ...hour, time: '2026-10-18T12:00:00Z' }, { ...hour, time: '2026-10-18T13:00:00Z' }];
    mocks.editorFetch.mockImplementation(async () =>
      new Response(JSON.stringify({ hourly, forecast }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
    renderHook(() => usePreviewData());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(usePreviewWeatherStore.getState().forecastDays).toEqual({ 'open-meteo': 3 });
    expect(usePreviewWeatherStore.getState().forecastHours).toEqual({ 'open-meteo': 2 });
    // A chance of 0 is a chance.
    expect(usePreviewWeatherStore.getState().rainChance).toEqual({ 'open-meteo': true });
  });

  it.each([
    ['no hour or day has one', [{}], [{}], { 'open-meteo': false }],
    ['only a day has one', [{}], [{ precipProbability: 0 }], { 'open-meteo': true }],
    ['the answer is empty', [], [], {}],
  ])('knows whether the source sends a chance of rain: %s', async (_, hours, days, expected) => {
    mocks.editorFetch.mockImplementation(async () =>
      new Response(JSON.stringify({
        hourly: hours.map((h) => ({ time: '2026-10-18T12:00:00Z', temp: 10, description: 'Rain', icon: 'cloud-rain', ...h })),
        forecast: days.map((d) => ({ date: '2026-10-18', ...d })),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    renderHook(() => usePreviewData());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(usePreviewWeatherStore.getState().rainChance).toEqual(expected);
  });

  it('puts the household weather facts on the editor bus so the canvas can read them', async () => {
    // The canvas Text module reads tokens and looks from this tab's bus; the
    // wall publishes these from its own fetch, so without this the wall showed
    // a weather look the canvas never did.
    const hour = { temp: 71, description: 'Clear sky', icon: 'sun', precipProbability: 10 };
    const hourly = [{ ...hour, time: new Date(Date.now() + 60_000).toISOString() }];
    mocks.editorFetch.mockImplementation(async () =>
      new Response(JSON.stringify({ hourly, forecast: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
    const { unmount } = renderHook(() => usePreviewData());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(sharedStateStore.snapshot().get(WEATHER_STATE_KEYS.temperature)?.value).toBe('71');
    expect(sharedStateStore.snapshot().get(WEATHER_STATE_KEYS.condition)?.value).toBe('clear');
    unmount();
  });

  it('does not report a missing key for an unused provider whose key is saved', async () => {
    mocks.secretStatus.status = { pirateweather_key: true };
    const { result } = renderHook(() => usePreviewData());

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(result.current.weatherErrors.pirateweather).toBeUndefined();
    expect(result.current.weatherErrors.weatherapi).toMatchObject({ kind: 'setup' });
  });
});