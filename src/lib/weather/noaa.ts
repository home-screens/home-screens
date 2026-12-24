import type { HourlyWeather, ForecastDay, WeatherAlert, WeatherProvider } from './types';
import { createProviderFetch, fetchWeatherJSON } from './fetch';
import { inferIconFromText } from './icons';
import { celsiusToUnit, compassToDegrees } from './units';

// ── NOAA/NWS API response types ──────────────────────────────────────

interface NOAAPointProperties {
  gridId: string;
  gridX: number;
  gridY: number;
  observationStations: string;
  timeZone: string;
}

interface NOAAForecastPeriod {
  number: number;
  name: string;
  startTime: string;
  endTime: string;
  isDaytime: boolean;
  temperature: number;
  temperatureUnit: string;
  probabilityOfPrecipitation: { unitCode: string; value: number | null };
  // The hourly periods carry these two; the 12-hour ones stopped in 2024.
  dewpoint?: { unitCode: string; value: number | null };
  relativeHumidity?: { unitCode: string; value: number | null };
  windSpeed: string;
  windDirection: string;
  shortForecast: string;
  detailedForecast: string;
}

interface NOAAForecastResponse {
  properties: { periods: NOAAForecastPeriod[] };
}

interface NOAAObservation {
  textDescription: string;
  temperature: { value: number | null; unitCode: string };
  dewpoint: { value: number | null; unitCode: string };
  relativeHumidity: { value: number | null; unitCode: string };
  windSpeed: { value: number | null; unitCode: string };
  barometricPressure: { value: number | null; unitCode: string };
  visibility: { value: number | null; unitCode: string };
  windChill: { value: number | null; unitCode: string };
  heatIndex: { value: number | null; unitCode: string };
}

interface NOAAAlertFeature {
  properties: {
    event: string;
    severity: string;
    description: string;
    /** When this message goes stale; NWS sends a newer one before then. */
    expires: string;
    /** When the event itself is over. Absent on a few (a flood with no end in sight). */
    ends?: string | null;
  };
}

/**
 * Each date's humidity, averaged over the hourly periods that start on it.
 * The periods carry the place's own UTC offset, so the date in the text is
 * the local day, the same one the 12-hour periods name.
 */
function humidityByDate(periods: NOAAForecastPeriod[]): Map<string, number> {
  const samples = new Map<string, number[]>();
  for (const p of periods) {
    const value = p.relativeHumidity?.value;
    if (value == null) continue;
    const date = p.startTime.split('T')[0];
    const list = samples.get(date);
    if (list) list.push(value);
    else samples.set(date, [value]);
  }
  const out = new Map<string, number>();
  samples.forEach((list, date) => out.set(date, Math.round(list.reduce((a, b) => a + b, 0) / list.length)));
  return out;
}

/** The highest chance of rain among some periods, and undefined when none of them says. */
function highestChance(periods: (NOAAForecastPeriod | undefined)[]): number | undefined {
  const chances = periods.map((p) => p?.probabilityOfPrecipitation?.value).filter((v): v is number => v != null);
  return chances.length > 0 ? Math.max(...chances) : undefined;
}

/** Enrich an hourly entry with real station observations (pressure, visibility, dewpoint, feels-like). */
function enrichWithObservation(result: HourlyWeather, obs: NOAAObservation, isMetric: boolean): void {
  const toUnit = (c: number) => Math.round(celsiusToUnit(c, isMetric));

  if (obs.barometricPressure?.value != null) {
    result.pressure = Math.round(obs.barometricPressure.value / 100); // Pa → hPa
  }
  if (obs.visibility?.value != null) {
    result.visibility = isMetric
      ? Math.round(obs.visibility.value / 1000 * 10) / 10    // m → km
      : Math.round(obs.visibility.value / 1609.34 * 10) / 10; // m → miles
  }
  if (obs.dewpoint?.value != null) {
    result.dewPoint = toUnit(obs.dewpoint.value);
  }
  // Prefer observed feels-like (wind chill or heat index)
  if (obs.windChill?.value != null) {
    result.feelsLike = toUnit(obs.windChill.value);
  } else if (obs.heatIndex?.value != null) {
    result.feelsLike = toUnit(obs.heatIndex.value);
  }
}

// ── NOAA/NWS provider ────────────────────────────────────────────────

