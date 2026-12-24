// ── Public types ─────────────────────────────────────────────────────

import type { WeatherCondition } from '../event-bus';

export interface HourlyWeather {
  /**
   * The instant this entry is for, as an ISO 8601 timestamp with a zone
   * designator ("2026-09-23T19:00:00.000Z"). Every provider sends a real
   * instant, never a zone-less wall time, so `new Date(time)` is safe to
   * format in the display zone and to do arithmetic with.
   */
  time: string;
  temp: number;
  feelsLike?: number;
  humidity?: number;
  icon: string;
  /** The sky in words. English, unless the source was asked for the
   *  household's language (see `condition-text.ts`). Print it through
   *  `conditionText`, never as it is. */
  description: string;
  /** `description` as a key under `conditionText` in the weather dictionary,
   *  from a source whose phrases are a closed list. */
  conditionKey?: string;
  /** The sky as a rule word, set by a source whose `description` is not
   *  English and so cannot be read for it. Read through `conditionOf`. */
  condition?: WeatherCondition;
  windSpeed?: number;
  /** Where the wind blows from, in degrees of the meteorological convention:
   *  0 is north, 90 is east, 180 is south, 270 is west. */
  windDirection?: number;
  /** Gust speed in the same unit as `windSpeed` (km/h metric, mph imperial). */
  windGust?: number;
  /** 0-100. Left out when the source did not say, never sent as 0: a missing
   *  chance drawn as "0%" says it will stay dry. Read through
   *  `sendsRainChance` before drawing anything that needs one. */
  precipProbability?: number;
  pressure?: number;       // hPa (from station observations)
  visibility?: number;     // km or miles depending on units
  dewPoint?: number;       // degrees in configured unit
  /** 0-11+ UV index. Only providers that expose a forecast UV value set this;
   *  consumers must treat `undefined` as "this source doesn't offer UV". */
  uvIndex?: number;
}

export interface ForecastDay {
  /** The day on the forecast location's own calendar, `YYYY-MM-DD`. A calendar
   *  date, not an instant: never shift it into another zone. */
  date: string;
  high: number;
  low: number;
  icon: string;
  /** The day's sky in words; the same rules as an hour's `description`. */
  description: string;
  conditionKey?: string;
  /** The day's highest chance, 0-100; the same rules as an hour's. */
  precipProbability?: number;
  precipAmount?: number;
  humidity?: number;
  windSpeed?: number;
  detailedForecast?: string; // NWS narrative forecast (NOAA only)
}

export interface MinutelyPrecip {
  time: number;
  /** Rate for that minute: inches per hour for imperial, millimetres per hour for metric. */
  intensity: number;
  /** Chance of any precipitation that minute, 0-100; absent when the provider did not say. */
  probability?: number;
  type?: string;
}

export interface WeatherAlert {
  title: string;
  severity: 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';
  description: string;
  expires: number;
  uri?: string;
}

/** What a source is built with beyond its key. */
export interface WeatherProviderOptions {
  /** The language to ask the source for, in its own spelling (`sourceLanguage`). */
  language?: string;
}

export interface WeatherProvider {
  getHourly(lat: number, lon: number, units: string): Promise<HourlyWeather[]>;
  getForecast(lat: number, lon: number, units: string, timezone?: string): Promise<ForecastDay[]>;
  getMinutely?(lat: number, lon: number, units: string): Promise<MinutelyPrecip[]>;
  getAlerts?(lat: number, lon: number, units: string): Promise<WeatherAlert[]>;
}
