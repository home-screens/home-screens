import { defaultWeatherSource } from '@/lib/module-manifest';
import { getModuleOffer } from '@/lib/module-offer-store';
import type { FamilyGroup, FamilyMember } from '@/types/family';
import { type CalendarFetchStatus, type CalendarPerson, type CalendarSettings, type CalendarSourceStatus, type ModuleType, type TimeFormat } from '@/types/config';
import { getModuleDefinition } from '@/lib/module-registry';
import { hasAnyCalendarSource } from '@/lib/calendar-sources';
import { hasCalendarOwners, livePersonSources } from '@/lib/calendar-source-refs';
import { settingsPath } from './settings-route';
import { isPinnedModule } from './pinned-modules';
import type { FetchError } from './fetch-error';
import type { DisplayDescriptor } from './display-filter';
import { isWeatherProviderId, type WeatherProviderId } from './weather-providers';

/**
 * Raw per-provider weather payloads plus the calendar payload, fetched once by
 * the display and shared across every screen rotation. Lives here rather than
 * beside its fetching hook so `toDisplaySource` can consume it without the
 * lib layer importing a React component.
 */
export interface SharedDisplayData {
  /** The latest payload from each weather source; null or undefined until one lands. */
  weatherByProvider: Record<WeatherProviderId, unknown>;
  /** Providers whose latest fetch failed, keyed by provider id. */
  weatherErrors: Partial<Record<string, FetchError>>;
  /**
   * For a failing provider whose last reading is still on screen, when that
   * reading was fetched. Absent for a provider that is answering.
   */
  weatherStaleSince?: Partial<Record<string, number>>;
  calendarData: unknown;
  calendarStatus: CalendarFetchStatus;
  familyMembers?: FamilyMember[];
  familyGroups?: FamilyGroup[];
  familyState?: 'loading' | 'failed';
}

/** One provider's weather response, as far as the prop builder cares. */
export interface WeatherPayload {
  hourly?: unknown;
  forecast?: unknown;
  minutely?: unknown;
  alerts?: unknown;
}

/** Editor-side settings snapshot driving the WYSIWYG canvas preview. */
export interface PreviewSettings {
  latitude: number | undefined;
  longitude: number | undefined;
  locationName: string | undefined;
  timezone: string | undefined;
  globalProvider: string;
  units: 'metric' | 'imperial';
  fullscreenTheme: string | undefined;
  timeFormat: TimeFormat | undefined;
  /** Settings > Family, for the per-person calendar views. */
  calendarPeople: CalendarPerson[] | undefined;
  /** The household's calendar priority order, so the preview orders events as the wall does. */
  calendarOrder?: string[];
  calendarPeopleState?: 'loading' | 'failed';
  /**
   * Family groups. Only the calendar modules are handed them as a prop (color
   * key and people filter); the chore surfaces read them from `useFamilyData`.
   */
  familyGroups: FamilyGroup[] | undefined;
  /** Whether Settings > Calendar names anything to fetch (see `hasAnyCalendarSource`). */
  calendarConfigured: boolean;
}

interface ProviderWeatherData {
  hourly: unknown[] | null;
  forecast: unknown[] | null;
  minutely: unknown[] | null;
  alerts: unknown[] | null;
}

/** Editor-side fetched preview payloads (see `usePreviewData`). */
export interface PreviewData {
  weatherByProvider: Record<string, ProviderWeatherData>;
  /** Providers the preview could not fetch (no key yet, route error), keyed by provider id. */
  weatherErrors: Record<string, FetchError>;
  calendarEvents: unknown[] | null;
  /** Per-source health from the same payload, so the preview badges saved rows like the kiosk. */
  calendarSourceStatus: CalendarSourceStatus[] | null;
}

/**
 * Normalized view of everything a module component might need, independent of
 * which surface is rendering it. The display and the editor each supply one of
 * these through a thin adapter; `buildModuleProps` knows nothing else.
 *
 * The point of the indirection: a new field added here is a compile error in
 * any adapter that doesn't supply it, so a prop can no longer be wired into the
 * display and silently forgotten in the editor preview (or vice versa).
 */
