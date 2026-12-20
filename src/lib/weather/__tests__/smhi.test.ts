import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SMHIProvider, wsymb2ToIcon } from '../smhi';

// SMHI returns a `timeSeries` in SI units (°C, m/s) with numeric symbol codes
// (1–27). The provider converts units, resolves day/night for the clear/partial
// symbols via the UTC hour of each entry, and aggregates into daily forecasts.
// Hourly is filtered to time >= now-1h. No caching layer here.

const NOW = Date.parse('2026-04-18T12:00:00Z');

function mockSmhi(timeSeries: unknown[]) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(JSON.stringify({ timeSeries }), { status: 200 }),
  );
}

describe('wsymb2ToIcon', () => {
  it('resolves day/night for clear and partly-cloudy codes', () => {
    expect(wsymb2ToIcon(1, true)).toBe('sun');
    expect(wsymb2ToIcon(1, false)).toBe('moon');
    expect(wsymb2ToIcon(3, true)).toBe('cloud-sun');
    expect(wsymb2ToIcon(3, false)).toBe('cloud-moon');
  });

  it('maps precipitation and unknown codes', () => {
    expect(wsymb2ToIcon(7, true)).toBe('cloud-fog');
    expect(wsymb2ToIcon(11, true)).toBe('cloud-lightning');
    expect(wsymb2ToIcon(15, true)).toBe('snowflake');
    expect(wsymb2ToIcon(99, true)).toBe('thermometer');
  });
});

describe('SMHIProvider', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  });
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
  });

  it('getHourly converts units, resolves the daytime icon, and maps the description', async () => {
    spy = mockSmhi([
      {
        time: '2026-04-18T12:00:00Z', // UTC hour 12 → daytime
        data: {
          air_temperature: 14,
          relative_humidity: 58,
          wind_speed: 5,
          wind_from_direction: 190,
          wind_speed_of_gust: 11,
          air_pressure_at_mean_sea_level: 1010.7,
          symbol_code: 1,
          precipitation_amount_mean: 0,
          probability_of_precipitation: 5,
        },
      },
    ]);

    const out = await new SMHIProvider().getHourly(59.33, 18.06, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      time: '2026-04-18T12:00:00Z',
      temp: 14,
      humidity: 58,
      icon: 'sun', // symbol 1, daytime
      description: 'Clear sky',
      windSpeed: 18, // round(5 * 3.6)
      windDirection: 190,
      windGust: 40, // round(11 m/s * 3.6)
      precipProbability: 5,
      pressure: 1011, // rounded
    });
  });

  it('getHourly resolves the night icon variant for a nighttime UTC hour', async () => {
    spy = mockSmhi([
      { time: '2026-04-18T22:00:00Z', data: { air_temperature: 6, symbol_code: 1 } }, // hour 22 → night
    ]);
    const out = await new SMHIProvider().getHourly(59.33, 18.06, 'metric');
    expect(out[0].icon).toBe('moon');
  });

  it('getHourly falls back when symbol_code is missing', async () => {
    spy = mockSmhi([
      { time: '2026-04-18T12:00:00Z', data: { air_temperature: 10 } },
    ]);
    const out = await new SMHIProvider().getHourly(59.33, 18.06, 'metric');
    expect(out[0].icon).toBe('thermometer');
    expect(out[0].description).toBe('Unknown');
    // Nothing to translate by: the wall prints the word as it is.
    expect(out[0].conditionKey).toBeUndefined();
  });

  it('getHourly converts temperature to °F and wind to mph in imperial', async () => {
    spy = mockSmhi([
      { time: '2026-04-18T12:00:00Z', data: { air_temperature: 0, wind_speed: 10, wind_speed_of_gust: 20, symbol_code: 5 } },
    ]);
    const out = await new SMHIProvider().getHourly(59.33, 18.06, 'imperial');
    expect(out[0].temp).toBe(32);
    expect(out[0].windSpeed).toBe(22); // round(10 * 2.23694)
    expect(out[0].windGust).toBe(45); // round(20 * 2.23694)
    expect(out[0].windDirection).toBeUndefined();
  });

  it('getForecast aggregates the timeseries into a daily high/low and dominant symbol', async () => {
    spy = mockSmhi([
      { time: '2026-04-18T06:00:00Z', data: { air_temperature: 5, relative_humidity: 72, wind_speed: 4, symbol_code: 5, precipitation_amount_mean: 0.4, probability_of_precipitation: 15 } },
      { time: '2026-04-18T12:00:00Z', data: { air_temperature: 13, relative_humidity: 55, wind_speed: 6, symbol_code: 5, precipitation_amount_mean: 0.6, probability_of_precipitation: 35 } },
    ]);

    const out = await new SMHIProvider().getForecast(59.33, 18.06, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      date: '2026-04-18',
      high: 13,
      low: 5,
      icon: 'cloud', // symbol 5
      description: 'Cloudy sky',
      conditionKey: 'cloudySky',
      precipProbability: 35, // max
      precipAmount: 1, // 0.4 + 0.6 mm
    });
  });
});

describe('SMHIProvider forecast days', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
  });

  it("buckets UTC samples into Swedish days and drops the hour before midnight", async () => {
    // 00:30 Wednesday in Stockholm (UTC+2) is still Tuesday in UTC. Bucketed
    // by UTC day, the wall led with a one-sample "Tuesday" labelled Today.
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-22T22:30:00Z'));
    spy = mockSmhi([
      { time: '2026-09-22T21:00:00Z', data: { air_temperature: 12 } }, // 11 pm Tue
      { time: '2026-09-22T22:00:00Z', data: { air_temperature: 11 } }, // midnight Wed
      { time: '2026-09-23T12:00:00Z', data: { air_temperature: 17 } }, // 2 pm Wed
      { time: '2026-09-23T22:00:00Z', data: { air_temperature: 9 } },  // midnight Thu
    ]);
    const out = await new SMHIProvider().getForecast(59.33, 18.06, 'metric', 'Europe/Stockholm');
    expect(out.map((d) => [d.date, d.high, d.low])).toEqual([
      ['2026-09-23', 17, 11],
      ['2026-09-24', 9, 9],
    ]);
  });
});

describe('SMHIProvider, one refresh', () => {
  it('downloads the point forecast once when hours and days are asked together', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    const spy = mockSmhi([
      { time: '2026-04-18T12:00:00Z', data: { air_temperature: 14, symbol_code: 1, probability_of_precipitation: 33.4 } },
    ]);
    const provider = new SMHIProvider();
    const [hourly, forecast] = await Promise.all([
      provider.getHourly(59.33, 18.06, 'metric'),
      provider.getForecast(59.33, 18.06, 'metric', 'Europe/Stockholm'),
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(hourly).toHaveLength(1);
    // The day's chance of rain is a whole percent, as on every other source.
    expect(forecast[0].precipProbability).toBe(33);

    // Nothing is kept once the answer lands: the next refresh asks again.
    await provider.getHourly(59.33, 18.06, 'metric');
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    nowSpy.mockRestore();
  });
});
