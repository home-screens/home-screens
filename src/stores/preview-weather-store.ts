import { defaultWeatherSource } from '@/lib/module-manifest';
import { getModuleOffer } from '@/lib/module-offer-store';
import { create } from 'zustand';
import { useEditorStore } from '@/stores/editor-store';

/**
 * What the editor's weather preview learned about each source, kept where
 * the property panel can read it. `usePreviewData` fetches every source the
 * canvas needs and writes what each one sent here, so a days or hours field
 * can say "WeatherAPI.com sends 3 days" or "Pirate Weather sends 48 hours"
 * from the real answer for the real key instead of a table that would be
 * wrong for a paid plan or a generous source.
 */
export interface PreviewWeatherFacts {
  /** Forecast days each source sent on its latest preview fetch, by provider id. */
  days: Record<string, number>;
  /** Forecast hours each source sent on its latest preview fetch, by provider id. */
  hours: Record<string, number>;
  /** Whether any hour or day each source sent carried a chance of rain, by provider id. */
  rainChance: Record<string, boolean>;
}

interface PreviewWeatherState {
  forecastDays: Record<string, number>;
  forecastHours: Record<string, number>;
  rainChance: Record<string, boolean>;
  setFacts: (facts: PreviewWeatherFacts) => void;
}

export const usePreviewWeatherStore = create<PreviewWeatherState>((set) => ({
  forecastDays: {},
  forecastHours: {},
  rainChance: {},
  setFacts: ({ days, hours, rainChance }) => set({ forecastDays: days, forecastHours: hours, rainChance }),
}));

/**
 * How many forecast days `provider` sent the preview, or null while nothing
 * has landed or the fetch failed. Null means "say nothing", never a guess.
 */
export function useForecastDaysSent(provider: string): number | null {
  return usePreviewWeatherStore((s) => s.forecastDays[provider] ?? null);
}

/** How many forecast hours `provider` sent the preview, or null while unknown. */
export function useForecastHoursSent(provider: string): number | null {
  return usePreviewWeatherStore((s) => s.forecastHours[provider] ?? null);
}

/**
 * True once the household's own weather is in and brought no chance of rain
 * for any hour or day. Conditions then count it as 0% (`weather-state.ts`),
 * and the editor says so. False while nothing has landed: never a guess.
 */
export function useNoRainChance(): boolean {
  const provider = useEditorStore((s) => s.config?.settings?.weather?.provider) ?? defaultWeatherSource(getModuleOffer());
  return usePreviewWeatherStore((s) => s.rainChance[provider] === false);
}
