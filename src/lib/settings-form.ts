import type { CalendarEventEntry, CalendarOverride, GlobalSettings, ICalSource, ICloudSource, ScreensaverSettings, SleepSettings } from '@/types/config';
import { DEFAULT_WAKE_HOLD_MINUTES } from '@/lib/sleep-timeline';
import { DEFAULT_ROTATION_SECONDS, DISPLAY_FIELD_FALLBACKS } from '@/lib/display-override-fields';

/**
 * Form state ↔ GlobalSettings transforms for the Defaults settings page.
 *
 * `toFormState` projects the persisted `GlobalSettings` shape (seconds stored
 * as milliseconds, optional schedules, nested provider objects) into a flat
 * form state suitable for controlled inputs. `toConfigSettings` inverts the
 * projection. The two are intentional mirrors: when adding a new default
 * setting, update both along with `FORM_DEFAULTS`, and the round-trip test
 * in `__tests__/settings-form.test.ts` will catch drift.
 */

export interface DisplayState {
  displayWidth: number;
  displayHeight: number;
  displayTransform: string;
  /** Six numbers that line touch up with the picture; null follows the rotation. */
  touchMatrix: number[] | null;
  rotationInterval: number;
  cursorHideSeconds: number;
  transitionEffect: string;
  transitionDuration: number;
  fullscreenTheme: string;
  pauseEnabled: boolean;
  pauseTimeoutSeconds: number;
  swipeEnabled: boolean;
  setupHintEnabled: boolean;
  showRotationProgress: boolean;
  showPaginationDots: boolean;
  pixelShift: boolean;
}

export interface LocationState {
  lat: string;
  lon: string;
  locationName: string | null;
  timezone: string;
}

export interface WeatherState {
  provider: string;
  units: string;
  /** Radar server for the rain map; '' means the public LibreWXR server. */
  radarServerUrl: string;
}

export interface CalendarState {
  selectedCalendarIds: string[];
  icalSources: ICalSource[];
  icloudSources: ICloudSource[];
  personSources: Record<string, string[]>;
  daysAhead: number;
  holidayCountry: string;
  hideDeclined: boolean;
  /** Adding events from the phone and the wall; null until it is first turned on. */
  eventEntry: CalendarEventEntry | null;
  /** `settings.calendarWallEntry`: the walls may add too. */
  wallEntry: boolean;
  /**
   * Per-calendar name/colour overrides. Must appear in BOTH mappings below:
   * read out of settings into the form, and written back when it saves.
   */
  calendarOverrides?: Record<string, CalendarOverride>;
  calendarOrder?: string[];
  swatches?: string[];
}

export interface SleepState {
  sleepEnabled: boolean;
  idleDimEnabled: boolean;
  dimAfterMinutes: number;
  sleepAfterMinutes: number;
  dimBrightness: number;
  dimScheduleEnabled: boolean;
  dimStartTime: string;
  dimEndTime: string;
  sleepScheduleEnabled: boolean;
  sleepStartTime: string;
  sleepEndTime: string;
  wakeHoldMinutes: number;
  panelPowerOff: boolean;
  screensaverMode: string;
  /** The screen picked as the screensaver; empty when none is. */
  screensaverScreenId: string;
}

export interface AlertState {
  alertsEnabled: boolean;
  alertsPosition: string;
  alertsMaxVisible: number;
  alertsDefaultDuration: number;
  alertsScale: number;
}

export interface SettingsState {
  display: DisplayState;
  location: LocationState;
  weather: WeatherState;
  calendar: CalendarState;
  sleep: SleepState;
  alerts: AlertState;
}