export interface ModuleDataSource {
  /**
   * Which surface is rendering. The only behavioural difference today: a
   * module whose location is missing gets a `locationSettingsHref` in the
   * editor so its empty state can link to the Location page; on the wall
   * there is nothing to click, so the text stays plain.
   */
  surface: 'display' | 'editor';
  timezone?: string;
  fullscreenTheme?: string;
  /** Household 12/24-hour preference (GlobalSettings.timeFormat). */
  timeFormat?: TimeFormat;
  /** null = no usable coordinates; drives `locationMissing`. */
  location: { lat: number; lon: number } | null;
  /** Human-readable place name for the configured coordinates, when known. */
  locationName?: string;
  weather: {
    globalProvider: string;
    units: 'metric' | 'imperial';
    payloadFor(provider: string): WeatherPayload | null;
    /** Why `payloadFor` is null for this provider, when the surface knows. */
    errorFor(provider: string): FetchError | null;
    /**
     * When the reading `payloadFor` holds was fetched, while this provider's
     * refreshes are failing; null while it answers, or where the surface has
     * no fetch loop (the editor preview).
     */
    staleSinceFor(provider: string): number | null;
  };
  calendarEvents: unknown[] | null;
  /** null = surface has no fetch-health signal (editor preview). */
  calendarStatus: CalendarFetchStatus | null;
  /** Per-source health from the calendar payload; null when absent. */
  calendarSourceStatus: CalendarSourceStatus[] | null;
  /** People with assigned calendars; null when none are set up. */
  calendarPeople: CalendarPerson[] | null;
  /**
   * The household's calendar priority order, most wanted first. Null means
   * none chosen, which leaves every surface in plain time order.
   */
  calendarOrder: string[] | null;
  /**
   * The colours the wall's own recolour sheet offers. Null means the ones
   * every calendar is offered in Settings, which is the normal case.
   */
  calendarSwatches: string[] | null;
  calendarPeopleState?: 'loading' | 'failed';
  /** Family groups; null when there are none. */
  familyGroups: FamilyGroup[] | null;
  /**
   * False when Settings > Calendar names nothing to fetch. The shared fetch
   * never starts in that case, so without this flag a calendar module could
   * not tell "no calendars picked yet" from "still loading".
   */
  calendarConfigured: boolean;
  availableDisplays: DisplayDescriptor[];
  /**
   * The display this render is acting as, and the screen it is on.
   *
   * Only the kiosk knows these. The editor canvas and the hidden
   * background-provider layer leave them undefined, which is exactly what makes
   * a preview fall back to safe behaviour: a tap in the editor must not sleep
   * the real panel, and a preview must not autoplay video.
   *
   * The display route resolves `renderDisplayId` itself rather than reading the
   * URL, because the bare `/display` route renders a multi-display `main`
   * inline without redirecting, so the path alone is unreliable.
   */
  renderDisplayId?: string;
  screenId?: string;
  /**
   * The display the editor is editing, for a module that reads about the
   * computer it is shown on (`followsItsDisplay`). Never set on a wall, where
   * `renderDisplayId` says it; null in single-display mode.
   */
  editedDisplayId?: string | null;
}

/**
 * Resolve a weather-bound module's effective provider. Any module that
 * requires weather data may carry its own `provider`; absent or `global`
 * defers to the household setting.
 */
export function resolveProvider(
  mod: { type: string; config: Record<string, unknown> },
  globalProvider: string,
): string {
  if (getModuleDefinition(mod.type as ModuleType)?.dataRequirements?.includes('weather')) {
    const p = mod.config.provider as string | undefined;
    return (p && p !== 'global') ? p : globalProvider;
  }
  return globalProvider;
}

/**
 * Assemble the shared/extra props a module component needs (location, calendar
 * events, weather data, display registry).
 *
 * Used by the display renderer, the background-provider layer, and the editor
 * canvas preview. All three go through this one function so a module sees the
 * same props wherever it renders.
 */
