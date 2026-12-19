import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NOAAProvider } from '../noaa';
import { activeAlerts } from '../derive';

// NOAA/NWS is a multi-hop API: /points → gridpoints forecast(+hourly) and,
// for observations, observationStations → stations/<id>/observations/latest.
// Temperatures arrive in F or C (temperatureUnit), wind as an English string
// ("10 mph", "Calm"), and icons are inferred from the shortForecast text.

const NOW = Date.parse('2026-04-18T12:00:00Z');

const POINT = {
  properties: {
    gridId: 'TOP',
    gridX: 31,
    gridY: 80,
    observationStations: 'https://api.weather.gov/gridpoints/TOP/31,80/stations',
    timeZone: 'America/Chicago',
  },
};

function route(url: string, bodies: Record<string, unknown>): unknown {
  if (url.includes('/points/')) return bodies.point ?? POINT;
  if (url.endsWith('/forecast/hourly')) return bodies.hourly;
  if (url.endsWith('/forecast')) return bodies.daily;
  if (url.endsWith('/stations')) return bodies.stations;
  if (url.includes('/observations/latest')) return bodies.observation;
  if (url.includes('/alerts/active')) return bodies.alerts;
  return {};
}

function mockNoaa(bodies: Record<string, unknown>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : (input as URL | Request).toString();
    return new Response(JSON.stringify(route(url, bodies)), { status: 200 });
  });
}

function clearGridCache() {
  // @ts-expect-error - private static cache, intentionally reached in tests
  NOAAProvider.gridCache?.clear();
  // @ts-expect-error - private static cache, intentionally reached in tests
  NOAAProvider.hourlyFetch?.clear();
}

