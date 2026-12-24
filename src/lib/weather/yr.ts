import type { HourlyWeather, ForecastDay, WeatherProvider } from './types';
import { fetchWithTimeout } from '@/lib/api-utils';
import type { WeatherIconName } from './icons';
import { FALLBACK_ICON } from './icons';
import { celsiusToUnit, msToWindUnit } from './units';
import { aggregateDaily, forecastDate, toForecastDay } from './daily';
import { worded } from './condition-text';
import pkg from '../../../package.json';

// ── Yr.no / MET Norway API response types ────────────────────────────
// https://api.met.no/weatherapi/locationforecast/2.0/documentation

interface YrInstantDetails {
  air_temperature?: number;
  /** Feels-like, in Celsius. Only the `complete` endpoint carries it. */
  apparent_air_temperature?: number;
  relative_humidity?: number;
  wind_speed?: number;
  /** Degrees the wind blows from. */
  wind_from_direction?: number;
  /** m/s. Only the `complete` endpoint carries it; `compact` does not. */
  wind_speed_of_gust?: number;
  air_pressure_at_sea_level?: number;
  cloud_area_fraction?: number;
}

interface YrSummary {
  symbol_code?: string;
}

interface YrPeriodDetails {
  precipitation_amount?: number;
  probability_of_precipitation?: number;
}

interface YrTimeseriesEntry {
  time: string;
  data: {
    instant: { details?: YrInstantDetails };
    next_1_hours?: { summary?: YrSummary; details?: YrPeriodDetails };
    next_6_hours?: { summary?: YrSummary; details?: YrPeriodDetails };
    next_12_hours?: { summary?: YrSummary; details?: YrPeriodDetails };
  };
}

interface YrResponse {
  properties: {
    timeseries: YrTimeseriesEntry[];
  };
}

// ── Yr symbol_code → icon vocabulary ─────────────────────────────────
// Symbol codes look like "partlycloudy_day", "fair_night", "rain",
// "snowshowers_polartwilight". We strip the daypart suffix, look up the
// base, then swap to night variants when needed.

export const SYMBOL_TO_ICON: Record<string, WeatherIconName> = {
  clearsky: 'sun',
  fair: 'cloud-sun',
  partlycloudy: 'cloud-sun',
  cloudy: 'cloud',
  fog: 'cloud-fog',
  rain: 'cloud-rain',
  rainshowers: 'cloud-rain',
  heavyrain: 'cloud-rain',
  heavyrainshowers: 'cloud-rain',
  lightrain: 'cloud-drizzle',
  lightrainshowers: 'cloud-drizzle',
  sleet: 'cloud-hail',
  sleetshowers: 'cloud-hail',
  heavysleet: 'cloud-hail',
  heavysleetshowers: 'cloud-hail',
  lightsleet: 'cloud-hail',
  lightsleetshowers: 'cloud-hail',
  snow: 'snowflake',
  snowshowers: 'snowflake',
  heavysnow: 'snowflake',
  heavysnowshowers: 'snowflake',
  lightsnow: 'snowflake',
  lightsnowshowers: 'snowflake',
  rainandthunder: 'cloud-lightning',
  rainshowersandthunder: 'cloud-lightning',
  heavyrainandthunder: 'cloud-lightning',
  heavyrainshowersandthunder: 'cloud-lightning',
  lightrainandthunder: 'cloud-lightning',
  lightrainshowersandthunder: 'cloud-lightning',
  sleetandthunder: 'cloud-lightning',
  sleetshowersandthunder: 'cloud-lightning',
  heavysleetandthunder: 'cloud-lightning',
  heavysleetshowersandthunder: 'cloud-lightning',
  lightsleetandthunder: 'cloud-lightning',
  lightsleetshowersandthunder: 'cloud-lightning',
  snowandthunder: 'cloud-lightning',
  snowshowersandthunder: 'cloud-lightning',
  heavysnowandthunder: 'cloud-lightning',
  heavysnowshowersandthunder: 'cloud-lightning',
  lightsnowandthunder: 'cloud-lightning',
  lightsnowshowersandthunder: 'cloud-lightning',
};

const NIGHT_VARIANTS: Partial<Record<WeatherIconName, WeatherIconName>> = {
  sun: 'moon',
  'cloud-sun': 'cloud-moon',
};

export function symbolToIcon(symbolCode: string | undefined): WeatherIconName {
  if (!symbolCode) return FALLBACK_ICON;
  const idx = symbolCode.lastIndexOf('_');
  const base = idx === -1 ? symbolCode : symbolCode.slice(0, idx);
  const daypart = idx === -1 ? '' : symbolCode.slice(idx + 1);
  const icon = SYMBOL_TO_ICON[base] ?? FALLBACK_ICON;
  if (daypart === 'night' || daypart === 'polartwilight') {
    return NIGHT_VARIANTS[icon] ?? icon;
  }
  return icon;
}

