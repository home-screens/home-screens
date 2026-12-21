import { describe, it, expect } from 'vitest';
import type { GlobalSettings } from '@/types/config';
import {
  FORM_DEFAULTS,
  toConfigSettings,
  toFormState,
  type SettingsState,
} from '@/lib/settings-form';

describe('settings-form transforms', () => {
  it('toFormState returns defaults when settings is undefined', () => {
    expect(toFormState(undefined)).toEqual(FORM_DEFAULTS);
  });

  it('round-trips FORM_DEFAULTS (with empty lat/lon normalized to "0")', () => {
    // FORM_DEFAULTS has lat="" / lon="" to mean "not entered yet". Once the
    // user saves, parseFloat("") || 0 persists those as real 0s, and reading
    // them back projects to "0". So the only lossy transform is the empty ↔
    // "0" fold for lat/lon, which is intentional (the config type can't hold
    // `undefined` here).
    const config = toConfigSettings(FORM_DEFAULTS);
    const back = toFormState(config as GlobalSettings);
    expect(back).toEqual({
      ...FORM_DEFAULTS,
      location: { ...FORM_DEFAULTS.location, lat: '0', lon: '0' },
    });
  });

  it('reads a legacy sleep block without idleDimEnabled as toggle ON', () => {
    // The upgrade path for every install that saved sleep settings before the
    // idle toggle existed: absent must hydrate as true, or the first debounced
    // autosave would persist `false` and silently disable idle dimming for a
    // user who never touched the new control.
    const legacy = toConfigSettings(FORM_DEFAULTS) as GlobalSettings;
    legacy.sleep = { enabled: true, dimAfterMinutes: 15, sleepAfterMinutes: 30, dimBrightness: 40 };

    const form = toFormState(legacy);

    expect(form.sleep.idleDimEnabled).toBe(true);
    // And a save round-trip pins it as explicit true, not false.
    expect((toConfigSettings(form) as GlobalSettings).sleep?.idleDimEnabled).toBe(true);
  });

  it('round-trips a non-default form state', () => {
    const custom: SettingsState = {
      display: {
        rotationInterval: 45,
        displayWidth: 1920,
        displayHeight: 1080,
        displayTransform: 'normal',
        touchMatrix: [-1, 0, 1, 0, 1, 0],
        cursorHideSeconds: 5,
        transitionEffect: 'slide',
        transitionDuration: 1.2,
        fullscreenTheme: 'dark',
        pauseEnabled: false,
        pauseTimeoutSeconds: 600,
        swipeEnabled: false,
        setupHintEnabled: false,
        showRotationProgress: false,
        showPaginationDots: false,
        pixelShift: true,
      },
      location: { lat: '44.7133', lon: '-93.4227', locationName: 'Prior Lake, MN', timezone: 'America/Chicago' },
      weather: { provider: 'openweathermap', units: 'metric', radarServerUrl: 'http://nas.local:8080' },
      calendar: {
        selectedCalendarIds: ['cal-a', 'cal-b'],
        icalSources: [{ id: 'ical-1', type: 'ical', name: 'Holidays', url: 'https://example.com/holidays.ics', color: '#3b82f6', enabled: true }],
        icloudSources: [{ id: 'ic-1', accountId: 'acct-1', kind: 'calendar', url: 'https://caldav.icloud.com/123/calendars/home/', name: 'Home', color: '#ef4444', enabled: true }],
        personSources: { alex: ['cal-a', 'ical-1'] },
        daysAhead: 14,
        holidayCountry: 'US',
        hideDeclined: true,
        eventEntry: { enabled: true, calendarIds: ['cal-a'], defaultCalendarId: 'cal-a', defaultMinutes: 90 },
        wallEntry: false,
        calendarOverrides: { 'cal-a': { name: 'Family', color: '#10b981' }, 'ic-1': { name: 'Our home' } },
      },
      sleep: {
        sleepEnabled: true,
        idleDimEnabled: false,
        dimAfterMinutes: 5,
        sleepAfterMinutes: 30,
        dimBrightness: 40,
        dimScheduleEnabled: true,
        dimStartTime: '22:30',
        dimEndTime: '05:30',
        sleepScheduleEnabled: true,
        sleepStartTime: '23:30',
        sleepEndTime: '06:30',
        wakeHoldMinutes: 15,
        panelPowerOff: true,
        screensaverMode: 'blank',
        screensaverScreenId: '',
      },
      alerts: {
        alertsEnabled: false,
        alertsPosition: 'bottom',
        alertsMaxVisible: 5,
        alertsDefaultDuration: 8,
        alertsScale: 1.25,
      },
    };

    const config = toConfigSettings(custom);
    const back = toFormState(config as GlobalSettings);
    expect(back).toEqual(custom);
  });

  it('leaves calendar names and colours out of the config until there are some', () => {
    expect(toConfigSettings(FORM_DEFAULTS).calendar).not.toHaveProperty('calendarOverrides');
    const emptied = toConfigSettings({ ...FORM_DEFAULTS, calendar: { ...FORM_DEFAULTS.calendar, calendarOverrides: {} } });
    expect(emptied.calendar).not.toHaveProperty('calendarOverrides');
  });

  it('panelPowerOff is absent by default, absent when off, and true when on', () => {
    // Absent means false, and configs that never touched it stay byte-identical.
    const legacy = toConfigSettings(FORM_DEFAULTS) as GlobalSettings;
    legacy.sleep = { enabled: true, dimAfterMinutes: 15, sleepAfterMinutes: 30, dimBrightness: 40 };
    expect(toFormState(legacy).sleep.panelPowerOff).toBe(false);
    const off = toConfigSettings({ ...FORM_DEFAULTS, sleep: { ...FORM_DEFAULTS.sleep, sleepEnabled: true } });
    expect(off.sleep).not.toHaveProperty('panelPowerOff');

    const on = toConfigSettings({ ...FORM_DEFAULTS, sleep: { ...FORM_DEFAULTS.sleep, sleepEnabled: true, panelPowerOff: true } });
    expect(on.sleep?.panelPowerOff).toBe(true);
    expect(toFormState(on as GlobalSettings).sleep.panelPowerOff).toBe(true);
  });

  it('keeps the screensaver screen only while a screen is the screensaver', () => {
    const picked = { ...FORM_DEFAULTS, sleep: { ...FORM_DEFAULTS.sleep, screensaverMode: 'screen', screensaverScreenId: 'art' } };
    expect(toConfigSettings(picked).screensaver).toEqual({ mode: 'screen', screenId: 'art' });
    expect(toFormState(toConfigSettings(picked) as GlobalSettings).sleep).toMatchObject({ screensaverMode: 'screen', screensaverScreenId: 'art' });
    // Back to the clock: the screen is not carried along unread.
    const clock = { ...picked, sleep: { ...picked.sleep, screensaverMode: 'clock' } };
    expect(toConfigSettings(clock).screensaver).toEqual({ mode: 'clock' });
    // "One of your screens" with none picked yet saves the choice alone.
    const none = { ...picked, sleep: { ...picked.sleep, screensaverScreenId: '' } };
    expect(toConfigSettings(none).screensaver).toEqual({ mode: 'screen' });
  });

  it('schedule disabled in form drops the persisted schedule', () => {
    const noSchedule: SettingsState = {
      ...FORM_DEFAULTS,
      sleep: { ...FORM_DEFAULTS.sleep, dimScheduleEnabled: false, sleepScheduleEnabled: false },
    };
    const config = toConfigSettings(noSchedule);
    expect(config.sleep).not.toHaveProperty('dimSchedule');
    expect(config.sleep).not.toHaveProperty('schedule');
  });

  it('"Walls can add events" turns back on after it was turned off', async () => {
    // The save merges the form's settings over the stored ones, so a key the
    // form only leaves out keeps whatever was stored before.
    await import('@/lib/module-registry');
    const { useEditorStore } = await import('@/stores/editor-store');
    const start = toConfigSettings(FORM_DEFAULTS) as GlobalSettings;
    useEditorStore.setState({ config: { version: 1, settings: start, screens: [] } });

    const save = (wallEntry: boolean) => {
      const form = toFormState(useEditorStore.getState().config!.settings);
      useEditorStore.getState().updateSettings(toConfigSettings({ ...form, calendar: { ...form.calendar, wallEntry } }));
      const stored = useEditorStore.getState().config!.settings;
      // What the save sends to the hub, and what the page shows after a reload.
      const sent = JSON.parse(JSON.stringify(stored)) as GlobalSettings;
      return { stored: stored.calendarWallEntry, sent, reloaded: toFormState(sent).calendar.wallEntry };
    };

    const on = save(true);
    expect(on.sent).not.toHaveProperty('calendarWallEntry');
    expect(on.reloaded).toBe(true);

    const off = save(false);
    expect(off.stored).toBe(false);
    expect(off.sent.calendarWallEntry).toBe(false);
    expect(off.reloaded).toBe(false);

    const onAgain = save(true);
    expect(onAgain.stored).toBeUndefined();
    expect(onAgain.sent).not.toHaveProperty('calendarWallEntry');
    expect(onAgain.reloaded).toBe(true);
  });
});
