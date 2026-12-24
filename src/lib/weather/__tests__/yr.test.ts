import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { YrProvider, symbolToIcon, symbolDescription } from '../yr';
import metNoOslo from './fixtures/met-no-oslo.json';
import metNoSydney from './fixtures/met-no-sydney.json';

// Yr.no / MET Norway returns a single timeseries in SI units (°C, m/s, mm). The
// provider converts to the requested unit, maps symbol_code strings (e.g.
// "partlycloudy_night") to icons, and aggregates next_6_hours symbols into daily
// forecasts. Hourly is filtered to time >= now-1h; the provider also keeps each
// place's forecast until met.no allows the next request, which must be cleared
// between tests.

const NOW = Date.parse('2026-04-18T12:00:00Z');

function mockYr(timeseries: unknown[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(JSON.stringify({ properties: { timeseries } }), { status: 200 }),
  );
}

function clearCache() {
  // @ts-expect-error - private static cache, intentionally reached in tests
  YrProvider.cache?.clear();
}

describe('symbolToIcon', () => {
  it('maps base symbols and swaps day/night variants', () => {
    expect(symbolToIcon('clearsky_day')).toBe('sun');
    expect(symbolToIcon('clearsky_night')).toBe('moon');
    expect(symbolToIcon('partlycloudy_day')).toBe('cloud-sun');
    expect(symbolToIcon('partlycloudy_night')).toBe('cloud-moon');
    expect(symbolToIcon('rain')).toBe('cloud-rain');
    expect(symbolToIcon('lightsnow')).toBe('snowflake');
    expect(symbolToIcon('heavyrainandthunder')).toBe('cloud-lightning');
  });

  it('falls back to thermometer for unknown or missing codes', () => {
    expect(symbolToIcon(undefined)).toBe('thermometer');
    expect(symbolToIcon('made_up')).toBe('thermometer');
  });
});

describe('symbolDescription', () => {
  it('humanizes compound symbol codes', () => {
    expect(symbolDescription('clearsky_day')).toBe('Clear sky');
    expect(symbolDescription('partlycloudy_night')).toBe('Partly cloudy');
    expect(symbolDescription('heavyrainshowersandthunder_day')).toBe('Heavy rain showers and thunder');
    expect(symbolDescription(undefined)).toBe('');
  });
});

describe('YrProvider', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    clearCache();
  });
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
    clearCache();
  });

  it('getHourly reads instant details and the next_1_hours symbol (metric passthrough)', async () => {
    spy = mockYr([
      {
        time: '2026-04-18T12:00:00Z',
        data: {
          instant: { details: { air_temperature: 11, apparent_air_temperature: 8.5, relative_humidity: 62, wind_speed: 5, wind_from_direction: 247.3, wind_speed_of_gust: 9, air_pressure_at_sea_level: 1012.6 } },
          next_1_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { probability_of_precipitation: 20 } },
        },
      },
    ]);

    const out = await new YrProvider().getHourly(44.71, -93.42, 'metric');

    // Gusts only ship on the `complete` feed; `compact` stops at direction.
    expect(String(spy.mock.calls[0][0])).toContain('/locationforecast/2.0/complete?');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      time: '2026-04-18T12:00:00Z',
      temp: 11,
      feelsLike: 8.5,
      humidity: 62,
      icon: 'cloud-sun',
      description: 'Partly cloudy',
      conditionKey: 'partlyCloudy',
      windSpeed: 18, // round(5 m/s * 3.6)
      windDirection: 247.3,
      windGust: 32, // round(9 m/s * 3.6)
      precipProbability: 20,
      pressure: 1013, // rounded
    });
  });

  it('getHourly converts temperature to °F and wind to mph in imperial', async () => {
    spy = mockYr([
      {
        time: '2026-04-18T12:00:00Z',
        data: {
          instant: { details: { air_temperature: 0, wind_speed: 10, wind_speed_of_gust: 20 } },
          next_1_hours: { summary: { symbol_code: 'clearsky_day' } },
        },
      },
    ]);
    const out = await new YrProvider().getHourly(44.71, -93.42, 'imperial');
    expect(out[0].temp).toBe(32); // 0°C
    expect(out[0].windSpeed).toBe(22); // round(10 m/s * 2.23694)
    expect(out[0].windGust).toBe(45); // round(20 m/s * 2.23694)
    expect(out[0].windDirection).toBeUndefined();
  });

  it('getHourly drops timeseries entries older than one hour', async () => {
    spy = mockYr([
      { time: '2026-04-18T09:00:00Z', data: { instant: { details: { air_temperature: 5 } } } },
      { time: '2026-04-18T12:00:00Z', data: { instant: { details: { air_temperature: 11 } }, next_1_hours: { summary: { symbol_code: 'clearsky_day' } } } },
    ]);
    const out = await new YrProvider().getHourly(44.71, -93.42, 'metric');
    expect(out).toHaveLength(1);
    expect(out[0].temp).toBe(11);
  });

  it('getForecast aggregates next_6_hours samples into a daily high/low and dominant symbol', async () => {
    spy = mockYr([
      {
        time: '2026-04-18T06:00:00Z',
        data: {
          instant: { details: { air_temperature: 6, relative_humidity: 70, wind_speed: 4 } },
          next_6_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { precipitation_amount: 0.5, probability_of_precipitation: 20 } },
        },
      },
      {
        time: '2026-04-18T12:00:00Z',
        data: {
          instant: { details: { air_temperature: 15, relative_humidity: 55, wind_speed: 6 } },
          next_6_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { precipitation_amount: 1.5, probability_of_precipitation: 40 } },
        },
      },
    ]);

    const out = await new YrProvider().getForecast(44.71, -93.42, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      date: '2026-04-18',
      high: 15,
      low: 6,
      icon: 'cloud-sun',
      description: 'Partly cloudy',
      conditionKey: 'partlyCloudy',
      precipProbability: 40, // max of the two
      precipAmount: 2, // 0.5 + 1.5 mm
    });
  });
});