/** @internal */
export class NOAAProvider implements WeatherProvider {
  private static USER_AGENT = '(home-screens, github.com/home-screens/home-screens)';
  // Grid point resolution is stable for a location: resolve once, reuse for a day.
  // One refresh asks for hours and days together, and each needs the grid:
  // a cold lookup is shared between them instead of asked twice.
  private static gridCache = createProviderFetch<NOAAPointProperties>({ ttlMs: 24 * 60 * 60 * 1000 });
  // The hours feed the hourly view and the days' humidity: one request for both.
  private static hourlyFetch = createProviderFetch<NOAAForecastResponse>();

  // No API key needed: NOAA is free and public
  constructor() {}

  private static fetchInit = { headers: { 'User-Agent': NOAAProvider.USER_AGENT } };

  private async getGridPoint(lat: number, lon: number): Promise<NOAAPointProperties> {
    const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
    return NOAAProvider.gridCache(key, async () => {
      const data = await fetchWeatherJSON<{ properties: NOAAPointProperties }>(
        `https://api.weather.gov/points/${lat},${lon}`,
        'NOAA',
        NOAAProvider.fetchInit,
      );
      return data.properties;
    });
  }

  private async getObservation(grid: NOAAPointProperties): Promise<NOAAObservation | null> {
    try {
      const stations = await fetchWeatherJSON<{ features: { properties: { stationIdentifier: string } }[] }>(
        grid.observationStations,
        'NOAA',
        NOAAProvider.fetchInit,
      );
      const stationId = stations.features?.[0]?.properties?.stationIdentifier;
      if (!stationId) return null;
      const obs = await fetchWeatherJSON<{ properties: NOAAObservation }>(
        `https://api.weather.gov/stations/${stationId}/observations/latest`,
        'NOAA',
        NOAAProvider.fetchInit,
      );
      return obs.properties;
    } catch {
      return null; // Observation data is optional
    }
  }

  private getHourlyPeriods(grid: NOAAPointProperties): Promise<NOAAForecastResponse> {
    const url = `https://api.weather.gov/gridpoints/${grid.gridId}/${grid.gridX},${grid.gridY}/forecast/hourly`;
    return NOAAProvider.hourlyFetch(url, () => fetchWeatherJSON<NOAAForecastResponse>(url, 'NOAA', NOAAProvider.fetchInit));
  }

  async getHourly(lat: number, lon: number, units: string): Promise<HourlyWeather[]> {
    const grid = await this.getGridPoint(lat, lon);
    const [forecastData, observation] = await Promise.all([
      this.getHourlyPeriods(grid),
      this.getObservation(grid),
    ]);

    const isMetric = units === 'metric';
    const nowMs = Date.now();

    return forecastData.properties.periods
      .filter((p) => new Date(p.startTime).getTime() >= nowMs - 3600000)
      .map((p, i) => {
        const temp = this.convertTemp(p.temperature, p.temperatureUnit, isMetric);
        const dewC = p.dewpoint?.value;
        const dewPoint = dewC != null ? celsiusToUnit(dewC, isMetric) : undefined;

        const result: HourlyWeather = {
          time: p.startTime,
          temp,
          humidity: p.relativeHumidity?.value ?? undefined,
          icon: this.mapForecast(p.shortForecast, p.isDaytime),
          description: p.shortForecast,
          windSpeed: this.parseWindSpeed(p.windSpeed, isMetric),
          // NWS gives direction only as compass text ("NW"); the hourly
          // feed carries no gust figure, so none is set here.
          windDirection: compassToDegrees(p.windDirection ?? ''),
          precipProbability: p.probabilityOfPrecipitation?.value ?? undefined,
          dewPoint: dewPoint != null ? Math.round(dewPoint) : undefined,
        };

        if (i === 0 && observation) {
          enrichWithObservation(result, observation, isMetric);
        }

        return result;
      });
  }