export const FORM_DEFAULTS: SettingsState = {
  display: {
    rotationInterval: DEFAULT_ROTATION_SECONDS,
    displayWidth: 1080,
    displayHeight: 1920,
    displayTransform: '90',
    touchMatrix: null,
    cursorHideSeconds: DISPLAY_FIELD_FALLBACKS.cursorHideSeconds,
    transitionEffect: DISPLAY_FIELD_FALLBACKS.transitionEffect,
    transitionDuration: DISPLAY_FIELD_FALLBACKS.transitionDuration,
    fullscreenTheme: DISPLAY_FIELD_FALLBACKS.fullscreenTheme,
    pauseEnabled: DISPLAY_FIELD_FALLBACKS.pauseEnabled,
    pauseTimeoutSeconds: DISPLAY_FIELD_FALLBACKS.pauseTimeoutSeconds,
    swipeEnabled: DISPLAY_FIELD_FALLBACKS.swipeEnabled,
    setupHintEnabled: DISPLAY_FIELD_FALLBACKS.setupHintEnabled,
    showRotationProgress: DISPLAY_FIELD_FALLBACKS.showRotationProgress,
    showPaginationDots: DISPLAY_FIELD_FALLBACKS.showPaginationDots,
    pixelShift: DISPLAY_FIELD_FALLBACKS.pixelShift,
  },
  location: { lat: '', lon: '', locationName: null, timezone: '' },
  weather: { provider: 'open-meteo', units: 'imperial', radarServerUrl: '' },
  calendar: { selectedCalendarIds: [], icalSources: [], icloudSources: [], personSources: {}, daysAhead: 7, holidayCountry: '', hideDeclined: false, eventEntry: null, wallEntry: true },
  sleep: {
    sleepEnabled: false,
    idleDimEnabled: true,
    dimAfterMinutes: 10,
    sleepAfterMinutes: 0,
    dimBrightness: 20,
    dimScheduleEnabled: false,
    dimStartTime: '23:00',
    dimEndTime: '06:00',
    sleepScheduleEnabled: false,
    sleepStartTime: '23:00',
    sleepEndTime: '06:00',
    wakeHoldMinutes: DEFAULT_WAKE_HOLD_MINUTES,
    panelPowerOff: false,
    screensaverMode: 'clock',
    screensaverScreenId: '',
  },
  alerts: { alertsEnabled: true, alertsPosition: 'top', alertsMaxVisible: 3, alertsDefaultDuration: 0, alertsScale: 1 },
};

/**
 * Sleep + screensaver halves of the form transforms, exported separately
 * because `SleepSubtab` (the per-display whole-block override) needs exactly
 * this pair without the rest of `SettingsState`. Keeping one implementation
 * matters beyond tidiness: `idleDimEnabled` is optional on `SleepSettings`,
 * so a forked copy that forgot the field would typecheck and silently reset
 * the user's choice to true on every per-display save.
 */
export function sleepConfigToForm(
  sleep: SleepSettings | undefined,
  screensaver: ScreensaverSettings | undefined,
): SleepState {
  return {
    sleepEnabled: sleep?.enabled ?? false,
    idleDimEnabled: sleep?.idleDimEnabled ?? true,
    dimAfterMinutes: sleep?.dimAfterMinutes ?? FORM_DEFAULTS.sleep.dimAfterMinutes,
    sleepAfterMinutes: sleep?.sleepAfterMinutes ?? FORM_DEFAULTS.sleep.sleepAfterMinutes,
    dimBrightness: sleep?.dimBrightness ?? FORM_DEFAULTS.sleep.dimBrightness,
    dimScheduleEnabled: !!sleep?.dimSchedule,
    dimStartTime: sleep?.dimSchedule?.startTime ?? FORM_DEFAULTS.sleep.dimStartTime,
    dimEndTime: sleep?.dimSchedule?.endTime ?? FORM_DEFAULTS.sleep.dimEndTime,
    sleepScheduleEnabled: !!sleep?.schedule,
    sleepStartTime: sleep?.schedule?.startTime ?? FORM_DEFAULTS.sleep.sleepStartTime,
    sleepEndTime: sleep?.schedule?.endTime ?? FORM_DEFAULTS.sleep.sleepEndTime,
    wakeHoldMinutes: sleep?.wakeHoldMinutes ?? DEFAULT_WAKE_HOLD_MINUTES,
    panelPowerOff: sleep?.panelPowerOff ?? false,
    screensaverMode: screensaver?.mode ?? FORM_DEFAULTS.sleep.screensaverMode,
    screensaverScreenId: screensaver?.screenId ?? '',
  };
}

