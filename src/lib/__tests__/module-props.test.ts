import { describe, it, expect } from 'vitest';
import {
  calendarPeopleForFamily,
  buildModuleProps,
  resolveProvider,
  toDisplaySource,
  toEditorSource,
  type PreviewData,
  type PreviewSettings,
  type SharedDisplayData,
} from '../module-props';
import { buildPersonRows, eventsForRow } from '../calendar-people';
import type { CalendarEvent, CalendarSettings, ModuleType } from '@/types/config';
import { emptyWeatherPayloads } from '@/lib/weather-providers';

/**
 * The display and the editor canvas render the same module components from
 * different data sources. They used to do it through two hand-maintained
 * prop-builders, so a prop added to one silently went missing in the other.
 * These tests pin the replacement: one builder, two adapters, equivalent props.
 */

const LOCATION = { lat: 44.7133, lon: -93.4227 };

const WEATHER_PAYLOAD = {
  hourly: [{ temp: 72 }],
  forecast: [{ high: 78 }],
  minutely: [{ precipitation: 0 }],
  alerts: [{ event: 'Heat Advisory' }],
};

const EVENTS = [{ id: 'e1', summary: 'Dentist' }];

const emptyShared = (): SharedDisplayData => ({
  weatherByProvider: emptyWeatherPayloads(),
  weatherErrors: {},
  calendarData: null,
  calendarStatus: { error: null, updatedAt: null },
});

const CALENDAR_SETTINGS = { googleCalendarIds: ['family@example.com'] } as CalendarSettings;

const displaySettings = {
  timezone: 'America/Chicago',
  fullscreenTheme: 'midnight',
  locationName: 'Prior Lake, MN',
  weather: { provider: 'weatherapi', units: 'imperial' as const },
  calendar: CALENDAR_SETTINGS,
};

const previewSettings: PreviewSettings = {
  latitude: LOCATION.lat,
  longitude: LOCATION.lon,
  locationName: 'Prior Lake, MN',
  timezone: 'America/Chicago',
  globalProvider: 'weatherapi',
  units: 'imperial',
  fullscreenTheme: 'midnight',
  timeFormat: undefined,
  calendarPeople: undefined,
  familyGroups: undefined,
  calendarConfigured: true,
};

const previewData: PreviewData = {
  weatherErrors: {}, weatherByProvider: { weatherapi: WEATHER_PAYLOAD },
  calendarEvents: EVENTS,
  calendarSourceStatus: null,
};

const displaySource = () => toDisplaySource(
  displaySettings,
  LOCATION,
  { ...emptyShared(), weatherByProvider: { ...emptyWeatherPayloads(), weatherapi: WEATHER_PAYLOAD }, calendarData: { events: EVENTS } },
);

const editorSource = () => toEditorSource(previewSettings, previewData);

const instance = (type: ModuleType, config: Record<string, unknown> = {}) => ({ type, config });

describe('adapter equivalence', () => {
  // Every branch buildModuleProps can take: weather, calendar, the registry
  // `location` requirement, display-control, and a module wanting none of it.
  const TYPES: ModuleType[] = ['weather', 'calendar', 'moon-phase', 'display-control', 'clock'];

  for (const type of TYPES) {
    it(`produces identical props for ${type} from equivalent inputs`, () => {
      expect(buildModuleProps(instance(type), displaySource()))
        .toEqual(buildModuleProps(instance(type), editorSource()));
    });
  }

  it('resolves a per-module provider override the same way on both surfaces', () => {
    const mod = instance('weather', { provider: 'noaa' });
    const shared = { ...emptyShared(), weatherByProvider: { ...emptyWeatherPayloads(), noaa: WEATHER_PAYLOAD } };
    const fromDisplay = buildModuleProps(mod, toDisplaySource(displaySettings, LOCATION, shared));
    const fromEditor = buildModuleProps(mod, toEditorSource(previewSettings, {
      weatherErrors: {}, weatherByProvider: { noaa: WEATHER_PAYLOAD },
      calendarEvents: null,
      calendarSourceStatus: null,
    }));
    expect(fromDisplay.hourly).toEqual(WEATHER_PAYLOAD.hourly);
    expect(fromEditor.hourly).toEqual(WEATHER_PAYLOAD.hourly);
  });

  it('flags locationMissing on both surfaces when coordinates are unset', () => {
    const noCoords: PreviewSettings = { ...previewSettings, latitude: undefined, longitude: undefined };
    expect(buildModuleProps(instance('weather'), toDisplaySource(displaySettings, null, emptyShared())).locationMissing).toBe(true);
    expect(buildModuleProps(instance('weather'), toEditorSource(noCoords, previewData)).locationMissing).toBe(true);
  });
});