export function buildModuleProps(
  mod: {
    id?: string;
    type: ModuleType;
    config: Record<string, unknown>;
    size?: { w: number; h: number };
    showOnEveryScreen?: boolean;
    backgroundProvider?: boolean;
  },
  source: ModuleDataSource,
): Record<string, unknown> {
  const props: Record<string, unknown> = {
    // Per-module override: any module may carry a top-level `timezone` config
    // key (clock and date today); '' or absent follows the display setting.
    timezone: (mod.config.timezone as string | undefined) || source.timezone,
    fullscreenTheme: source.fullscreenTheme,
    // Ambient like timezone: every module (calendar, fullscreen-calendar,
    // future plugins) reads the same household clock preference.
    //
    // Passed through as saved. Absent means the formatting language's own
    // clock, which needs the locale, so each module resolves it with
    // `householdTimeFormat` against its `useFormattingLocale()`.
    timeFormat: source.timeFormat,
  };

  const def = getModuleDefinition(mod.type);
  const needsLocation = !!def?.dataRequirements?.includes('location');
  const needsWeather = !!def?.dataRequirements?.includes('weather');
  // Weather-bound modules get coordinates too: their location header falls
  // back to them, and the fullscreen views compute sun times from them.
  if ((needsLocation || needsWeather) && source.location) {
    props.latitude = source.location.lat;
    props.longitude = source.location.lon;
  }

  const needsCalendar = mod.type === 'calendar' || def?.dataRequirements?.includes('calendar');
  if (needsCalendar && source.calendarEvents) {
    props.events = source.calendarEvents;
  }
  // Presence semantic: attached only while nothing is configured, so a
  // household with calendars builds the same props as before.
  if (needsCalendar && !source.calendarConfigured) {
    props.calendarSetup = 'noSources';
  }
  // Attached only while the fetch is actually failing, and that IS the
  // semantic: a healthy display and the editor preview (which has no fetch
  // loop) both mean "nothing to report", so they build identical props and
  // modules read the prop's mere presence as the failure signal.
  if (needsCalendar && source.calendarStatus?.error != null) {
    props.calendarStatus = source.calendarStatus;
  }
  // Presence semantic once more: attached only on a display whose configured
  // calendar fetch has not answered yet (no success, no failure), so a
  // module shows "loading" instead of claiming an empty day it has not
  // checked. The editor preview has no fetch loop (calendarStatus null)
  // and keeps its placeholder; an unconfigured calendar keeps its setup card.
  if (needsCalendar && source.calendarConfigured && source.calendarStatus
    && source.calendarStatus.error == null && source.calendarStatus.updatedAt == null && !source.calendarEvents) {
    props.calendarLoading = true;
  }
  // Same presence semantic per source: attached only while at least one
  // source is failing, so healthy displays and the editor build identical
  // props and never re-render over an all-ok status array.
  if (needsCalendar && source.calendarSourceStatus?.some((s) => !s.ok)) {
    props.sourceStatus = source.calendarSourceStatus;
  }
  // Only attached while people exist, so a household without them builds the
  // same props as before and the per-person views take their fallback path.
  if (needsCalendar && source.calendarPeopleState) props.peopleState = source.calendarPeopleState;
  if (needsCalendar && source.calendarPeople && source.calendarPeople.length > 0) {
    props.people = source.calendarPeople;
  }
  if (needsCalendar && source.familyGroups && source.familyGroups.length > 0) {
    props.groups = source.familyGroups;
  }
  if (needsCalendar && source.calendarOrder && source.calendarOrder.length > 0) {
    props.calendarOrder = source.calendarOrder;
  }
  // Same presence semantic as the rest: attached only once a household has
  // chosen its own colours, so the default case builds the props it always
  // did and the sheet falls back on its own.
  if (needsCalendar && source.calendarSwatches && source.calendarSwatches.length > 0) {
    props.swatches = source.calendarSwatches;
  }

  if (needsWeather) {
    if (!source.location) props.locationMissing = true;
    const provider = resolveProvider(mod, source.weather.globalProvider);
    const payload = source.weather.payloadFor(provider);
    if (payload) {
      props.hourly = payload.hourly ?? [];
      props.forecast = payload.forecast ?? [];
      props.minutely = payload.minutely ?? undefined;
      props.alerts = payload.alerts ?? undefined;
    } else {
      // Presence semantic again: only while there is no payload AND the
      // fetch has failed, so a module can tell "still loading" (no props)
      // from "waiting on setup" / "not updating" (this prop).
      const error = source.weather.errorFor(provider);
      if (error) props.weatherError = error;
    }
    // A kept reading whose refreshes are failing: the card says how old it is.
    const staleSince = payload ? source.weather.staleSinceFor(provider) : null;
    if (staleSince != null) props.weatherStaleSince = staleSince;
    props.units = source.weather.units;
    // The "show location" header needs the geocoded name (coordinates as
    // its fallback were injected above).
    props.locationName = source.locationName;
  }

  // Registry-driven, not a type list in the renderer: a new module of either
  // shape declares itself and cannot be silently left out of the wiring.
  if (def?.rendersAsDisplay) {
    props.renderDisplayId = source.renderDisplayId;
    // The targets its picker can dispatch at: same audience as the flag.
    props.availableDisplays = source.availableDisplays;
  }
  if (def?.needsInstanceAddress) {
    props.displayId = source.renderDisplayId;
    props.screenId = source.screenId;
    props.moduleId = mod.id;
  }
  if (def?.needsBoxSize && mod.size) {
    props.boxSize = { w: mod.size.w, h: mod.size.h };
  }
  // A weather module already has these above; this is for one that shows a
  // temperature of its own in the household's degrees.
  if (def?.needsUnits) props.units = source.weather.units;
  if (def?.followsItsDisplay) {
    const own = source.surface === 'editor' ? source.editedDisplayId : source.renderDisplayId;
    if (own) props.ownDisplayId = own;
  }
  // Presence semantic: attached only while the module is drawn on every
  // screen, on the wall and on the editor canvas alike.
  if (def?.paintsScreenBackground && isPinnedModule(mod)) props.onEveryScreen = true;

  // Editor preview of a location-dependent module with no location: the
  // empty state becomes a link to the Location page. The display never gets
  // this prop, so the same component renders plain text on the wall.
  if (source.surface === 'editor' && !source.location && (needsLocation || needsWeather) && !def?.locationOptional) {
    props.locationSettingsHref = settingsPath({ kind: 'defaults', page: 'location' });
  }

  return props;
}