export function symbolDescription(symbolCode: string | undefined): string {
  if (!symbolCode) return '';
  const idx = symbolCode.lastIndexOf('_');
  const base = idx === -1 ? symbolCode : symbolCode.slice(0, idx);
  // Inject spaces around known compound tokens, ordered specific → generic so
  // "showersandthunder" splits into three words, not "showers" + "andthunder".
  return base
    .replace(/^(heavy|light)/, '$1 ')
    .replace(/^partly/, 'partly ')
    .replace(/showersandthunder/, ' showers and thunder')
    .replace(/andthunder/, ' and thunder')
    .replace(/showers/, ' showers')
    .replace(/clearsky/, 'clear sky')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * A symbol's words and, for a symbol in the list above, the key the wall
 * translates them by. A symbol MET Norway adds later still gets its English.
 */
function symbolWords(symbolCode: string | undefined): { description: string; conditionKey?: string } {
  const description = symbolDescription(symbolCode);
  const base = symbolCode?.replace(/_[^_]*$/, '') ?? '';
  return base in SYMBOL_TO_ICON ? worded(description) : { description };
}

const HOUR_MS = 3_600_000;

/**
 * The rain in the forecast, hour by hour, each hour on the household day it
 * falls in. The first two days or so are an hour apart and carry both the
 * next hour's amount and the next six hours', so adding up the six-hour
 * amounts counts every hour up to six times: the six-hour one is read only
 * where there is no hourly one. A six-hour step is spread evenly over its
 * hours, because its start is a UTC hour and it can run past the household's
 * midnight.
 */
function hourlyRain(timeseries: YrTimeseriesEntry[], timezone: string | undefined): { date: string; precipMm: number }[] {
  return timeseries.flatMap((entry) => {
    const start = new Date(entry.time).getTime();
    const oneHour = entry.data.next_1_hours?.details?.precipitation_amount;
    if (oneHour != null) return [{ date: forecastDate(new Date(start), timezone), precipMm: oneHour }];
    const sixHours = entry.data.next_6_hours?.details?.precipitation_amount;
    if (sixHours == null) return [];
    return Array.from({ length: 6 }, (_, h) => ({
      date: forecastDate(new Date(start + h * HOUR_MS), timezone),
      precipMm: sixHours / 6,
    }));
  });
}

// ── MET Norway's request rules ───────────────────────────────────────
// Their terms (revised 2026-11-05): never repeat a request before the Expires
// header, ask again with If-Modified-Since, and slow down at once on a 429.
// Locationforecast adds a minimum wait: 30 minutes inside the Nordic area,
// 3 hours everywhere else. Every hub sends the same User-Agent, so one that
// ignores this can get every Home Screens household throttled or blocked.
// https://docs.api.met.no/doc/TermsOfService.html

const NORDIC_MIN_WAIT_MS = 30 * 60_000;
const WORLD_MIN_WAIT_MS = 3 * 60 * 60_000;
const MAX_KEPT_PLACES = 64;

/**
 * The shortest wait before asking again about one place. The Nordic area is
 * a tilted box on met.no's data model page; this box sits well inside it, and
 * anywhere outside gets the longer wait, which is always allowed.
 */
function yrMinWaitMs(lat: number, lon: number): number {
  return lat >= 55.5 && lat <= 70.5 && lon >= 5 && lon <= 25 ? NORDIC_MIN_WAIT_MS : WORLD_MIN_WAIT_MS;
}

interface KeptForecast {
  /** Absent after a 429 that came before any answer. */
  data?: YrResponse;
  lastModified: string | null;
  /** No request for this place before this time. */
  notBefore: number;
}

/**
 * One forecast per place, kept until met.no allows the next request. Hours
 * and days asked for in one refresh share one request.
 */
class YrForecastStore {
  private kept = new Map<string, KeptForecast>();
  private inFlight = new Map<string, Promise<YrResponse>>();

  get(key: string, url: string, minWaitMs: number, userAgent: string): Promise<YrResponse> {
    const kept = this.kept.get(key);
    if (kept && Date.now() < kept.notBefore) {
      if (kept.data) return Promise.resolve(kept.data);
      return Promise.reject(new Error('Yr.no API error 429: waiting before asking again'));
    }
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const promise = this.load(key, url, minWaitMs, userAgent, kept).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);
    return promise;
  }

  private async load(key: string, url: string, minWaitMs: number, userAgent: string, kept?: KeptForecast): Promise<YrResponse> {
    const headers: Record<string, string> = { 'User-Agent': userAgent };
    if (kept?.data && kept.lastModified) headers['If-Modified-Since'] = kept.lastModified;
    // No retries: a retry after a 429 is exactly what the terms forbid.
    const res = await fetchWithTimeout(url, { headers, retries: 0 });
    const expires = Date.parse(res.headers.get('Expires') ?? '');
    const notBefore = Math.max(Date.now() + minWaitMs, Number.isNaN(expires) ? 0 : expires);

    if (res.status === 304 && kept?.data) {
      this.keep(key, { ...kept, notBefore });
      return kept.data;
    }
    if (res.status === 429) {
      this.keep(key, { data: kept?.data, lastModified: kept?.lastModified ?? null, notBefore });
      if (kept?.data) return kept.data;
    }
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Yr.no API error ${res.status}: ${body}`);
    }
    const data = (await res.json()) as YrResponse;
    this.keep(key, { data, lastModified: res.headers.get('Last-Modified'), notBefore });
    return data;
  }

  private keep(key: string, entry: KeptForecast) {
    this.kept.delete(key);
    this.kept.set(key, entry);
    if (this.kept.size > MAX_KEPT_PLACES) this.kept.delete(this.kept.keys().next().value as string);
  }

  /** Forget everything kept and in flight (tests). */
  clear() {
    this.kept.clear();
    this.inFlight.clear();
  }
}

// ── Yr.no provider ───────────────────────────────────────────────────

/** @internal */
export class YrProvider implements WeatherProvider {
  // MET Norway requires an identifying User-Agent in their documented format
  // (`AppName/version contact-url`). Without one, requests get a 403.
  private static USER_AGENT = `home-screens/${pkg.version} github.com/home-screens/home-screens`;
  // Kept per place until met.no allows the next request (see YrForecastStore).
  private static cache = new YrForecastStore();

  // No API key needed
  constructor() {}

  private async fetchData(lat: number, lon: number): Promise<YrResponse> {
    // MET Norway requires lat/lon to ≤4 decimals
    const latStr = lat.toFixed(4);
    const lonStr = lon.toFixed(4);
    const key = `${latStr},${lonStr}`;

    // `complete` rather than `compact`: the compact feed stops at wind speed
    // and direction, and only the complete one carries wind_speed_of_gust and
    // apparent_air_temperature.
    // Same structure, same terms, roughly twice the bytes per call.
    return YrProvider.cache.get(
      key,
      `https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=${latStr}&lon=${lonStr}`,
      yrMinWaitMs(lat, lon),
      YrProvider.USER_AGENT,
    );
  }

  async getHourly(lat: number, lon: number, units: string): Promise<HourlyWeather[]> {
    const data = await this.fetchData(lat, lon);
    const isMetric = units === 'metric';
    const nowMs = Date.now();

    return data.properties.timeseries
      .filter((entry) => new Date(entry.time).getTime() >= nowMs - 3600000)
      // A sample with no temperature is dropped, not shown as 0°: the hub
      // records the first sample as today's reading (see today-record.ts).
      .filter((entry) => entry.data.instant.details?.air_temperature != null)
      .slice(0, 48)
      .map((entry) => {
        const inst = entry.data.instant.details ?? {};
        const next1 = entry.data.next_1_hours;
        const symbol = next1?.summary?.symbol_code;

        return {
          time: entry.time,
          temp: celsiusToUnit(inst.air_temperature as number, isMetric),
          feelsLike: inst.apparent_air_temperature != null
            ? celsiusToUnit(inst.apparent_air_temperature, isMetric)
            : undefined,
          humidity: inst.relative_humidity,
          icon: symbolToIcon(symbol),
          ...symbolWords(symbol),
          windSpeed: inst.wind_speed != null
            ? Math.round(msToWindUnit(inst.wind_speed, isMetric))
            : undefined,
          windDirection: inst.wind_from_direction,
          windGust: inst.wind_speed_of_gust != null
            ? Math.round(msToWindUnit(inst.wind_speed_of_gust, isMetric))
            : undefined,
          // Only sent for the Nordic area. Left out elsewhere: a missing chance
          // read as 0 put "0%" under a rain cloud.
          precipProbability: next1?.details?.probability_of_precipitation,
          pressure: inst.air_pressure_at_sea_level != null
            ? Math.round(inst.air_pressure_at_sea_level)
            : undefined,
        };
      });
  }

  async getForecast(lat: number, lon: number, units: string, timezone?: string): Promise<ForecastDay[]> {
    const data = await this.fetchData(lat, lon);
    const isMetric = units === 'metric';

    // Group timeseries by date, then derive high/low temps and the most
    // common 6-hour symbol per day. The API's times are UTC and it names no
    // zone, so days are the household's, which the route passes in.
    const samples = data.properties.timeseries.map((entry) => {
      const inst = entry.data.instant.details ?? {};
      const next6 = entry.data.next_6_hours;
      return {
        date: forecastDate(new Date(entry.time), timezone),
        tempC: inst.air_temperature,
        humidity: inst.relative_humidity,
        windSpeedMs: inst.wind_speed,
        // Without its "_day" or "_night": the row stands for the whole day,
        // which is drawn as day, and a clear night and a clear day are one sky.
        symbol: next6?.summary?.symbol_code?.replace(/_[^_]*$/, '') || undefined,
        precipProb: next6?.details?.probability_of_precipitation,
      };
    });
    // Rain from the last step can run into a day with no reading of its own,
    // and such a day would be drawn at 0 degrees.
    const forecastDates = new Set(samples.map((sample) => sample.date));
    const days = aggregateDaily<string>(
      [...samples, ...hourlyRain(data.properties.timeseries, timezone).filter((rain) => forecastDates.has(rain.date))],
      7,
      forecastDate(new Date(Date.now()), timezone),
    );

    return days.map((day) => toForecastDay(day, isMetric, {
      icon: symbolToIcon(day.symbol),
      ...symbolWords(day.symbol),
    }));
  }
}