describe('buildModuleProps', () => {
  it('threads coordinates to modules declaring the location requirement', () => {
    const props = buildModuleProps(instance('moon-phase'), displaySource());
    expect(props).toMatchObject({ latitude: LOCATION.lat, longitude: LOCATION.lon });
  });

  it('threads coordinates and the place name to weather, which does not declare it', () => {
    const props = buildModuleProps(instance('weather'), displaySource());
    expect(props).toMatchObject({
      latitude: LOCATION.lat,
      longitude: LOCATION.lon,
      locationName: 'Prior Lake, MN',
      units: 'imperial',
    });
  });

  it('leaves weather payload props absent when no data has arrived', () => {
    const props = buildModuleProps(instance('weather'), toDisplaySource(displaySettings, LOCATION, emptyShared()));
    expect(props).not.toHaveProperty('hourly');
    expect(props).not.toHaveProperty('forecast');
    expect(props.units).toBe('imperial');
  });

  it('omits events rather than passing null when no calendar data has arrived', () => {
    const props = buildModuleProps(instance('calendar'), toEditorSource(previewSettings, {
      weatherErrors: {}, weatherByProvider: {},
      calendarEvents: null,
      calendarSourceStatus: null,
    }));
    expect(props).not.toHaveProperty('events');
  });

  it('flags a configured calendar as loading only on a display whose first fetch is still out', () => {
    // Nothing fetched yet, nothing failed: the module must not claim a free day.
    const pending = toDisplaySource(displaySettings, LOCATION, emptyShared());
    expect(buildModuleProps(instance('calendar'), pending).calendarLoading).toBe(true);
    expect(buildModuleProps(instance('fullscreen-calendar'), pending).calendarLoading).toBe(true);
    expect(buildModuleProps(instance('clock'), pending)).not.toHaveProperty('calendarLoading');
    // Answered, failed, unconfigured, or the editor preview: not loading.
    expect(buildModuleProps(instance('calendar'), displaySource())).not.toHaveProperty('calendarLoading');
    const failed = toDisplaySource(displaySettings, LOCATION, { ...emptyShared(), calendarStatus: { error: 'boom', updatedAt: null } });
    expect(buildModuleProps(instance('calendar'), failed)).not.toHaveProperty('calendarLoading');
    const unconfigured = toDisplaySource({ ...displaySettings, calendar: undefined }, LOCATION, emptyShared());
    expect(buildModuleProps(instance('calendar'), unconfigured)).not.toHaveProperty('calendarLoading');
    expect(buildModuleProps(instance('calendar'), toEditorSource(previewSettings, {
      weatherErrors: {}, weatherByProvider: {}, calendarEvents: null, calendarSourceStatus: null,
    }))).not.toHaveProperty('calendarLoading');
  });

  it('the editor preview passes per-source health through like the display does', () => {
    // A feed the hub cannot reach must badge its saved rows in the preview
    // too; only the whole-fetch status (calendarStatus) is display-only.
    const failing = [{ id: 'ics-1', name: 'Cozi', ok: false, error: 'Could not reach the link', fetchedAt: null }];
    const props = buildModuleProps(instance('calendar'), toEditorSource(previewSettings, {
      weatherErrors: {}, weatherByProvider: {},
      calendarEvents: [],
      calendarSourceStatus: failing,
    }));
    expect(props.sourceStatus).toEqual(failing);
    expect(props).not.toHaveProperty('calendarStatus');
  });

  it('flags a calendar module with nothing configured on both surfaces, never on a configured one', () => {
    const unconfiguredDisplay = toDisplaySource({ ...displaySettings, calendar: undefined }, LOCATION, emptyShared());
    const unconfiguredEditor = toEditorSource({ ...previewSettings, calendarConfigured: false }, previewData);
    expect(buildModuleProps(instance('calendar'), unconfiguredDisplay).calendarSetup).toBe('noSources');
    expect(buildModuleProps(instance('fullscreen-calendar'), unconfiguredEditor).calendarSetup).toBe('noSources');
    expect(buildModuleProps(instance('calendar'), displaySource())).not.toHaveProperty('calendarSetup');
    expect(buildModuleProps(instance('clock'), unconfiguredDisplay)).not.toHaveProperty('calendarSetup');
    // Settings still loading in the editor is not "no calendars".
    expect(buildModuleProps(instance('calendar'), toEditorSource(null, previewData))).not.toHaveProperty('calendarSetup');
  });

  it('gives display-control the registered displays', () => {
    const displays = [{ id: 'kitchen', name: 'Kitchen' }];
    const props = buildModuleProps(
      instance('display-control'),
      toDisplaySource(displaySettings, LOCATION, emptyShared(), displays),
    );
    expect(props.availableDisplays).toEqual(displays);
  });

  it('gives both calendars their screen and id on a display only, so their lists scroll there and never in the preview', () => {
    for (const type of ['calendar', 'fullscreen-calendar'] as const) {
      const mod = { id: 'cal-1', type, config: {} };
      const onWall = buildModuleProps(mod, toDisplaySource(displaySettings, LOCATION, emptyShared(), [], { renderDisplayId: 'main', screenId: 's1' }));
      expect(onWall).toMatchObject({ screenId: 's1', moduleId: 'cal-1' });
      const inEditor = buildModuleProps(mod, editorSource());
      expect(inEditor.screenId).toBeUndefined();
    }
  });

  it('does not give availableDisplays to other module types', () => {
    const props = buildModuleProps(instance('clock'), toDisplaySource(displaySettings, LOCATION, emptyShared(), [
      { id: 'kitchen', name: 'Kitchen' },
    ]));
    expect(props).not.toHaveProperty('availableDisplays');
  });

  it('tells a countdown it is on every screen, on the wall and in the editor alike, and nothing else', () => {
    for (const source of [displaySource(), editorSource()]) {
      expect(buildModuleProps({ ...instance('countdown'), showOnEveryScreen: true }, source).onEveryScreen).toBe(true);
      expect(buildModuleProps(instance('countdown'), source)).not.toHaveProperty('onEveryScreen');
      // A hidden background copy is never drawn on every screen.
      expect(buildModuleProps({ ...instance('countdown'), showOnEveryScreen: true, backgroundProvider: true }, source)).not.toHaveProperty('onEveryScreen');
      // A module that never paints behind its screen has no use for it.
      expect(buildModuleProps({ ...instance('clock'), showOnEveryScreen: true }, source)).not.toHaveProperty('onEveryScreen');
    }
  });
});