describe('YrProvider forecast days', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => clearCache());
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
    clearCache();
  });

  const sample = (time: string, air_temperature: number) => ({ time, data: { instant: { details: { air_temperature } } } });

  it("buckets UTC samples into the household's days", async () => {
    // 8 pm Tuesday in Chicago is already Wednesday in UTC. Today's evening
    // samples must stay on Tuesday, not become Wednesday's high and low.
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-23T01:00:00Z'));
    spy = mockYr([
      sample('2026-09-23T01:00:00Z', 22), // 8 pm Tue
      sample('2026-09-23T04:00:00Z', 18), // 11 pm Tue
      sample('2026-09-23T06:00:00Z', 14), // 1 am Wed
      sample('2026-09-23T20:00:00Z', 27), // 3 pm Wed
    ]);
    const out = await new YrProvider().getForecast(44.71, -93.42, 'metric', 'America/Chicago');
    expect(out.map((d) => [d.date, d.high, d.low])).toEqual([
      ['2026-09-22', 22, 18],
      ['2026-09-23', 27, 14],
    ]);
  });

  it('never leads with a stub yesterday just after midnight', async () => {
    // 00:30 Wednesday in Berlin; the series opens with the hour that ended
    // before midnight.
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-22T22:30:00Z'));
    spy = mockYr([
      sample('2026-09-22T21:00:00Z', 12), // 11 pm Tue
      sample('2026-09-22T22:00:00Z', 11), // midnight Wed
      sample('2026-09-23T12:00:00Z', 19), // 2 pm Wed
    ]);
    const out = await new YrProvider().getForecast(52.52, 13.4, 'metric', 'Europe/Berlin');
    expect(out.map((d) => [d.date, d.high, d.low])).toEqual([['2026-09-23', 19, 11]]);
  });
});

/**
 * Real answers for Sydney (heavy rain, no chance of rain sent) and Oslo (a
 * chance sent), asked at 15:00 UTC on 24 December 2026 and cut down to the
 * fields read here. Both step by the hour until 27 December and by six hours
 * after that.
 */