/**
 * Events out of the raw `/api/calendar` payload, tolerating both shapes the
 * route has emitted: a bare array, and the `{ events, sourceStatus }` object
 * it returns today. `null` means "nothing fetched yet", which callers must
 * keep distinct from an empty feed.
 *
 * Shared with the shared-state publisher in `useSharedDisplayData`, so the
 * bus and the modules can never disagree about what the feed contained.
 */
export function extractCalendarEvents(calendarData: unknown): unknown[] | null {
  if (!calendarData) return null;
  if (Array.isArray(calendarData)) return calendarData;
  return ((calendarData as Record<string, unknown>).events as unknown[] | undefined) ?? [];
}

/**
 * Join the household identity with the calendar-owned source mapping. Only
 * calendars that still exist count, so someone whose only calendar was
 * removed gets no row of their own.
 */
export function calendarPeopleForFamily(
  members: readonly FamilyMember[],
  calendar: CalendarSettings | undefined,
): CalendarPerson[] {
  const personSources = livePersonSources(calendar);
  return members.flatMap(({ id, name, color }) => {
    const sourceIds = personSources?.[id] ?? [];
    return sourceIds.length > 0 ? [{ id, name, color, sourceIds }] : [];
  });
}

/** Adapter: kiosk display. Coordinates come from settings, payloads from the
 *  once-per-display shared fetch. */
