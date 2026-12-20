import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WeatherAPIProvider } from '../weatherapi';

// WeatherAPI returns temps/wind in both C/F and kph/mph in a single payload;
// the provider selects by unit. Hourly entries keep the hour in progress and
// drop older ones (time_epoch >= now - 3600, as every other provider does), so
// pin `Date.now` and place fixtures around it.

const NOW = Date.parse('2026-04-18T12:00:00Z');
const NOW_EPOCH = Math.floor(NOW / 1000);

function mockWa(body: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response(JSON.stringify(body), { status: 200 }),
  );
}

// `time` is the location's zone-less wall clock (Chicago, 5 hours behind UTC
// in April); `time_epoch` is the same hour as a real instant.
function waHour(overrides: Record<string, unknown> = {}) {
  return {
    time: '2026-04-18 07:00',
    time_epoch: NOW_EPOCH,
    temp_c: 12,
    temp_f: 53.6,
    feelslike_c: 10,
    feelslike_f: 50,
    humidity: 60,
    wind_kph: 18,
    wind_mph: 11.2,
    wind_degree: 225,
    gust_kph: 30,
    gust_mph: 18.6,
    condition: { text: 'Sunny', code: 1000 },
    chance_of_rain: 20,
    is_day: 1,
    ...overrides,
  };
}

function waDay(overrides: Record<string, unknown> = {}) {
  return {
    date: '2026-04-18',
    day: {
      maxtemp_c: 16,
      maxtemp_f: 60.8,
      mintemp_c: 6,
      mintemp_f: 42.8,
      avghumidity: 55,
      maxwind_kph: 24,
      maxwind_mph: 14.9,
      totalprecip_mm: 3.2,
      totalprecip_in: 0.13,
      daily_chance_of_rain: 40,
      condition: { text: 'Partly cloudy', code: 1003 },
    },
    hour: [],
    ...overrides,
  };
}

describe('WeatherAPIProvider', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  });

  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
  });

  it('throws when constructed without an API key', () => {
    expect(() => new WeatherAPIProvider()).toThrow(/key is not configured/i);
  });

  it('getHourly picks Celsius/kph fields and maps the condition code by daytime', async () => {
    spy = mockWa({
      current: { is_day: 1 },
      forecast: { forecastday: [{ date: '2026-04-18', day: {}, hour: [waHour()] }] },
    });

    const out = await new WeatherAPIProvider('key').getHourly(44.71, -93.42, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      // The real instant, not the zone-less "2026-04-18 07:00" a browser
      // would read in its own zone.
      time: '2026-04-18T12:00:00.000Z',
      temp: 12,
      feelsLike: 10,
      humidity: 60,
      windSpeed: 18, // kph in metric
      windDirection: 225,
      windGust: 30, // gust_kph in metric
      icon: 'sun', // code 1000, is_day=1
      description: 'Sunny',
      precipProbability: 20,
    });
  });

  it('getHourly picks Fahrenheit/mph fields and the night icon variant when is_day=0', async () => {
    spy = mockWa({
      current: { is_day: 0 },
      forecast: { forecastday: [{ date: '2026-04-18', day: {}, hour: [waHour({ is_day: 0 })] }] },
    });

    const out = await new WeatherAPIProvider('key').getHourly(44.71, -93.42, 'imperial');

    expect(out[0].temp).toBe(53.6);
    expect(out[0].windSpeed).toBe(11.2);
    expect(out[0].windDirection).toBe(225);
    expect(out[0].windGust).toBe(18.6); // gust_mph in imperial
    expect(out[0].icon).toBe('moon'); // code 1000, is_day=0
  });

  it('getHourly reads each hour\'s own day flag, not the current one', async () => {
    // Fetched in daylight: the afternoon stays a sun and the evening is a moon.
    spy = mockWa({
      current: { is_day: 1 },
      forecast: {
        forecastday: [{
          date: '2026-04-18',
          day: {},
          hour: [
            waHour({ time_epoch: NOW_EPOCH, is_day: 1 }),
            waHour({ time_epoch: NOW_EPOCH + 8 * 3600, is_day: 0 }),
          ],
        }],
      },
    });

    const out = await new WeatherAPIProvider('key').getHourly(44.71, -93.42, 'imperial');
    expect(out.map((h) => h.icon)).toEqual(['sun', 'moon']);
  });

  it('getHourly keeps the hour in progress and drops older hours', async () => {
    // The strip's "Now" is the hour that started up to an hour ago. Dropping it
    // made "Now" show the next hour's forecast and skipped that hour's column.
    spy = mockWa({
      current: { is_day: 1 },
      forecast: {
        forecastday: [{
          date: '2026-04-18',
          day: {},
          hour: [
            waHour({ time_epoch: NOW_EPOCH - 7200, temp_c: 9 }), // two hours back: gone
            waHour({ time_epoch: NOW_EPOCH - 3600, temp_c: 11 }), // the hour in progress: kept
            waHour({ time_epoch: NOW_EPOCH + 3600, temp_c: 14 }),
          ],
        }],
      },
    });

    const out = await new WeatherAPIProvider('key').getHourly(44.71, -93.42, 'metric');
    expect(out.map((h) => h.temp)).toEqual([11, 14]);
  });

  it('getForecast maps day summaries with metric units and code 1003 → cloud-sun', async () => {
    spy = mockWa({ current: { is_day: 1 }, forecast: { forecastday: [waDay()] } });

    const out = await new WeatherAPIProvider('key').getForecast(44.71, -93.42, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      date: '2026-04-18',
      high: 16,
      low: 6,
      icon: 'cloud-sun', // 1003 with isDay=true
      description: 'Partly cloudy',
      precipProbability: 40,
      precipAmount: 3.2, // mm in metric
      humidity: 55,
      windSpeed: 24, // kph in metric
    });
  });

  it('shows the chance of snow when it is higher than the chance of rain', async () => {
    // A winter day of snow and no rain read 0% when only the rain chance was used.
    spy = mockWa({
      current: { is_day: 1 },
      forecast: {
        forecastday: [waDay({
          day: { ...waDay().day, daily_chance_of_rain: 0, daily_chance_of_snow: 85 },
          hour: [waHour({ chance_of_rain: 0, chance_of_snow: 70 })],
        })],
      },
    });
    const provider = new WeatherAPIProvider('key');
    const [hourly, daily] = await Promise.all([
      provider.getHourly(44.71, -93.42, 'imperial'),
      provider.getForecast(44.71, -93.42, 'imperial'),
    ]);
    expect(hourly[0].precipProbability).toBe(70);
    expect(daily[0].precipProbability).toBe(85);
  });

  it('keeps the rain chance when it is the higher one', async () => {
    spy = mockWa({
      current: { is_day: 1 },
      forecast: {
        forecastday: [waDay({
          day: { ...waDay().day, daily_chance_of_rain: 60, daily_chance_of_snow: 10 },
          hour: [waHour({ chance_of_rain: 55, chance_of_snow: 5 })],
        })],
      },
    });
    const provider = new WeatherAPIProvider('key');
    expect((await provider.getHourly(44.71, -93.42, 'metric'))[0].precipProbability).toBe(55);
    expect((await provider.getForecast(44.71, -93.42, 'metric'))[0].precipProbability).toBe(60);
  });

  it('getForecast uses imperial precip/wind/temp fields in imperial units', async () => {
    spy = mockWa({ current: { is_day: 1 }, forecast: { forecastday: [waDay()] } });
    const out = await new WeatherAPIProvider('key').getForecast(44.71, -93.42, 'imperial');
    expect(out[0].high).toBe(60.8);
    expect(out[0].low).toBe(42.8);
    expect(out[0].windSpeed).toBe(14.9);
    expect(out[0].precipAmount).toBe(0.13); // inches
  });
});