export function sleepFormToConfig(sleep: SleepState): {
  sleep: SleepSettings;
  screensaver: ScreensaverSettings;
} {
  return {
    sleep: {
      enabled: sleep.sleepEnabled,
      idleDimEnabled: sleep.idleDimEnabled,
      dimAfterMinutes: sleep.dimAfterMinutes,
      sleepAfterMinutes: sleep.sleepAfterMinutes,
      dimBrightness: sleep.dimBrightness,
      ...(sleep.dimScheduleEnabled ? { dimSchedule: { startTime: sleep.dimStartTime, endTime: sleep.dimEndTime } } : {}),
      ...(sleep.sleepScheduleEnabled ? { schedule: { startTime: sleep.sleepStartTime, endTime: sleep.sleepEndTime } } : {}),
      wakeHoldMinutes: sleep.wakeHoldMinutes,
      // Omitted while false so configs that never touched it stay as they were.
      ...(sleep.panelPowerOff ? { panelPowerOff: true } : {}),
    },
    screensaver: {
      mode: sleep.screensaverMode as ScreensaverSettings['mode'],
      // The screen is kept only while a screen is the screensaver.
      ...(sleep.screensaverMode === 'screen' && sleep.screensaverScreenId ? { screenId: sleep.screensaverScreenId } : {}),
    },
  };
}

export function toFormState(s: GlobalSettings | undefined): SettingsState {
  if (!s) return FORM_DEFAULTS;
  return {
    display: {
      rotationInterval: s.rotationIntervalMs / 1000,
      displayWidth: s.displayWidth,
      displayHeight: s.displayHeight,
      displayTransform: s.displayTransform ?? FORM_DEFAULTS.display.displayTransform,
      touchMatrix: s.touchMatrix ?? null,
      cursorHideSeconds: s.cursorHideSeconds ?? FORM_DEFAULTS.display.cursorHideSeconds,
      transitionEffect: s.transitionEffect ?? FORM_DEFAULTS.display.transitionEffect,
      transitionDuration: s.transitionDuration ?? FORM_DEFAULTS.display.transitionDuration,
      fullscreenTheme: s.fullscreenTheme ?? FORM_DEFAULTS.display.fullscreenTheme,
      pauseEnabled: s.pauseEnabled ?? FORM_DEFAULTS.display.pauseEnabled,
      pauseTimeoutSeconds: s.pauseTimeoutSeconds ?? FORM_DEFAULTS.display.pauseTimeoutSeconds,
      swipeEnabled: s.swipeEnabled ?? FORM_DEFAULTS.display.swipeEnabled,
      setupHintEnabled: s.setupHintEnabled ?? FORM_DEFAULTS.display.setupHintEnabled,
      showRotationProgress: s.showRotationProgress ?? FORM_DEFAULTS.display.showRotationProgress,
      showPaginationDots: s.showPaginationDots ?? FORM_DEFAULTS.display.showPaginationDots,
      pixelShift: s.pixelShift ?? FORM_DEFAULTS.display.pixelShift,
    },
    location: {
      lat: s.latitude?.toString() ?? '',
      lon: s.longitude?.toString() ?? '',
      locationName: s.locationName ?? null,
      timezone: s.timezone ?? '',
    },
    weather: {
      provider: s.weather.provider,
      units: s.weather.units,
      radarServerUrl: s.weather.radarServerUrl ?? '',
    },
    calendar: {
      selectedCalendarIds: s.calendar.googleCalendarIds ?? [],
      icalSources: s.calendar.icalSources ?? [],
      icloudSources: s.calendar.icloudSources ?? [],
      personSources: s.calendar.personSources ?? {},
      daysAhead: s.calendar.daysAhead ?? FORM_DEFAULTS.calendar.daysAhead,
      holidayCountry: s.calendar.holidayCountry ?? '',
      hideDeclined: s.calendar.hideDeclined ?? false,
      eventEntry: s.calendar.eventEntry ?? null,
      wallEntry: s.calendarWallEntry ?? true,
      calendarOverrides: s.calendar.calendarOverrides,
      calendarOrder: s.calendar.calendarOrder,
      swatches: s.calendar.swatches,
    },
    sleep: sleepConfigToForm(s.sleep, s.screensaver),
    alerts: {
      alertsEnabled: s.alerts?.enabled ?? FORM_DEFAULTS.alerts.alertsEnabled,
      alertsPosition: s.alerts?.position ?? FORM_DEFAULTS.alerts.alertsPosition,
      alertsMaxVisible: s.alerts?.maxVisible ?? FORM_DEFAULTS.alerts.alertsMaxVisible,
      alertsDefaultDuration: (s.alerts?.defaultDuration ?? 0) / 1000,
      alertsScale: s.alerts?.scale ?? FORM_DEFAULTS.alerts.alertsScale,
    },
  };
}

