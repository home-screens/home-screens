import { describe, it, expect, vi, afterEach } from 'vitest';
import { OpenWeatherMapProvider } from '../openweathermap';

// ── Fetch mock ───────────────────────────────────────────────────────
// OWM hits two endpoints: `/data/2.5/weather` (current conditions) and
// `/data/2.5/forecast` (3-hourly list). Route by path so getHourly, which
// fetches both in parallel, gets the right body for each.

function mockOwm(handlers: { current?: unknown; forecast?: unknown }) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : (input as URL | Request).toString();
    const body = url.includes('/forecast?') ? handlers.forecast : handlers.current;
    return new Response(JSON.stringify(body), { status: 200 });
  });
}

const T0 = Date.parse('2026-04-18T12:00:00Z') / 1000;

function owmEntry(overrides: Record<string, unknown> = {}) {
  return {
    dt: T0,
    main: { temp: 12, feels_like: 10, humidity: 60, temp_min: 8, temp_max: 14, pressure: 1012 },
    weather: [{ id: 800, main: 'Clear', description: 'clear sky', icon: '01d' }],
    wind: { speed: 3.5, deg: 180, gust: 10 },
    pop: 0.2,
    ...overrides,
  };
}

describe('OpenWeatherMapProvider', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  afterEach(() => spy?.mockRestore());

  it('throws when constructed without an API key', () => {
    expect(() => new OpenWeatherMapProvider()).toThrow(/API key is not configured/i);
  });

  it('getHourly returns current conditions first, then the forecast list', async () => {
    spy = mockOwm({
      current: owmEntry({ weather: [{ id: 800, main: 'Clear', description: 'clear sky', icon: '01d' }] }),
      forecast: {
        list: [
          owmEntry({ dt: T0 + 3600, main: { temp: 13, feels_like: 11, humidity: 55, temp_min: 12, temp_max: 14, pressure: 1011 }, weather: [{ id: 802, main: 'Clouds', description: 'scattered clouds', icon: '02d' }], pop: 0.5 }),
        ],
      },
    });

    const out = await new OpenWeatherMapProvider('key').getHourly(44.71, -93.42, 'metric');

    expect(out).toHaveLength(2);
    // Current (index 0)
    expect(out[0]).toMatchObject({
      time: '2026-04-18T12:00:00.000Z',
      temp: 12,
      feelsLike: 10,
      humidity: 60,
      icon: 'sun', // 01d
      description: 'Clear sky',
      windSpeed: 12.6, // 3.5 m/s -> km/h under metric
      windDirection: 180,
      windGust: 36, // 10 m/s -> km/h, same conversion as windSpeed
      precipProbability: 50, // the next slot's, the reading itself has none
      pressure: 1012,
    });
    // Forecast (index 1): pop scaled to a percentage
    expect(out[1]).toMatchObject({
      time: '2026-04-18T13:00:00.000Z',
      temp: 13,
      icon: 'cloud-sun', // 02d
      precipProbability: 50,
      windDirection: 180,
      windGust: 36,
      pressure: 1011,
    });
  });

  it.each([
    ['the next slot when none is running', [[1, 0.8], [4, 0.1]], 80],
    ['a slot still running over the next', [[-2, 0], [1, 0.8]], 0],
    ['the next slot once the last one has ended', [[-3, 0.9], [0, 0.1]], 10],
    ['nothing when that slot gives no chance', [[1, undefined], [4, 0.8]], undefined],
    ['nothing without any slots', [], undefined],
  ] as const)('getHourly gives now the chance of %s', async (_, slots, expected) => {
    spy = mockOwm({
      current: owmEntry(),
      forecast: { list: slots.map(([hours, pop]) => owmEntry({ dt: T0 + hours * 3600, pop })) },
    });
    const out = await new OpenWeatherMapProvider('key').getHourly(44.71, -93.42, 'metric');
    expect(out[0].precipProbability).toBe(expected);
  });

  it('getHourly keeps imperial wind and gust as mph and leaves a missing gust unsaid', async () => {
    spy = mockOwm({
      current: owmEntry({ wind: { speed: 8, deg: 270, gust: 15 } }),
      forecast: { list: [owmEntry({ dt: T0 + 3600, wind: { speed: 5, deg: 90 } })] },
    });
    const out = await new OpenWeatherMapProvider('key').getHourly(44.71, -93.42, 'imperial');
    expect(out[0]).toMatchObject({ windSpeed: 8, windDirection: 270, windGust: 15 });
    expect(out[1].windDirection).toBe(90);
    expect(out[1].windGust).toBeUndefined();
  });

  it('getHourly falls back to the thermometer icon and empty description when weather[] is empty', async () => {
    spy = mockOwm({
      current: owmEntry({ weather: [] }),
      forecast: { list: [] },
    });
    const out = await new OpenWeatherMapProvider('key').getHourly(44.71, -93.42, 'metric');
    expect(out[0].icon).toBe('thermometer');
    expect(out[0].description).toBe('');
  });

  it('getForecast aggregates 3-hourly entries into per-day highs/lows and a midday icon', async () => {
    // Two same-day entries: high=max, low=min, midday icon = icons[floor(len/2)].
    spy = mockOwm({
      forecast: {
        list: [
          owmEntry({ dt: T0, main: { temp: 8, feels_like: 6, humidity: 70, temp_min: 8, temp_max: 8, pressure: 1010 }, weather: [{ id: 800, main: 'Clear', description: 'clear sky', icon: '01d' }], pop: 0.1, rain: { '3h': 0 } }),
          owmEntry({ dt: T0 + 3 * 3600, main: { temp: 16, feels_like: 15, humidity: 50, temp_min: 14, temp_max: 16, pressure: 1008 }, weather: [{ id: 500, main: 'Rain', description: 'light rain', icon: '10d' }], pop: 0.6, rain: { '3h': 12.7 } }),
        ],
      },
    });

    const out = await new OpenWeatherMapProvider('key').getForecast(44.71, -93.42, 'metric');

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      date: '2026-04-18',
      high: 16,
      low: 8,
      icon: 'cloud-drizzle', // icons[1] = '10d'
      description: 'Light rain',
      precipProbability: 60, // max(10, 60)
      humidity: 60, // avg(70, 50)
      windSpeed: 13, // round(avg(3.5, 3.5) m/s * 3.6)
      precipAmount: 12.7, // metric mm summed
    });
  });

  it('getForecast converts summed precipitation to inches in imperial units', async () => {
    spy = mockOwm({
      forecast: {
        list: [owmEntry({ dt: T0, rain: { '3h': 25.4 } })],
      },
    });
    const out = await new OpenWeatherMapProvider('key').getForecast(44.71, -93.42, 'imperial');
    expect(out[0].precipAmount).toBe(1); // 25.4mm / 25.4 = 1.00in
  });
});

