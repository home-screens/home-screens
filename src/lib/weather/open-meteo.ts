import type { HourlyWeather, ForecastDay, WeatherProvider } from './types';
import { fetchWeatherJSON } from './fetch';
import { wmoCodeToIcon } from './icons';
import { worded } from './condition-text';

// ── Open-Meteo API response types ─────────────────────────────────────

interface OMHourlyResponse {
  time: number[];
  temperature_2m: number[];
  apparent_temperature: number[];
  relative_humidity_2m: number[];
  weather_code: number[];
  wind_speed_10m: number[];
  /** Degrees the wind blows from. */
  wind_direction_10m?: number[];
  /** Same unit as `wind_speed_10m` (`wind_speed_unit` covers both). */
  wind_gusts_10m?: number[];
  precipitation_probability: number[];
  pressure_msl: number[];
  dew_point_2m: number[];
  uv_index: number[];
  is_day: number[];
}

interface OMDailyResponse {
  time: string[];
  temperature_2m_max: number[];
  temperature_2m_min: number[];
  weather_code: number[];
  precipitation_sum: number[];
  precipitation_probability_max: number[];
  wind_speed_10m_max: number[];
}

/** The words for each WMO weather code. Each phrase is a `conditionText` key too. */
export const WMO_DESCRIPTIONS: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Depositing rime fog',
  51: 'Light drizzle', 53: 'Moderate drizzle', 55: 'Dense drizzle',
  56: 'Light freezing drizzle', 57: 'Dense freezing drizzle',
  61: 'Slight rain', 63: 'Moderate rain', 65: 'Heavy rain',
  66: 'Light freezing rain', 67: 'Heavy freezing rain',
  71: 'Slight snow fall', 73: 'Moderate snow fall', 75: 'Heavy snow fall',
  77: 'Snow grains',
  80: 'Slight rain showers', 81: 'Moderate rain showers', 82: 'Violent rain showers',
  85: 'Slight snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with slight hail', 99: 'Thunderstorm with heavy hail',
};

// ── Open-Meteo provider ───────────────────────────────────────────────

/** @internal */
export class OpenMeteoProvider implements WeatherProvider {
  // No API key needed: Open-Meteo is free and open
  constructor() {}

  async getHourly(lat: number, lon: number, units: string): Promise<HourlyWeather[]> {
    const isMetric = units === 'metric';
    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      hourly: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,pressure_msl,dew_point_2m,uv_index,is_day',
      temperature_unit: isMetric ? 'celsius' : 'fahrenheit',
      wind_speed_unit: isMetric ? 'kmh' : 'mph',
      precipitation_unit: isMetric ? 'mm' : 'inch',
      timeformat: 'unixtime',
      forecast_days: '2',
      timezone: 'auto',
    });

    const data = await fetchWeatherJSON<{ hourly: OMHourlyResponse }>(
      `https://api.open-meteo.com/v1/forecast?${params}`,
      'Open-Meteo',
    );
    const h = data.hourly;
    const nowMs = Date.now();

    const results: HourlyWeather[] = [];
    for (let i = 0; i < h.time.length; i++) {
      const timeMs = h.time[i] * 1000;
      if (timeMs < nowMs - 3600000) continue;

      results.push({
        time: new Date(timeMs).toISOString(),
        temp: h.temperature_2m[i],
        feelsLike: h.apparent_temperature[i],
        humidity: h.relative_humidity_2m[i],
        icon: this.mapWMOCode(h.weather_code[i], h.is_day[i] === 1),
        ...worded(WMO_DESCRIPTIONS[h.weather_code[i]], 'Unknown'),
        windSpeed: h.wind_speed_10m[i],
        windDirection: h.wind_direction_10m?.[i] ?? undefined,
        windGust: h.wind_gusts_10m?.[i] ?? undefined,
        precipProbability: h.precipitation_probability[i] ?? undefined,
        pressure: h.pressure_msl[i] != null ? Math.round(h.pressure_msl[i]) : undefined,
        dewPoint: h.dew_point_2m[i] != null ? Math.round(h.dew_point_2m[i]) : undefined,
        uvIndex: h.uv_index?.[i] != null ? Math.round(h.uv_index[i]) : undefined,
      });
    }
    return results;
  }

  async getForecast(lat: number, lon: number, units: string): Promise<ForecastDay[]> {
    const isMetric = units === 'metric';
    const params = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      daily: 'temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
      temperature_unit: isMetric ? 'celsius' : 'fahrenheit',
      wind_speed_unit: isMetric ? 'kmh' : 'mph',
      precipitation_unit: isMetric ? 'mm' : 'inch',
      forecast_days: '7',
      timezone: 'auto',
    });

    const data = await fetchWeatherJSON<{ daily: OMDailyResponse }>(
      `https://api.open-meteo.com/v1/forecast?${params}`,
      'Open-Meteo',
    );
    const d = data.daily;

    return d.time.map((date, i) => ({
      date,
      high: Math.round(d.temperature_2m_max[i]),
      low: Math.round(d.temperature_2m_min[i]),
      icon: this.mapWMOCode(d.weather_code[i], true),
      ...worded(WMO_DESCRIPTIONS[d.weather_code[i]], 'Unknown'),
      precipProbability: d.precipitation_probability_max[i] ?? undefined,
      precipAmount: d.precipitation_sum[i] ?? 0,
      windSpeed: d.wind_speed_10m_max[i] != null ? Math.round(d.wind_speed_10m_max[i]) : undefined,
    }));
  }

  private mapWMOCode(code: number, isDay: boolean): string {
    return wmoCodeToIcon(code, isDay);
  }
}