describe('NOAAProvider', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    clearGridCache();
  });
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
    clearGridCache();
  });

  it('getHourly converts F→C in metric, parses wind, and infers the icon from text', async () => {
    spy = mockNoaa({
      hourly: {
        properties: {
          periods: [
            {
              number: 1,
              name: '',
              startTime: '2026-04-18T12:00:00+00:00',
              endTime: '2026-04-18T13:00:00+00:00',
              isDaytime: true,
              temperature: 50, // °F
              temperatureUnit: 'F',
              probabilityOfPrecipitation: { unitCode: '', value: 30 },
              dewpoint: { unitCode: '', value: 5 }, // °C
              relativeHumidity: { unitCode: '', value: 65 },
              windSpeed: '10 mph, with gusts as high as 25 mph',
              windDirection: 'NW',
              shortForecast: 'Sunny',
              detailedForecast: 'Sunny skies',
            },
          ],
        },
      },
      stations: { features: [] }, // no station → skip enrichment
    });

    const out = await new NOAAProvider().getHourly(44.71, -93.42, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      time: '2026-04-18T12:00:00+00:00',
      temp: 10, // (50-32)*5/9
      humidity: 65,
      icon: 'sun', // "Sunny", daytime
      description: 'Sunny',
      windSpeed: 16, // round(10 * 1.60934), gust clause ignored
      windDirection: 315, // "NW" as degrees
      precipProbability: 30,
      dewPoint: 5,
    });
    // NWS names no gust figure in its hourly feed, so none is invented from
    // the prose, and a blank direction stays unsaid.
    expect(out[0].windGust).toBeUndefined();
  });

  it('getHourly enriches the first entry with station observations', async () => {
    spy = mockNoaa({
      hourly: {
        properties: {
          periods: [
            {
              number: 1, name: '', startTime: '2026-04-18T12:00:00+00:00', endTime: '2026-04-18T13:00:00+00:00',
              isDaytime: true, temperature: 50, temperatureUnit: 'F',
              probabilityOfPrecipitation: { unitCode: '', value: 0 },
              dewpoint: { unitCode: '', value: 5 },
              relativeHumidity: { unitCode: '', value: 65 },
              windSpeed: 'Calm', windDirection: '', shortForecast: 'Clear', detailedForecast: '',
            },
          ],
        },
      },
      stations: { features: [{ properties: { stationIdentifier: 'KTOP' } }] },
      observation: {
        properties: {
          textDescription: 'Clear',
          temperature: { value: 10, unitCode: '' },
          dewpoint: { value: 4, unitCode: '' },
          relativeHumidity: { value: 60, unitCode: '' },
          windSpeed: { value: 3, unitCode: '' },
          barometricPressure: { value: 101300, unitCode: '' }, // Pa
          visibility: { value: 16000, unitCode: '' }, // m
          windChill: { value: 8, unitCode: '' }, // °C
          heatIndex: { value: null, unitCode: '' },
        },
      },
    });

    const out = await new NOAAProvider().getHourly(44.71, -93.42, 'metric');

    expect(out[0].windSpeed).toBe(0); // "Calm"
    expect(out[0].windDirection).toBeUndefined(); // blank direction text
    expect(out[0].pressure).toBe(1013); // 101300 Pa → hPa
    expect(out[0].visibility).toBe(16); // 16000 m → km
    expect(out[0].feelsLike).toBe(8); // wind chill in °C
  });

  it('getForecast pairs day + night periods into a single day', async () => {
    spy = mockNoaa({
      daily: {
        properties: {
          periods: [
            {
              number: 1, name: 'Today', startTime: '2026-04-18T06:00:00+00:00', endTime: '',
              isDaytime: true, temperature: 68, temperatureUnit: 'F',
              probabilityOfPrecipitation: { unitCode: '', value: 20 },
              dewpoint: { value: null, unitCode: '' }, relativeHumidity: { value: 50, unitCode: '' },
              windSpeed: '5 to 10 mph', windDirection: 'W', shortForecast: 'Mostly Sunny', detailedForecast: 'Nice',
            },
            {
              number: 2, name: 'Tonight', startTime: '2026-04-18T18:00:00+00:00', endTime: '',
              isDaytime: false, temperature: 45, temperatureUnit: 'F',
              probabilityOfPrecipitation: { unitCode: '', value: 60 },
              dewpoint: { value: null, unitCode: '' }, relativeHumidity: { value: 70, unitCode: '' },
              windSpeed: '5 mph', windDirection: 'W', shortForecast: 'Rain Likely', detailedForecast: 'Wet',
            },
          ],
        },
      },
    });

    const out = await new NOAAProvider().getForecast(44.71, -93.42, 'imperial');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      date: '2026-04-18',
      high: 68,
      low: 45,
      icon: 'cloud-sun', // "Mostly Sunny" daytime
      description: 'Mostly Sunny',
      detailedForecast: 'Nice',
      precipProbability: 60, // max(20, 60)
      windSpeed: 10, // max token from "5 to 10 mph", imperial mph
    });
  });

  it('getForecast emits a partial "tonight" entry when the feed leads with a night period', async () => {
    spy = mockNoaa({
      daily: {
        properties: {
          periods: [
            {
              number: 1, name: 'Tonight', startTime: '2026-04-18T18:00:00+00:00', endTime: '',
              isDaytime: false, temperature: 40, temperatureUnit: 'F',
              probabilityOfPrecipitation: { unitCode: '', value: 10 },
              dewpoint: { value: null, unitCode: '' }, relativeHumidity: { value: 70, unitCode: '' },
              windSpeed: 'Calm', windDirection: '', shortForecast: 'Clear', detailedForecast: 'Cold',
            },
          ],
        },
      },
    });

    const out = await new NOAAProvider().getForecast(44.71, -93.42, 'imperial');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ date: '2026-04-18', high: 40, low: 40, icon: 'moon' });
  });

  it('getAlerts normalizes severity and converts expiry to epoch seconds', async () => {
    spy = mockNoaa({
      alerts: {
        features: [
          { properties: { event: 'Tornado Warning', severity: 'Extreme', description: 'Take cover', expires: '2026-04-18T13:00:00+00:00' } },
          { properties: { event: 'Note', severity: 'weird', description: 'n/a', expires: '2026-04-18T14:00:00+00:00' } },
        ],
      },
    });

    const out = await new NOAAProvider().getAlerts(44.71, -93.42, 'metric');
    expect(out[0]).toMatchObject({ title: 'Tornado Warning', severity: 'Extreme' });
    expect(out[0].expires).toBe(Math.floor(Date.parse('2026-04-18T13:00:00+00:00') / 1000));
    expect(out[1].severity).toBe('Unknown');
  });

  // weather.gov keeps a warning on its active list until the event ends,
  // hours after the message's own `expires`.
  it('getAlerts keeps a warning until the event ends, not until its message goes stale', async () => {
    spy = mockNoaa({
      alerts: {
        features: [
          { properties: { event: 'Winter Weather Advisory', severity: 'Moderate', description: 'Snow', expires: '2026-04-18T05:45:00+00:00', ends: '2026-04-18T17:00:00+00:00' } },
          { properties: { event: 'Flood Warning', severity: 'Severe', description: 'River', expires: '2026-04-19T01:00:00+00:00', ends: null } },
        ],
      },
    });

    const out = await new NOAAProvider().getAlerts(44.71, -93.42, 'metric');
    expect(out[0].expires).toBe(Date.parse('2026-04-18T17:00:00+00:00') / 1000);
    expect(out[1].expires).toBe(Date.parse('2026-04-19T01:00:00+00:00') / 1000);
    // In force at noon, which is after the first one's message went stale.
    expect(activeAlerts(out, NOW).map((a) => a.title)).toEqual(['Flood Warning', 'Winter Weather Advisory']);
  });

  // The 12-hour periods as weather.gov sends them now: no humidity at all.
  const dayPeriod = (startTime: string, isDaytime: boolean) => ({
    number: 1, name: '', startTime, endTime: '', isDaytime, temperature: 30, temperatureUnit: 'F',
    probabilityOfPrecipitation: { unitCode: '', value: 0 },
    windSpeed: '5 mph', windDirection: 'W', shortForecast: 'Sunny', detailedForecast: '',
  });
  const hour = (startTime: string, humidity: number | null) => ({
    ...dayPeriod(startTime, true), relativeHumidity: { unitCode: '', value: humidity },
  });

  it('getForecast fills each day\'s humidity from the hours of that local day', async () => {
    spy = mockNoaa({
      daily: { properties: { periods: [
        dayPeriod('2026-04-18T06:00:00-05:00', true), dayPeriod('2026-04-18T18:00:00-05:00', false),
        dayPeriod('2026-04-19T06:00:00-05:00', true), dayPeriod('2026-04-19T18:00:00-05:00', false),
        dayPeriod('2026-04-20T06:00:00-05:00', true),
      ] } },
      hourly: { properties: { periods: [
        hour('2026-04-18T22:00:00-05:00', 60), hour('2026-04-18T23:00:00-05:00', 71),
        // 05:00 UTC on the 19th, but still the 19th at home too; the 18th's
        // last hour above is 04:00 UTC on the 19th and must stay with the 18th.
        hour('2026-04-19T00:00:00-05:00', 80), hour('2026-04-19T12:00:00-05:00', 40), hour('2026-04-19T13:00:00-05:00', null),
      ] } },
    });

    const out = await new NOAAProvider().getForecast(44.71, -93.42, 'imperial');
    expect(out.map((d) => [d.date, d.humidity])).toEqual([
      ['2026-04-18', 66], // (60 + 71) / 2, rounded
      ['2026-04-19', 60],
      ['2026-04-20', undefined], // past the end of the hours
    ]);
  });

  it('getForecast still gives the days when the hourly feed is down', async () => {
    spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/forecast/hourly')) return new Response('down', { status: 503 });
      const body = url.includes('/points/') ? POINT : { properties: { periods: [dayPeriod('2026-04-18T06:00:00-05:00', true)] } };
      return new Response(JSON.stringify(body), { status: 200 });
    });

    const out = await new NOAAProvider().getForecast(44.71, -93.42, 'imperial');
    expect(out).toHaveLength(1);
    expect(out[0].humidity).toBeUndefined();
  });
});

describe('NOAAProvider, one refresh', () => {
  it('looks the grid point and the hours up once when hours and days are asked together', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    clearGridCache();
    const spy = mockNoaa({
      hourly: { properties: { periods: [] } },
      daily: { properties: { periods: [] } },
      stations: { features: [] },
    });
    const provider = new NOAAProvider();
    await Promise.all([
      provider.getHourly(39.05, -95.68, 'imperial'),
      provider.getForecast(39.05, -95.68, 'imperial'),
    ]);
    const pointCalls = spy.mock.calls.filter(([input]) => String(input).includes('/points/'));
    expect(pointCalls).toHaveLength(1);
    // The days read their humidity from the same hours the hourly view shows.
    expect(spy.mock.calls.filter(([input]) => String(input).endsWith('/forecast/hourly'))).toHaveLength(1);
    spy.mockRestore();
    nowSpy.mockRestore();
    clearGridCache();
  });
});