describe('toDisplaySource', () => {
  it('accepts the calendar payload as a bare array or an {events} envelope', () => {
    const wrapped = toDisplaySource(displaySettings, LOCATION, { ...emptyShared(), calendarData: { events: EVENTS } });
    const bare = toDisplaySource(displaySettings, LOCATION, { ...emptyShared(), calendarData: EVENTS });
    expect(wrapped.calendarEvents).toEqual(EVENTS);
    expect(bare.calendarEvents).toEqual(EVENTS);
  });

  it('returns null for a provider that was never fetched', () => {
    expect(displaySource().weather.payloadFor('pirateweather')).toBeNull();
  });

  it('hands a weather card the time of a reading kept through failed refreshes', () => {
    const error = { kind: 'transient' as const, message: 'down' };
    const shared = {
      ...emptyShared(),
      weatherByProvider: { ...emptyWeatherPayloads(), weatherapi: WEATHER_PAYLOAD },
      weatherErrors: { weatherapi: error },
      weatherStaleSince: { weatherapi: 1_700_000_000_000 },
    };
    const props = buildModuleProps(instance('weather'), toDisplaySource(displaySettings, LOCATION, shared));
    expect(props.weatherStaleSince).toBe(1_700_000_000_000);
    expect(props.hourly).toEqual(WEATHER_PAYLOAD.hourly);
    // A provider that answers has no stale time, and the editor preview never does.
    expect(buildModuleProps(instance('weather'), displaySource()).weatherStaleSince).toBeUndefined();
    expect(buildModuleProps(instance('weather'), editorSource()).weatherStaleSince).toBeUndefined();
  });
});