export function toConfigSettings(state: SettingsState): Partial<GlobalSettings> {
  const { display, location, weather, calendar, sleep, alerts } = state;
  const parsedLat = parseFloat(location.lat) || 0;
  const parsedLon = parseFloat(location.lon) || 0;

  return {
    rotationIntervalMs: display.rotationInterval * 1000,
    displayWidth: display.displayWidth,
    displayHeight: display.displayHeight,
    displayTransform: display.displayTransform as 'normal' | '90' | '180' | '270',
    touchMatrix: display.touchMatrix ?? undefined,
    cursorHideSeconds: display.cursorHideSeconds,
    transitionEffect: display.transitionEffect as GlobalSettings['transitionEffect'],
    transitionDuration: display.transitionDuration,
    fullscreenTheme: display.fullscreenTheme,
    pauseEnabled: display.pauseEnabled,
    pauseTimeoutSeconds: display.pauseTimeoutSeconds,
    swipeEnabled: display.swipeEnabled,
    setupHintEnabled: display.setupHintEnabled,
    showRotationProgress: display.showRotationProgress,
    showPaginationDots: display.showPaginationDots,
    pixelShift: display.pixelShift,
    latitude: parsedLat,
    longitude: parsedLon,
    locationName: location.locationName ?? undefined,
    timezone: location.timezone || undefined,
    weather: {
      provider: weather.provider as GlobalSettings['weather']['provider'],
      units: weather.units as 'metric' | 'imperial',
      // Omitted while blank so a household on the public server keeps the
      // exact settings shape it had before the field existed.
      ...(weather.radarServerUrl.trim() ? { radarServerUrl: weather.radarServerUrl.trim() } : {}),
    },
    calendar: {
      googleCalendarIds: calendar.selectedCalendarIds,
      icalSources: calendar.icalSources,
      icloudSources: calendar.icloudSources,
      personSources: calendar.personSources,
      daysAhead: calendar.daysAhead,
      ...(calendar.holidayCountry ? { holidayCountry: calendar.holidayCountry } : {}),
      hideDeclined: calendar.hideDeclined,
      // Left out until adding is first turned on, so a household that never
      // does keeps exactly the settings it had.
      ...(calendar.eventEntry ? { eventEntry: calendar.eventEntry } : {}),
      ...(calendar.calendarOverrides && Object.keys(calendar.calendarOverrides).length
        ? { calendarOverrides: calendar.calendarOverrides }
        : {}),
      ...(calendar.calendarOrder?.length ? { calendarOrder: calendar.calendarOrder } : {}),
      ...(calendar.swatches?.length ? { swatches: calendar.swatches } : {}),
    },
    // On unless turned off, and saved only when off, for the same reason. The
    // key is always here, undefined when on: the save merges these settings
    // over the stored ones, so a key left out would keep a stored `false`.
    calendarWallEntry: calendar.wallEntry ? undefined : false,
    ...sleepFormToConfig(sleep),
    alerts: {
      enabled: alerts.alertsEnabled,
      position: alerts.alertsPosition as 'top' | 'bottom',
      maxVisible: alerts.alertsMaxVisible,
      defaultDuration: alerts.alertsDefaultDuration * 1000,
      scale: alerts.alertsScale,
    },
  };
}