describe('WeatherAPIProvider, one refresh', () => {
  it('asks once for the week and reads the hours of the first two days from it', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    const spy = mockWa({
      current: { is_day: 1 },
      forecast: {
        forecastday: [
          waDay({ date: '2026-04-18', hour: [waHour()] }),
          waDay({ date: '2026-04-19', hour: [waHour({ time_epoch: NOW_EPOCH + 86_400 })] }),
          waDay({ date: '2026-04-20', hour: [waHour({ time_epoch: NOW_EPOCH + 2 * 86_400 })] }),
        ],
      },
    });
    const provider = new WeatherAPIProvider('key');
    const [hourly, forecast] = await Promise.all([
      provider.getHourly(44.71, -93.42, 'metric'),
      provider.getForecast(44.71, -93.42, 'metric'),
    ]);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toContain('days=7');
    // The third day's hours are left out, as when hours had their own two-day request.
    expect(hourly).toHaveLength(2);
    expect(forecast.map((d) => d.date)).toEqual(['2026-04-18', '2026-04-19', '2026-04-20']);
    spy.mockRestore();
    nowSpy.mockRestore();
  });
});

describe('WeatherAPIProvider in the household\'s language', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  let nowSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    nowSpy = vi.spyOn(Date, 'now').mockReturnValue(NOW);
  });
  afterEach(() => {
    spy?.mockRestore();
    nowSpy?.mockRestore();
  });

  it('asks for the household\'s language and reads the rule word from the icon', async () => {
    spy = mockWa({
      forecast: { forecastday: [waDay({ hour: [waHour({ condition: { text: 'Let regn', code: 1183 } })] })] },
    });

    const out = await new WeatherAPIProvider('key', 'da').getHourly(57.1, 9.9, 'metric');

    expect(String(spy.mock.calls[0][0])).toContain('&lang=da');
    expect(out[0].description).toBe('Let regn');
    // "Let regn" cannot be read as English; the code's icon can.
    expect(['rain', 'drizzle']).toContain(out[0].condition);
  });

  it('sends no language and no rule word for an English household', async () => {
    spy = mockWa({ forecast: { forecastday: [waDay({ hour: [waHour()] })] } });

    const out = await new WeatherAPIProvider('key').getHourly(44.71, -93.42, 'metric');

    expect(String(spy.mock.calls[0][0])).not.toContain('lang=');
    expect(out[0].condition).toBeUndefined();
  });
});
