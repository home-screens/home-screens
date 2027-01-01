import { defaultWeatherSource } from '@/lib/module-manifest';
import { getModuleOffer } from '@/lib/module-offer-store';
import { getAllScreens } from '@/lib/display-filter';
import { resolveProvider } from '@/lib/module-props';
import type { ScreenConfiguration } from '@/types/config';

/** Weather providers whose payloads are needed by the editor canvas. */
export function previewWeatherProviders(
  config: ScreenConfiguration | null | undefined,
): string[] {
  if (!config) return [];

  const globalProvider = config.settings.weather.provider ?? defaultWeatherSource(getModuleOffer());
  const providers = new Set<string>([globalProvider]);

  // Every weather-bound module may name its own source; the rest resolve to
  // the household source, which is already in the set.
  for (const screen of getAllScreens(config)) {
    for (const mod of screen.modules) {
      providers.add(resolveProvider(mod, globalProvider));
    }
  }

  return Array.from(providers).sort();
}