describe('OpenWeatherMapProvider forecast days', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  afterEach(() => spy?.mockRestore());

  // 3-hourly slots on the UTC grid for a Chicago location (UTC-5 in September).
  // 00:00Z and 03:00Z are 7 pm and 10 pm on Tuesday Sep 22 in Chicago; 06:00Z
  // is 1 am Wednesday. Bucketed by UTC day, all three landed on Wednesday and
  // tonight's readings became tomorrow's high and low.
  const at = (iso: string, temp: number) =>
    owmEntry({ dt: Date.parse(iso) / 1000, main: { temp, feels_like: temp, humidity: 50, temp_min: temp, temp_max: temp, pressure: 1010 } });
  const list = [at('2026-09-23T00:00:00Z', 24), at('2026-09-23T03:00:00Z', 20), at('2026-09-23T06:00:00Z', 15)];

  it("groups entries into the location's days using the response's offset", async () => {
    spy = mockOwm({ forecast: { list, city: { timezone: -5 * 3600 } } });
    const out = await new OpenWeatherMapProvider('key').getForecast(44.71, -93.42, 'metric', 'Europe/Berlin');
    expect(out.map((d) => [d.date, d.high, d.low])).toEqual([
      ['2026-09-22', 24, 20],
      ['2026-09-23', 15, 15],
    ]);
  });

  it('falls back to the household zone when the response has no offset', async () => {
    spy = mockOwm({ forecast: { list } });
    const out = await new OpenWeatherMapProvider('key').getForecast(44.71, -93.42, 'metric', 'America/Chicago');
    expect(out.map((d) => d.date)).toEqual(['2026-09-22', '2026-09-23']);
  });
});

describe('OpenWeatherMapProvider in the household\'s language', () => {
  let spy: ReturnType<typeof vi.spyOn>;
  afterEach(() => spy?.mockRestore());
  const urls = () => spy.mock.calls.map((call: unknown[]) => String(call[0]));

  it('asks both endpoints for the language and reads the rule word from the untranslated group', async () => {
    spy = mockOwm({
      current: owmEntry({ weather: [{ id: 804, main: 'Clouds', description: 'overskyet', icon: '04d' }] }),
      forecast: { list: [owmEntry({ dt: T0 + 3600, weather: [{ id: 500, main: 'Rain', description: 'let regn', icon: '10d' }] })] },
    });

    const out = await new OpenWeatherMapProvider('key', 'da').getHourly(57.1, 9.9, 'metric');

    expect(urls().every((url: string) => url.includes('&lang=da'))).toBe(true);
    // "Overskyet" has no English word in it; `main` still says Clouds.
    expect(out[0]).toMatchObject({ description: 'Overskyet', condition: 'clouds' });
    expect(out[1]).toMatchObject({ description: 'Let regn', condition: 'rain' });
    expect(out[0].conditionKey).toBeUndefined();
  });

  it('sends no language and no rule word for an English household', async () => {
    spy = mockOwm({ current: owmEntry(), forecast: { list: [] } });

    const out = await new OpenWeatherMapProvider('key').getHourly(44.71, -93.42, 'metric');

    expect(urls().some((url: string) => url.includes('lang='))).toBe(false);
    expect(out[0].condition).toBeUndefined();
  });
});