describe('YrProvider with real MET Norway answers', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-24T15:10:00Z'));
    clearCache();
  });
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
    clearCache();
  });

  type Entry = { time: string; data: { next_1_hours?: { details: { precipitation_amount?: number } } } };
  /** The source's own hourly amounts for one local day, added up apart from the provider. */
  const hoursOf = (answer: { properties: { timeseries: Entry[] } }, date: string, utcOffsetHours: number) =>
    answer.properties.timeseries
      .filter((e) => new Date(Date.parse(e.time) + utcOffsetHours * 3_600_000).toISOString().startsWith(date))
      .map((e) => e.data.next_1_hours?.details.precipitation_amount)
      .filter((mm): mm is number => mm != null);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

  it("adds up to the source's own hours for each hourly day in the household's zone", async () => {
    spy = mockYr(metNoSydney.properties.timeseries);
    const sydney = await new YrProvider().getForecast(-33.8688, 151.2093, 'metric', 'Australia/Sydney');
    const christmas = hoursOf(metNoSydney, '2026-12-25', 11);
    expect(christmas).toHaveLength(22);
    expect(sydney[0]).toMatchObject({ date: '2026-12-25' });
    expect(sydney[0].precipAmount).toBeCloseTo(sum(christmas), 2);
    expect(sydney[0].precipAmount).toBeCloseTo(64.5, 2);
    const boxingDay = hoursOf(metNoSydney, '2026-12-26', 11);
    expect(boxingDay).toHaveLength(24);
    expect(sydney[1].precipAmount).toBeCloseTo(sum(boxingDay), 2);

    clearCache();
    spy.mockRestore();
    spy = mockYr(metNoOslo.properties.timeseries);
    const oslo = await new YrProvider().getForecast(59.9139, 10.7522, 'metric', 'Europe/Oslo');
    expect(oslo[1]).toMatchObject({ date: '2026-12-25' });
    expect(oslo[1].precipAmount).toBeCloseTo(sum(hoursOf(metNoOslo, '2026-12-25', 1)), 2);
  });

  it('counts the day the steps change from one hour to six once', async () => {
    spy = mockYr(metNoSydney.properties.timeseries);
    const out = await new YrProvider().getForecast(-33.8688, 151.2093, 'metric', 'Australia/Sydney');
    // Hours until 5 pm, then 0.2 mm for the six hours from 5 to 11 pm, then one
    // dry hour out of the step that starts at 11 pm.
    const hours = hoursOf(metNoSydney, '2026-12-27', 11);
    expect(hours).toHaveLength(17);
    expect(out[2]).toMatchObject({ date: '2026-12-27' });
    expect(out[2].precipAmount).toBeCloseTo(sum(hours) + 0.2, 2);
  });

  it('leaves the chance of rain out where the source sends none, and keeps it where it does', async () => {
    spy = mockYr(metNoSydney.properties.timeseries);
    const provider = new YrProvider();
    const [hours, days] = await Promise.all([
      provider.getHourly(-33.8688, 151.2093, 'metric'),
      provider.getForecast(-33.8688, 151.2093, 'metric', 'Australia/Sydney'),
    ]);
    expect(hours[0].conditionKey).toBe('heavyRain');
    expect(new Set(hours.map((h) => h.precipProbability))).toEqual(new Set([undefined]));
    expect(new Set(days.map((d) => d.precipProbability))).toEqual(new Set([undefined]));

    clearCache();
    spy.mockRestore();
    spy = mockYr(metNoOslo.properties.timeseries);
    const oslo = await new YrProvider().getHourly(59.9139, 10.7522, 'metric');
    expect(oslo[0].precipProbability).toBe(5.5);
  });

  it('never draws a whole day as a night', async () => {
    for (const [answer, zone] of [[metNoSydney, 'Australia/Sydney'], [metNoOslo, 'Europe/Oslo']] as const) {
      clearCache();
      spy = mockYr(answer.properties.timeseries);
      const out = await new YrProvider().getForecast(1, 1, 'metric', zone);
      expect(out).toHaveLength(7);
      for (const day of out) expect(day.icon).not.toMatch(/moon/);
      spy.mockRestore();
    }
  });
});