  async getForecast(lat: number, lon: number, units: string): Promise<ForecastDay[]> {
    const grid = await this.getGridPoint(lat, lon);
    // The 12-hour periods have no humidity, so it comes from the hours. The
    // days still stand without it when the hourly feed is down.
    const [data, humidity] = await Promise.all([
      fetchWeatherJSON<NOAAForecastResponse>(
        `https://api.weather.gov/gridpoints/${grid.gridId}/${grid.gridX},${grid.gridY}/forecast`,
        'NOAA',
        NOAAProvider.fetchInit,
      ),
      this.getHourlyPeriods(grid).then(
        (hourly) => humidityByDate(hourly?.properties?.periods ?? []),
        () => new Map<string, number>(),
      ),
    ]);

    const isMetric = units === 'metric';
    const periods = data.properties.periods;
    const days: ForecastDay[] = [];

    // Pair daytime + nighttime periods into full days.
    // After sunset, the first period is nighttime; emit a partial
    // "tonight" entry so forecast[0] still represents today. After midnight
    // the leading night ("Overnight") is the start of the day that follows
    // it, so it joins that day instead of making a second Today.
    const dateOf = (p: NOAAForecastPeriod) => p.startTime.split('T')[0];
    const leadingNight = periods[0] && !periods[0].isDaytime ? periods[0] : undefined;
    const firstDay = periods.find((p) => p.isDaytime);
    const overnight = leadingNight && firstDay && dateOf(leadingNight) === dateOf(firstDay) ? leadingNight : undefined;
    if (leadingNight && !overnight) {
      const tonight = leadingNight;
      const low = this.convertTemp(tonight.temperature, tonight.temperatureUnit, isMetric);
      days.push({
        date: dateOf(tonight),
        high: Math.round(low), // no daytime data available
        low: Math.round(low),
        icon: this.mapForecast(tonight.shortForecast, false),
        description: tonight.shortForecast,
        detailedForecast: tonight.detailedForecast,
        precipProbability: highestChance([tonight]),
        humidity: humidity.get(dateOf(tonight)),
        windSpeed: this.parseWindSpeed(tonight.windSpeed, isMetric),
      });
    }

    for (let i = 0; i < periods.length; i++) {
      const p = periods[i];
      if (!p.isDaytime) continue;

      // Verify the next period is actually the nighttime companion
      const next = periods[i + 1];
      const night = (next && !next.isDaytime) ? next : undefined;
      const high = this.convertTemp(p.temperature, p.temperatureUnit, isMetric);
      const early = p === firstDay ? overnight : undefined;
      const lows = [night, early]
        .filter((n) => n !== undefined)
        .map((n) => this.convertTemp(n.temperature, n.temperatureUnit, isMetric));
      const low = lows.length > 0 ? Math.min(...lows) : high;

      days.push({
        date: dateOf(p),
        high: Math.round(high),
        low: Math.round(low),
        icon: this.mapForecast(p.shortForecast, true),
        description: p.shortForecast,
        detailedForecast: p.detailedForecast,
        precipProbability: highestChance([early, p, night]),
        humidity: humidity.get(dateOf(p)),
        windSpeed: this.parseWindSpeed(p.windSpeed, isMetric),
      });
    }

    return days.slice(0, 7);
  }

  async getAlerts(lat: number, lon: number, _units: string): Promise<WeatherAlert[]> {
    const data = await fetchWeatherJSON<{ features: NOAAAlertFeature[] }>(
      `https://api.weather.gov/alerts/active?point=${lat},${lon}`,
      'NOAA',
      NOAAProvider.fetchInit,
    );

    return (data.features ?? []).map((f) => ({
      title: f.properties.event,
      severity: (['Extreme', 'Severe', 'Moderate', 'Minor'].includes(f.properties.severity)
        ? f.properties.severity
        : 'Unknown') as WeatherAlert['severity'],
      description: f.properties.description,
      // NWS keeps a warning on its active list until the event ends, well
      // past the message's own `expires`, so the event's end is the one that
      // says how long it is in force.
      expires: Math.floor(new Date(f.properties.ends || f.properties.expires).getTime() / 1000),
    }));
  }

  private convertTemp(temp: number, fromUnit: string, toMetric: boolean): number {
    if (fromUnit === 'F' && toMetric) return (temp - 32) * 5 / 9;
    if (fromUnit === 'C' && !toMetric) return temp * 9 / 5 + 32;
    return temp;
  }

  private parseWindSpeed(windStr: string, isMetric: boolean): number | undefined {
    // "Calm" means 0 mph
    if (/calm/i.test(windStr)) return 0;
    // Formats: "5 mph", "10 to 15 mph", "5 to 10 mph, with gusts as high as 25 mph"
    // Strip gust clause to avoid reporting gust speed as sustained wind
    const sustained = windStr.replace(/,?\s*with gusts.*/i, '');
    const matches = sustained.match(/(\d+)/g);
    if (!matches || matches.length === 0) return undefined;
    const speed = Math.max(...matches.map(Number));
    // NOAA always returns mph
    return isMetric ? Math.round(speed * 1.60934) : speed;
  }

  private mapForecast(shortForecast: string, isDaytime: boolean): string {
    return inferIconFromText(shortForecast, isDaytime);
  }
}