describe('toEditorSource', () => {
  it('does not present the global payload as a switched provider while it is fetching', () => {
    const source = toEditorSource(previewSettings, previewData);
    expect(source.weather.payloadFor('pirateweather')).toBeNull();
  });

  it('reports a provider failure without borrowing another payload', () => {
    const error = { kind: 'setup' as const, message: 'no key', setup: { needs: 'key' as const, service: 'OpenWeatherMap' } };
    const source = toEditorSource(previewSettings, { ...previewData, weatherErrors: { openweathermap: error } });
    expect(source.weather.payloadFor('openweathermap')).toBeNull();
    expect(source.weather.errorFor('openweathermap')).toEqual(error);
    // The global provider's own failure is not attributed to other providers.
    const globalFailed = toEditorSource(previewSettings, { weatherErrors: { weatherapi: error }, weatherByProvider: {}, calendarEvents: null, calendarSourceStatus: null });
    expect(globalFailed.weather.errorFor('open-meteo')).toBeNull();
  });

  it('supplies safe defaults before the config has loaded', () => {
    const source = toEditorSource(null, { weatherErrors: {}, weatherByProvider: {}, calendarEvents: null, calendarSourceStatus: null });
    expect(source.location).toBeNull();
    expect(source.weather.units).toBe('imperial');
    expect(source.weather.globalProvider).toBe('open-meteo');
  });
});

describe('per-module timezone override', () => {
  it('a config timezone wins over the display setting on both surfaces', () => {
    const mod = instance('clock', { timezone: 'Asia/Tokyo' });
    expect(buildModuleProps(mod, displaySource()).timezone).toBe('Asia/Tokyo');
    expect(buildModuleProps(mod, editorSource()).timezone).toBe('Asia/Tokyo');
  });

  it("an empty-string override ('use display setting') falls back to the display timezone", () => {
    const mod = instance('date', { timezone: '' });
    expect(buildModuleProps(mod, displaySource()).timezone).toBe('America/Chicago');
  });

  it('no override passes the display timezone through unchanged', () => {
    expect(buildModuleProps(instance('clock'), displaySource()).timezone).toBe('America/Chicago');
  });
});

describe('timeFormat threading', () => {
  it('buildModuleProps passes a resolved timeFormat to every module (ambient, like timezone)', () => {
    const source = toDisplaySource({ ...displaySettings, timeFormat: '24h' }, LOCATION, emptyShared());
    const cal = buildModuleProps(instance('calendar'), source);
    expect(cal.timeFormat).toBe('24h');
    const other = buildModuleProps(instance('clock'), source);
    expect(other.timeFormat).toBe('24h');
  });

  it('passes an unset preference through as undefined rather than collapsing it to 12h', () => {
    // Unset means the formatting language's own clock, which needs the
    // locale, so each module resolves it (`householdTimeFormat`). The builder
    // used to substitute '12h' here, which made a de-DE household 12-hour.
    const cal = buildModuleProps(instance('calendar'), toDisplaySource(displaySettings, LOCATION, emptyShared()));
    expect(cal.timeFormat).toBeUndefined();
  });

  it('toDisplaySource reads settings.timeFormat', () => {
    const source = toDisplaySource({ ...displaySettings, timeFormat: '24h' }, null, emptyShared());
    expect(source.timeFormat).toBe('24h');
  });

  it('toEditorSource reads the preview settings snapshot', () => {
    const source = toEditorSource({ ...previewSettings, timeFormat: '24h' }, { weatherErrors: {}, weatherByProvider: {}, calendarEvents: null, calendarSourceStatus: null });
    expect(source.timeFormat).toBe('24h');
  });
});

describe('resolveProvider', () => {
  it("defers to the global provider for 'global' and for non-weather modules", () => {
    expect(resolveProvider({ type: 'weather', config: { provider: 'global' } }, 'noaa')).toBe('noaa');
    expect(resolveProvider({ type: 'weather', config: {} }, 'noaa')).toBe('noaa');
    expect(resolveProvider({ type: 'plugin:strava', config: { provider: 'yr' } }, 'noaa')).toBe('noaa');
  });

  it('honours a weather module override', () => {
    expect(resolveProvider({ type: 'weather', config: { provider: 'yr' } }, 'noaa')).toBe('yr');
  });

  it('honours a Full-Screen Weather override and defers when it has none', () => {
    expect(resolveProvider({ type: 'fullscreen-weather', config: { provider: 'open-meteo' } }, 'weatherapi')).toBe('open-meteo');
    expect(resolveProvider({ type: 'fullscreen-weather', config: { provider: 'global' } }, 'weatherapi')).toBe('weatherapi');
    expect(resolveProvider({ type: 'fullscreen-weather', config: {} }, 'weatherapi')).toBe('weatherapi');
  });
});