export function toDisplaySource(
  settings: {
    timezone?: string;
    fullscreenTheme?: string;
    timeFormat?: TimeFormat;
    locationName?: string;
    weather: { provider: string; units: 'metric' | 'imperial' };
    calendar?: CalendarSettings;
  },
  location: { lat: number; lon: number } | null,
  sharedData: SharedDisplayData,
  availableDisplays: DisplayDescriptor[] = [],
  /** Omitted by the background-provider layer, which is not on a screen. */
  address: { renderDisplayId?: string; screenId?: string } = {},
): ModuleDataSource {
  const calendarData = sharedData.calendarData;
  return {
    surface: 'display',
    timezone: settings.timezone,
    fullscreenTheme: settings.fullscreenTheme,
    timeFormat: settings.timeFormat,
    location,
    locationName: settings.locationName,
    weather: {
      globalProvider: settings.weather.provider,
      units: settings.weather.units,
      payloadFor: (provider) => (isWeatherProviderId(provider)
        ? (sharedData.weatherByProvider[provider] as WeatherPayload | null | undefined) ?? null
        : null),
      errorFor: (provider) => sharedData.weatherErrors[provider] ?? null,
      staleSinceFor: (provider) => sharedData.weatherStaleSince?.[provider] ?? null,
    },
    calendarEvents: extractCalendarEvents(calendarData),
    calendarStatus: sharedData.calendarStatus,
    // Rides the kept-last-good payload: while the whole fetch is failing the
    // display keeps serving the previous body, so the per-source statuses in
    // it persist too ("keeps the last status per source").
    calendarSourceStatus: calendarData && !Array.isArray(calendarData)
      ? ((calendarData as Record<string, unknown>).sourceStatus as CalendarSourceStatus[] | undefined) ?? null
      : null,
    calendarPeople: calendarPeopleForFamily(sharedData.familyMembers ?? [], settings.calendar),
    calendarOrder: settings.calendar?.calendarOrder ?? null,
    calendarSwatches: settings.calendar?.swatches ?? null,
    calendarPeopleState: hasCalendarOwners(settings.calendar) ? sharedData.familyState : undefined,
    familyGroups: sharedData.familyGroups ?? null,
    calendarConfigured: hasAnyCalendarSource(settings.calendar, sharedData.familyMembers),
    availableDisplays,
    renderDisplayId: address.renderDisplayId,
    screenId: address.screenId,
  };
}

/** Adapter: editor canvas preview. Provider payloads stay isolated so changing
 *  a module's source cannot temporarily present the old provider as the new one. */
export function toEditorSource(
  settings: PreviewSettings | null,
  previewData: PreviewData,
  displays: DisplayDescriptor[] = [],
  /** The display being edited; null in single-display mode. */
  editedDisplayId: string | null = null,
): ModuleDataSource {
  const globalProvider = settings?.globalProvider ?? defaultWeatherSource(getModuleOffer());
  return {
    surface: 'editor',
    timezone: settings?.timezone,
    fullscreenTheme: settings?.fullscreenTheme,
    timeFormat: settings?.timeFormat,
    location: settings && settings.latitude != null && settings.longitude != null
      ? { lat: settings.latitude, lon: settings.longitude }
      : null,
    locationName: settings?.locationName,
    weather: {
      globalProvider,
      units: settings?.units ?? 'imperial',
      payloadFor: (provider) => previewData.weatherByProvider[provider] ?? null,
      errorFor: (provider) => previewData.weatherErrors[provider] ?? null,
      staleSinceFor: () => null,
    },
    calendarEvents: previewData.calendarEvents,
    // The editor preview has no display fetch loop to report on (null reads
    // as healthy), but the payload's per-source health is real: a feed the
    // hub can't reach shows the same "not updating" pill and saved-row
    // suffixes here as on the kiosk, so the preview never passes off a
    // saved copy as live.
    calendarStatus: null,
    calendarSourceStatus: previewData.calendarSourceStatus,
    calendarPeople: settings?.calendarPeople ?? null,
    // The preview orders events the same way the wall does, so a change to
    // the order can be judged without walking to the screen.
    calendarOrder: settings?.calendarOrder ?? null,
    // The preview never shows the sheet (it is display-only), but the
    // field is required, so it is answered rather than left to drift.
    calendarSwatches: null,
    calendarPeopleState: settings?.calendarPeopleState,
    familyGroups: settings?.familyGroups ?? null,
    // No settings yet means the editor is still loading, not that the
    // household has no calendars: never flash the setup card over that.
    calendarConfigured: settings ? settings.calendarConfigured : true,
    availableDisplays: displays,
    editedDisplayId,
  };
}