describe('YrProvider daily rain and sky', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => clearCache());
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
    clearCache();
  });

  const step = (time: string, amount: number, symbol_code = 'rain') => ({
    time,
    data: {
      instant: { details: { air_temperature: 10 } },
      next_6_hours: { summary: { symbol_code }, details: { precipitation_amount: amount } },
    },
  });

  it("splits a six-hour step at the household's midnight, and never makes a day out of the rest", async () => {
    // 21:00 to 03:00 in Berlin: half of it is tomorrow's.
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-22T12:00:00Z'));
    spy = mockYr([step('2026-09-22T19:00:00Z', 6), step('2026-09-23T01:00:00Z', 0), step('2026-09-23T19:00:00Z', 6)]);
    const out = await new YrProvider().getForecast(52.52, 13.4, 'metric', 'Europe/Berlin');
    expect(out.map((d) => [d.date, d.precipAmount])).toEqual([['2026-09-22', 3], ['2026-09-23', 6]]);
  });

  it('counts a clear night and a clear day as one sky, drawn as day', async () => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-22T00:00:00Z'));
    spy = mockYr([
      step('2026-09-22T00:00:00Z', 0, 'clearsky_night'),
      step('2026-09-22T06:00:00Z', 0, 'cloudy'),
      step('2026-09-22T12:00:00Z', 0, 'cloudy'),
      step('2026-09-22T15:00:00Z', 0, 'clearsky_day'),
      step('2026-09-22T18:00:00Z', 0, 'clearsky_night'),
    ]);
    const out = await new YrProvider().getForecast(52.52, 13.4, 'metric', 'UTC');
    expect(out[0]).toMatchObject({ icon: 'sun', description: 'Clear sky', conditionKey: 'clearSky' });
  });
});

describe('YrProvider, one refresh', () => {
  it('sends one request when hours and days are asked together on a cold cache', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    clearCache();
    const spy = mockYr([
      { time: '2026-04-18T12:00:00Z', data: { instant: { details: { air_temperature: 9 } } } },
    ]);
    const provider = new YrProvider();
    await Promise.all([
      provider.getHourly(59.9, 10.7, 'metric'),
      provider.getForecast(59.9, 10.7, 'metric', 'Europe/Oslo'),
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    nowSpy.mockRestore();
    clearCache();
  });
});

// MET Norway's terms: never ask again before Expires, ask again with
// If-Modified-Since, and for Locationforecast wait at least 30 minutes in the
// Nordic area and 3 hours elsewhere. Every install sends one User-Agent, so a
// throttle or a block would hit every household at once.
describe('YrProvider, MET Norway request rules', () => {
  const MIN = 60_000;
  const OSLO = [59.9139, 10.7522] as const;
  const PRIOR_LAKE = [44.71, -93.42] as const;
  const LAST_MODIFIED = 'Sat, 18 Apr 2026 12:00:00 GMT';
  const series = [{ time: '2026-04-18T12:00:00Z', data: { instant: { details: { air_temperature: 9 } } } }];
  let now = NOW;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  function answer(status: number, expiresInMin = 25) {
    const headers = { Expires: new Date(now + expiresInMin * MIN).toUTCString(), 'Last-Modified': LAST_MODIFIED };
    return status === 200
      ? new Response(JSON.stringify({ properties: { timeseries: series } }), { status, headers })
      : new Response(null, { status, headers });
  }
  function serve(...statuses: number[]) {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer(statuses.shift() ?? 200));
  }
  const at = (minutes: number) => { now = NOW + minutes * MIN; };
  const hours = (place: readonly [number, number]) => new YrProvider().getHourly(place[0], place[1], 'metric');

  beforeEach(() => {
    now = NOW;
    nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
    clearCache();
  });
  afterEach(() => {
    fetchSpy?.mockRestore();
    nowSpy.mockRestore();
    clearCache();
  });

  it('waits 30 minutes inside the Nordic area before asking again', async () => {
    serve();
    await hours(OSLO);
    at(29);
    await hours(OSLO);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    at(31);
    await hours(OSLO);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('waits 3 hours everywhere else', async () => {
    serve();
    await hours(PRIOR_LAKE);
    at(179);
    await hours(PRIOR_LAKE);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    at(181);
    await hours(PRIOR_LAKE);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('never asks before the Expires the answer carried', async () => {
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer(200, 50));
    await hours(OSLO);
    at(45);
    await hours(OSLO);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('asks again with If-Modified-Since and keeps the forecast it has on a 304', async () => {
    serve(200, 304);
    await hours(OSLO);
    at(31);
    const out = await hours(OSLO);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const init = fetchSpy.mock.calls[1][1] as RequestInit;
    expect(new Headers(init.headers).get('If-Modified-Since')).toBe(LAST_MODIFIED);
    expect(out[0].temp).toBe(9);
  });

  it('asks once on a 429, keeps the forecast it has and waits before asking again', async () => {
    serve(200, 429);
    await hours(OSLO);
    at(31);
    const out = await hours(OSLO);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(out[0].temp).toBe(9);
    at(55);
    await hours(OSLO);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