describe('calendar family roster join', () => {
  const familyMembers = [
    { id: 'm1', name: 'Alex renamed', color: '#aabbcc', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' },
    { id: 'm2', name: 'Quiet person', color: '#ddeeff', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' },
  ];
  const feed = (id: string) => ({ id, type: 'ical' as const, name: id, url: `https://example.com/${id}.ics`, color: '#000000', enabled: true });
  const WITH_FEEDS = { ...CALENDAR_SETTINGS, icalSources: [feed('work'), feed('school')] };

  it('takes names, colors and order from family, with source ownership from calendar settings', () => {
    const source = toDisplaySource({
      ...displaySettings,
      calendar: { ...WITH_FEEDS, personSources: { m1: ['work', 'school'], removed: ['old'] } },
    }, LOCATION, { ...emptyShared(), familyMembers });
    expect(source.calendarPeople).toEqual([
      { id: 'm1', name: 'Alex renamed', color: '#aabbcc', sourceIds: ['work', 'school'] },
    ]);
  });

  it('gives nobody a row for a calendar that was removed', () => {
    // A removed feed used to leave its owner on the family grid and free
    // time views with an empty row, and nothing in Settings could clear it.
    const calendar = { ...CALENDAR_SETTINGS, icalSources: [feed('work')], personSources: { m1: ['work', 'gone'], m2: ['gone'] } };
    expect(calendarPeopleForFamily(familyMembers, calendar)).toEqual([
      { id: 'm1', name: 'Alex renamed', color: '#aabbcc', sourceIds: ['work'] },
    ]);
    const shared = { ...emptyShared(), familyMembers, familyState: 'loading' as const };
    const onlyGone = { ...displaySettings, calendar: { ...CALENDAR_SETTINGS, personSources: { m2: ['gone'] } } };
    expect(buildModuleProps(instance('fullscreen-calendar'), toDisplaySource(onlyGone, LOCATION, shared)).peopleState).toBeUndefined();
  });

  it('keeps a calendar assigned to two people on both rows and unassigned events on Everyone', () => {
    const people = calendarPeopleForFamily(familyMembers, { ...WITH_FEEDS, personSources: { m1: ['school'], m2: ['school'] } });
    const events = [{ id: 'class', sourceId: 'school' }, { id: 'dinner', sourceId: 'shared' }] as CalendarEvent[];
    const rows = buildPersonRows(events, people, { everyoneLabel: 'Everyone', everyoneColor: '#999999', includeEveryone: true });
    expect(rows.map((row) => row.name)).toEqual(['Everyone', 'Alex renamed', 'Quiet person']);
    expect(rows.map((row) => eventsForRow(events, row, rows).map((event) => event.id))).toEqual([['dinner'], ['class'], ['class']]);
  });

  it('passes cold roster readiness only when calendar ownership is configured, for both renderers', () => {
    const shared = { ...emptyShared(), familyState: 'loading' as const };
    const settings = { ...displaySettings, calendar: { ...WITH_FEEDS, personSources: { m1: ['school'] } } };
    const displayProps = buildModuleProps(instance('fullscreen-calendar'), toDisplaySource(settings, LOCATION, shared));
    expect(displayProps.peopleState).toBe('loading');
    expect(buildModuleProps(instance('fullscreen-calendar'), toDisplaySource(displaySettings, LOCATION, shared)).peopleState).toBeUndefined();
    const editorProps = buildModuleProps(instance('fullscreen-calendar'), toEditorSource({ ...previewSettings, calendarPeopleState: 'failed' }, { weatherErrors: {}, weatherByProvider: {}, calendarEvents: null, calendarSourceStatus: null }));
    expect(editorProps.peopleState).toBe('failed');
  });

  it('does not render a removed person from a stale source mapping', () => {
    const source = toDisplaySource({
      ...displaySettings,
      calendar: { ...CALENDAR_SETTINGS, personSources: { removed: ['old'] } },
    }, LOCATION, { ...emptyShared(), familyMembers: [] });
    expect(source.calendarPeople).toEqual([]);
  });
});
