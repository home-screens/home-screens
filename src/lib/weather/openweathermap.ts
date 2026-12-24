import type { HourlyWeather, ForecastDay, WeatherProvider } from './types';
import { fetchKeyedWeatherJSON } from './fetch';
import { SetupError } from '@/lib/api-utils';
import { OWM_ICON_MAP, FALLBACK_ICON } from './icons';
import { average, forecastDate } from './daily';
import { mmToPrecipUnit, msToWindUnit } from './units';
import { mapDescriptionToCondition } from './derive';

/**
 * OpenWeatherMap writes its condition words in lower case ("broken clouds")
 * where every other source sends a sentence ("Partly cloudy"), so a view
 * that prints the words as received showed a lower-case headline for this
 * source alone. Only the first letter moves; the rest is as sent.
 */
function sentenceCase(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

// ── OpenWeatherMap API response types ────────────────────────────────

interface OWMWeatherEntry {
  id: number;
  main: string;
  description: string;
  icon: string;
}

interface OWMMain {
  temp: number;
  feels_like: number;
  humidity: number;
  temp_min: number;
  temp_max: number;
  pressure: number;
}

interface OWMWind {
  speed: number;
  deg: number;
  /** Same unit as `speed`; absent in calm conditions. */
  gust?: number;
}

interface OWMCurrentResponse {
  dt: number;
  main: OWMMain;
  weather: OWMWeatherEntry[];
  wind: OWMWind;
}

interface OWMForecastEntry {
  dt: number;
  main: OWMMain;
  weather: OWMWeatherEntry[];
  wind: OWMWind;
  pop?: number;
  rain?: { '3h'?: number };
}

interface OWMForecastResponse {
  list: OWMForecastEntry[];
  /** `timezone` is the location's current offset from UTC in seconds. */
  city?: { timezone?: number };
}

// ── Helpers ──────────────────────────────────────────────────────────

interface DayAccumulator {
  temps: number[];
  icons: string[];
  descs: string[];
  humidity: number[];
  wind: number[];
  pop: number[];
  rain: number;
}

/** Group entries into the location's calendar days; `zone` is an offset in seconds or an IANA zone. */
function groupByDate(entries: OWMForecastEntry[], zone: number | string | undefined): Map<string, DayAccumulator> {
  const dayMap = new Map<string, DayAccumulator>();
  for (const entry of entries) {
    const date = forecastDate(new Date(entry.dt * 1000), zone);
    if (!dayMap.has(date)) {
      dayMap.set(date, { temps: [], icons: [], descs: [], humidity: [], wind: [], pop: [], rain: 0 });
    }
    const day = dayMap.get(date)!;
    day.temps.push(entry.main.temp);
    day.humidity.push(entry.main.humidity);
    day.wind.push(entry.wind?.speed ?? 0);
    if (entry.pop != null) day.pop.push(entry.pop * 100);
    day.rain += entry.rain?.['3h'] ?? 0;
    const weather = entry.weather?.[0];
    day.icons.push(weather?.icon ?? '');
    day.descs.push(sentenceCase(weather?.description ?? ''));
  }
  return dayMap;
}

function aggregateDay(date: string, day: DayAccumulator, units: string, mapIcon: (icon: string) => string): ForecastDay {
  // Unlike the hourly-timeseries providers (yr/smhi, see daily.ts), OWM's
  // 3-hourly data uses the middle-of-day entry as the representative
  // icon/description rather than the most frequent symbol; deliberate, since
  // with ≤8 samples/day the midday entry beats a frequency count.
  return {
    date,
    high: Math.round(Math.max(...day.temps)),
    low: Math.round(Math.min(...day.temps)),
    icon: mapIcon(day.icons[Math.floor(day.icons.length / 2)] ?? ''),
    description: day.descs[Math.floor(day.descs.length / 2)] ?? '',
    precipProbability: day.pop.length > 0 ? Math.round(Math.max(...day.pop)) : undefined,
    precipAmount: units === 'imperial' ? Math.round(mmToPrecipUnit(day.rain, false) * 100) / 100 : Math.round(day.rain * 10) / 10,
    humidity: Math.round(average(day.humidity) ?? 0),
    windSpeed: Math.round(windToUnit(average(day.wind) ?? 0, units)),
  };
}

/** OWM wind: m/s under `metric`, mph under `imperial`. Modules expect km/h or mph. */
function windToUnit(speed: number, units: string): number {
  return units === 'metric' ? msToWindUnit(speed, true) : speed;
}

/** How long one entry of the forecast list stands for. */
const SLOT_SECONDS = 3 * 60 * 60;

/** OWM sends the chance of rain as 0 to 1; modules expect 0 to 100. */
function chanceOf(entry: OWMForecastEntry | undefined): number | undefined {
  return entry?.pop != null ? entry.pop * 100 : undefined;
}

// ── OpenWeatherMap provider ──────────────────────────────────────────

/** @internal */
export class OpenWeatherMapProvider implements WeatherProvider {
  private apiKey: string;

  /** Memoised per instance; `createWeatherProvider` builds a fresh provider per
   *  request, so this dedupes the two calls a single refresh makes and never
   *  serves a stale payload across requests. Mirrors PirateWeatherProvider. */
  private forecastPromise?: Promise<OWMForecastResponse>;

  constructor(apiKey?: string, private language?: string) {
    if (!apiKey) throw new SetupError('OpenWeatherMap API key is not configured. Add it in Settings > Weather.', 'key', 'OpenWeatherMap', 'weather');
    this.apiKey = apiKey;
  }

  /** The household's language on a request; nothing for English. */
  private get lang(): string {
    return this.language ? `&lang=${this.language}` : '';
  }

  /**
   * With a language asked for, `description` is no longer English, so the
   * rule word is read from `main`, the group name OpenWeatherMap never
   * translates ("Rain", "Clouds").
   */
  private condition(weather: OWMWeatherEntry | undefined) {
    return this.language ? { condition: mapDescriptionToCondition(weather?.main ?? '') } : {};
  }

  /**
   * The 5day/3hour forecast: 40 timestamps, 120h at 3-hour steps, free tier.
   *
   * `getHourly` and `getForecast` both need it, and a single refresh calls
   * both, so without this memo every refresh fetched the identical URL twice.
   */
  private fetchForecast(lat: number, lon: number, units: string): Promise<OWMForecastResponse> {
    if (!this.forecastPromise) {
      this.forecastPromise = fetchKeyedWeatherJSON<OWMForecastResponse>(
        `https://api.openweathermap.org/data/2.5/forecast?lat=${lat}&lon=${lon}&units=${units}&appid=${this.apiKey}${this.lang}`,
        'OpenWeatherMap',
      );
    }
    return this.forecastPromise;
  }

  async getHourly(lat: number, lon: number, units: string): Promise<HourlyWeather[]> {
    const [currentData, forecastData] = await Promise.all([
      fetchKeyedWeatherJSON<OWMCurrentResponse>(
        `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lon}&units=${units}&appid=${this.apiKey}${this.lang}`,
        'OpenWeatherMap',
      ),
      // Previously capped with `cnt=8` (24h), which threw away 96 hours the
      // very same URL was already returning to `getForecast`.
      this.fetchForecast(lat, lon, units),
    ]);

    // OWM's `units=metric` reports wind in m/s (imperial is already mph);
    // every other provider hands modules km/h, so match them here.
    const wind = (speed: number) => windToUnit(speed, units);
    const gust = (w: OWMWind | undefined) => (w?.gust != null ? wind(w.gust) : undefined);
    const pressure = (main: OWMMain) => (main.pressure != null ? Math.round(main.pressure) : undefined);
    const current: HourlyWeather = {
      time: new Date(currentData.dt * 1000).toISOString(),
      temp: currentData.main.temp,
      feelsLike: currentData.main.feels_like,
      humidity: currentData.main.humidity,
      icon: this.mapIcon(currentData.weather[0]?.icon ?? ''),
      description: sentenceCase(currentData.weather[0]?.description ?? ''),
      ...this.condition(currentData.weather[0]),
      windSpeed: wind(currentData.wind.speed),
      windDirection: currentData.wind?.deg,
      windGust: gust(currentData.wind),
      // The current reading carries no chance of rain, only the 3-hour slots
      // do: take it from the one still running, or else the next.
      precipProbability: chanceOf(forecastData.list.find((h) => h.dt + SLOT_SECONDS > currentData.dt)),
      pressure: pressure(currentData.main),
    };

    const forecast = forecastData.list.map((h) => ({
      time: new Date(h.dt * 1000).toISOString(),
      temp: h.main.temp,
      feelsLike: h.main.feels_like,
      humidity: h.main.humidity,
      icon: this.mapIcon(h.weather[0]?.icon ?? ''),
      description: sentenceCase(h.weather[0]?.description ?? ''),
      ...this.condition(h.weather[0]),
      windSpeed: wind(h.wind.speed),
      windDirection: h.wind?.deg,
      windGust: gust(h.wind),
      precipProbability: chanceOf(h),
      pressure: pressure(h.main),
    }));

    return [current, ...forecast];
  }

  async getForecast(lat: number, lon: number, units: string, timezone?: string): Promise<ForecastDay[]> {
    const data = await this.fetchForecast(lat, lon, units);
    // The response carries the location's own offset, which is right even
    // when the weather location sits in another zone than the household.
    const dayMap = groupByDate(data.list ?? [], data.city?.timezone ?? timezone);

    const days: ForecastDay[] = [];
    for (const [date, day] of dayMap) {
      days.push(aggregateDay(date, day, units, (icon) => this.mapIcon(icon)));
    }
    return days.slice(0, 7);
  }

  private mapIcon(owmIcon: string): string {
    return OWM_ICON_MAP[owmIcon] ?? FALLBACK_ICON;
  }
}
