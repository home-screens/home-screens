import { isModuleSourceId } from '@/lib/module-sources';
import { requireSource } from '@/lib/module-offer-refusal';
import { NextResponse } from 'next/server';
import { createWeatherProvider } from '@/lib/weather';
import { rebuildTodayRow, reconcileTodayRange } from '@/lib/weather/derive';
import { recordReading, readingKey, type DayRange } from '@/lib/weather/today-record';
import { forecastDate } from '@/lib/weather/daily';
import type { HourlyWeather, ForecastDay } from '@/lib/weather';
import { readConfig } from '@/lib/config';
import { cachedProxyRoute, getLocationFromConfig, requireSecret } from '@/lib/api-utils';
import { weatherProviderName } from '@/lib/weather-provider-names';
import { weatherProviderSecret } from '@/lib/weather-providers';
import { sourceLanguage } from '@/lib/weather/condition-text';
import { logger } from '@/lib/logger';

export const dynamic = 'force-dynamic';

const log = logger('weather');

interface WeatherParams {
  type: string;
  provider: string;
  location: { lat: string; lon: string } | null;
  units: string;
  timezone?: string;
  /** The language to ask the source for; unset for English or a source that takes none. */
  language?: string;
}

/**
 * Write the current reading into the record for the household's today and
 * return that day's range so far. `todayRow` is the provider's row for today,
 * passed while its forecast still starts with today, so the record can stand
 * in for it once the provider moves on. A disk problem must not cost the
 * wall its weather, so a failure here is logged and the range simply goes
 * unrecorded this poll.
 */
async function noteReading(
  p: WeatherParams,
  today: string,
  hourly: HourlyWeather[],
  todayRow: ForecastDay | undefined,
): Promise<DayRange | undefined> {
  const now = hourly[0];
  if (!p.location || !now || !Number.isFinite(now.temp)) return undefined;
  try {
    return await recordReading(readingKey(p.provider, p.location.lat, p.location.lon, p.units), today, now.temp, todayRow);
  } catch (err) {
    log.error('could not record today\'s reading:', err);
    return undefined;
  }
}

const { GET, cache } = cachedProxyRoute<unknown, WeatherParams>({
  auth: 'display',
  ttlMs: 5 * 60 * 1000,
  prepare: async (request) => {
    const { searchParams } = request.nextUrl;
    const type = searchParams.get('type') ?? 'both';

    let config;
    try { config = await readConfig(); } catch { /* config not available */ }
    const ws = config?.settings?.weather;

    const provider = searchParams.get('provider') ?? ws?.provider ?? 'openweathermap';
    // A source this hub's modules file leaves out is never called, whoever asks.
    if (isModuleSourceId(provider)) requireSource(provider);
    const location = await getLocationFromConfig(searchParams, config);
    const units = searchParams.get('units') ?? ws?.units ?? 'imperial';
    const timezone = config?.settings?.timezone
      ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

    const language = sourceLanguage(provider, config?.settings?.locale);

    return { type, provider, location, units, timezone, language };
  },
  cacheKey: ({ provider, location, units, type, timezone, language }) => {
    const lat = location?.lat ?? '_';
    const lon = location?.lon ?? '_';
    return `${provider}:${lat}:${lon}:${units}:${type}:${timezone ?? '_'}:${language ?? '_'}`;
  },
  execute: async (params) => {
    const { type, provider, location, units, timezone, language } = params;
    if (!location) {
      return NextResponse.json(
        { error: 'Missing required query params: lat, lon' },
        { status: 400 },
      );
    }

    const { lat, lon } = location;

    // Keyless providers (NOAA, Open-Meteo, Yr.no, SMHI) skip the secret lookup;
    // keyed providers (OWM, WeatherAPI, Pirate Weather, Met Office) require one.
    const secretKey = weatherProviderSecret(provider);
    let apiKey: string | undefined;
    if (secretKey) {
      const result = await requireSecret(secretKey, weatherProviderName(provider), 'weather');
      if (result instanceof NextResponse) return result;
      apiKey = result;
    }

    const weatherProvider = createWeatherProvider(provider, apiKey, { language });
    let result: Record<string, unknown>;

    if (type === 'forecast') {
      const forecast = await weatherProvider.getForecast(Number(lat), Number(lon), units, timezone);
      result = { forecast };
    } else if (type === 'hourly') {
      const hourly = await weatherProvider.getHourly(Number(lat), Number(lon), units);
      result = { hourly };
    } else {
      const [hourly, forecast] = await Promise.all([
        weatherProvider.getHourly(Number(lat), Number(lon), units),
        weatherProvider.getForecast(Number(lat), Number(lon), units, timezone),
      ]);
      // The reading is today's whatever day the forecast starts on. Late in
      // the evening a provider can have nothing left for today
      // (OpenWeatherMap's 3-hour slots run out around 9 pm), so its first day
      // is tomorrow: tonight's reading is not tomorrow's high or low, and the
      // Today row comes back from what the hub kept of it.
      const today = forecastDate(new Date(), timezone);
      const leadsWithToday = forecast[0]?.date === today;
      const seen = await noteReading(params, today, hourly, leadsWithToday ? forecast[0] : undefined);
      let days = forecast;
      if (leadsWithToday) {
        days = reconcileTodayRange(forecast, hourly, seen);
      } else if (forecast[0] && forecast[0].date > today) {
        const todayRow = rebuildTodayRow(today, hourly, seen);
        if (todayRow) days = [todayRow, ...forecast];
      }
      result = { hourly, forecast: days };
    }

    // Include minutely and alerts if the provider supports them
    if (weatherProvider.getMinutely) {
      result.minutely = await weatherProvider.getMinutely(Number(lat), Number(lon), units);
    }
    if (weatherProvider.getAlerts) {
      result.alerts = await weatherProvider.getAlerts(Number(lat), Number(lon), units);
    }

    return result;
  },
  errorMessage: 'Failed to fetch weather',
});

/** @internal */
export { GET, cache };
