'use client';

import Link from 'next/link';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import { editorFetch } from '@/lib/editor-fetch';
import type { CalendarEventEntry, CalendarOverride, ICalSource, ICloudSource } from '@/types/config';
import Slider from '@/components/ui/Slider';
import Toggle from '@/components/ui/Toggle';
import Button from '@/components/ui/Button';
import StatusPill from '@/components/ui/StatusPill';
import { useGoogleDeviceFlow } from '@/hooks/useGoogleDeviceFlow';
import { useGoogleCalendars } from '@/hooks/useGoogleCalendars';
import HostedCalendarSignIn from './HostedCalendarSignIn';
import { DeviceCodeButton, DeviceCodeLink } from '../DeviceCodeParts';
import ICalFeedManager from './ICalFeedManager';
import ICloudCalendarManager from './ICloudCalendarManager';
import CalendarAddingArea from './CalendarAddingArea';
import CalendarPeopleManager from './CalendarPeopleManager';
import { useCalendarSources } from '@/components/editor/config-sections/CalendarSourceFilter';
import { CalendarLookButton, CalendarLookStrip } from './CalendarLookEditor';
import CalendarSwatchesManager from './CalendarSwatchesManager';
import CalendarOrderManager from './CalendarOrderManager';
import HiddenEventsManager from './HiddenEventsManager';
import { SettingsArea, SourceBlock, SourceHealthBadge, SourceHealthError, useCalendarSourceHealth } from './calendar-settings-bits';
import { useLocale, useTranslate } from '@/i18n';
import { localizedHolidayCountries, type HolidayCountry } from '@/lib/holiday-countries';
import { settingsPath, settingsPlaceText } from '@/lib/settings-route';
import { ownersAfterEdit } from '@/lib/calendar-source-refs';
import { calendarLook, storedOverride, withCalendarOverride } from '@/lib/calendar-overrides';
import { CHECKBOX_CLASS, SETTINGS_INPUT_SM_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import { LoadingLine } from '@/components/ui/Spinner';
import StatusDot from '@/components/ui/StatusDot';


interface CalendarSettings {
  selectedCalendarIds: string[];
  icalSources: ICalSource[];
  icloudSources: ICloudSource[];
  personSources: Record<string, string[]>;
  daysAhead: number;
  holidayCountry?: string;
  hideDeclined: boolean;
  eventEntry: CalendarEventEntry | null;
  wallEntry: boolean;
  calendarOverrides?: Record<string, CalendarOverride>;
  calendarOrder?: string[];
  swatches?: string[];
}

interface Props {
  values: CalendarSettings;
  onChange: (updates: Partial<CalendarSettings>) => void;
}

export default function CalendarSection({ values, onChange: stageChange }: Props) {
  const { selectedCalendarIds, icalSources, icloudSources, personSources, daysAhead, holidayCountry, hideDeclined, calendarOverrides, calendarOrder, swatches } = values;

  const t = useTranslate('editor');
  const tCore = useTranslate('core');

  // Every way a calendar leaves the list arrives here: a feed removed, a
  // Google calendar unpicked or signed out, an iCloud calendar unticked or
  // its account removed, the holidays turned off. One that can be ticked
  // again keeps whoever owned it (`ownersAfterEdit`), so ticking it again
  // does not quietly take it off "Whose calendar?"; everything that reads the
  // owners (`livePersonSources`) leaves out calendars not ticked, so People
  // shows no tick it has no box for.
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const onChange = useCallback((updates: Partial<CalendarSettings>) => {
    const next = { ...valuesRef.current, ...updates };
    const owners = ownersAfterEdit(next.personSources, valuesRef.current.icalSources, next.icalSources);
    stageChange(owners === next.personSources ? updates : { ...updates, personSources: owners });
  }, [stageChange]);

  // One calendar's name and colour open at a time, Google's and iCloud's
  // together: two strips in a scrolling list is more noise than help.
  const [editingLookId, setEditingLookId] = useState<string | null>(null);
  const setLook = useCallback((id: string, patch: CalendarOverride) => {
    onChange({ calendarOverrides: withCalendarOverride(valuesRef.current.calendarOverrides, id, patch) });
  }, [onChange]);

  const [availableCountries, setAvailableCountries] = useState<HolidayCountry[]>([]);
  const locale = useLocale();
  const countryOptions = useMemo(() => localizedHolidayCountries(availableCountries, locale), [availableCountries, locale]);
  const { health, recordSourceHealth, recheckSourceHealth } = useCalendarSourceHealth();

  // Track auth errors from useGoogleCalendars separately so they show in the right place
  const [authError, setAuthError] = useState<string | null>(null);

  const onAuthError = useCallback((message: string) => {
    setAuthError(message);
  }, []);

  const {
    credentialsConfigured,
    mode: googleMode,
    googleConnected,
    googleCalendars,
    googleLoading,
    calendarsUnreadable,
    setGoogleConnected,
    fetchCalendars,
    toggleCalendar,
    disconnectGoogle: disconnectGoogleCalendars,
    stillUsedBy,
  } = useGoogleCalendars({
    values,
    onChange,
    onAuthError,
    onSignedInElsewhere: () => {
      setAuthError(null);
      // The badges still show the status from before the sign-in.
      recheckSourceHealth();
    },
  });

  const deviceFlow = useGoogleDeviceFlow({
    onSuccess: async () => {
      setAuthError(null);
      setGoogleConnected(true);
      await fetchCalendars(true);
      // The badges still show the status from before the sign-in.
      recheckSourceHealth();
    },
  });

  const disconnectGoogle = useCallback(async () => {
    // A refusal is already on screen through `onAuthError`; it must stay there.
    if (!(await disconnectGoogleCalendars())) return;
    deviceFlow.clearError();
    setAuthError(null);
  }, [disconnectGoogleCalendars, deviceFlow]);

  // Combine device flow errors from both sources
  const combinedError = deviceFlow.deviceFlowError || authError;

  // Calendars still in config but absent from the live listing (unshared,
  // revoked, or Google unreachable) would otherwise have no row at all; the
  // cached status is the only health signal the user gets for them.
  // A list Google could not give says nothing about which calendars are gone.
  const missingGoogleIds = googleLoading || calendarsUnreadable ? [] : selectedCalendarIds.filter((id) => !googleCalendars.some((c) => c.id === id));
  // The names the pickers and People use, so a calendar is called the same
  // thing here as there ("Google Calendar 2" is the same one in both).
  const { availableSources } = useCalendarSources('configSections.fullscreen-calendar', googleCalendars);
  const sourceNames = new Map(availableSources.map((source) => [source.id, source.name]));

  // Fetch available countries for holiday picker
  useEffect(() => {
    async function fetchCountries() {
      try {
        const res = await editorFetch('/api/holidays?countries');
        if (res.ok) setAvailableCountries(await res.json());
      } catch { /* ignore */ }
    }
    fetchCountries();
  }, []);

  const googleBlock = googleLoading ? (
    <FieldHint>{t('settings.calendarPage.google.checkingConnection')}</FieldHint>
  ) : googleConnected ? (
    <>
      {googleCalendars.length > 0 ? (
        <div
          className="max-h-48 overflow-y-auto rounded-md bg-hs-card border border-hs-border-strong divide-y divide-hs-border-strong"
          // Settings search lands here for "names and colours" while no strip
          // is open; an open strip carries the anchor itself.
          data-field-id={editingLookId === null ? 'calendar.calendarOverrides' : undefined}
        >
          {googleCalendars.map((cal) => {
            const shown = selectedCalendarIds.includes(cal.id);
            const own = { name: cal.summary, color: cal.backgroundColor ?? '#3b82f6' };
            const look = calendarLook(cal.id, own, calendarOverrides);
            const editing = shown && editingLookId === cal.id;
            return (
              <div key={cal.id} data-testid="google-calendar-row">
                <div className="flex items-center gap-3 px-3 py-2 hover:bg-hs-hover">
                  {/* The pencil sits outside the label, so a click on it opens
                      the strip instead of unticking the calendar. */}
                  <label className="flex flex-1 min-w-0 items-center gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shown}
                      onChange={() => {
                        // Unticked with its strip open: it closes, rather than opening again (and taking the typing) when ticked again.
                        if (editingLookId === cal.id) setEditingLookId(null);
                        toggleCalendar(cal.id);
                      }}
                      className={CHECKBOX_CLASS}
                    />
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: look.color }}
                    />
                    <span className="text-sm text-hs-text-body flex-1 min-w-0">
                      <span className="block truncate">
                        {look.name}
                        {cal.primary && (
                          <span className="text-hs-text-faint ml-1 text-xs">{t('settings.calendarPage.google.primaryBadge')}</span>
                        )}
                      </span>
                      {shown && <SourceHealthError status={health.get(cal.id)} />}
                    </span>
                  </label>
                  {shown && <SourceHealthBadge status={health.get(cal.id)} />}
                  {/* Only on calendars that are on the wall: a name for one
                      that is not shown has nowhere to appear. */}
                  {shown && (
                    <CalendarLookButton
                      name={look.name}
                      open={editing}
                      onToggle={() => setEditingLookId(editing ? null : cal.id)}
                    />
                  )}
                </div>
                {editing && (
                  <CalendarLookStrip
                    own={own}
                    override={storedOverride(calendarOverrides, cal.id)}
                    onChange={(patch) => setLook(cal.id, patch)}
                    onDone={() => setEditingLookId(null)}
                  />
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <FieldHint>{t(calendarsUnreadable ? 'settings.calendarPage.google.notAnswering' : 'settings.calendarPage.google.noCalendars')}</FieldHint>
      )}
      {combinedError && (
        <p className="text-xs text-hs-warning-ink">{combinedError}</p>
      )}
    </>
  ) : googleMode === 'hosted' ? (
    // Home Screens' own Google app: nothing to set up, so Google's button
    // and the short code. A household's own app keeps the view below.
    <HostedCalendarSignIn
      userCode={deviceFlow.userCode}
      verificationUrl={deviceFlow.verificationUrl}
      polling={deviceFlow.deviceFlowPolling}
      onStart={deviceFlow.startDeviceFlow}
      onCancel={deviceFlow.cancel}
      error={combinedError}
    />
  ) : !credentialsConfigured ? (
    <div className="space-y-2">
      <FieldHint>
        {t('settings.calendarPage.google.credentialsRequired')}
      </FieldHint>
      {/* The destination has one name now, the one the sidebar uses. This
          used to read "Settings → Integrations" while the sidebar said "API
          keys" and the page's own H1 said "Integrations". */}
      <FieldHint>
        {t('settings.calendarPage.google.credentialsSetupPrefix')}
        <Link
          href={settingsPath({ kind: 'defaults', page: 'integrations' })}
          className="text-hs-accent hover:text-hs-accent-hover underline"
        >
          {tCore('settingsPages.integrations')}
        </Link>
        {t('settings.calendarPage.google.credentialsSetupSuffix')}
      </FieldHint>
    </div>
  ) : (
    <div className="space-y-3">
      {deviceFlow.userCode && deviceFlow.verificationUrl ? (
        <div className="space-y-3">
          <FieldHint>
            {t('settings.calendarPage.google.deviceCodeIntro')}
          </FieldHint>
          <div className="flex items-center gap-3">
            <DeviceCodeLink
              url={deviceFlow.verificationUrl}
              className="text-sm text-hs-accent hover:text-hs-accent-hover underline"
            />
          </div>
          <div className="flex items-center gap-3">
            <DeviceCodeButton
              code={deviceFlow.userCode}
              className="group flex items-center gap-3 text-2xl font-bold tracking-widest text-hs-text-primary bg-hs-card border border-hs-border-strong rounded-lg px-4 py-2 hover:border-hs-accent transition-colors cursor-pointer"
              labelClassName="text-xs font-normal tracking-normal text-hs-text-faint group-hover:text-hs-accent"
            />
            {deviceFlow.deviceFlowPolling && (
              <LoadingLine label={t('settings.calendarPage.google.waitingForAuthorization')} />
            )}
            {/* The other three sign-ins could always be backed out of; this
                one left the code up until it ran out. */}
            <button
              type="button"
              onClick={deviceFlow.cancel}
              data-testid="google-calendar-own-cancel"
              className="text-xs text-hs-text-faint underline hover:text-hs-text-muted"
            >
              {t('settings.calendarPage.google.hosted.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <Button
          variant="secondary"
          size="sm"
          onClick={deviceFlow.startDeviceFlow}
          disabled={deviceFlow.deviceFlowPolling}
        >
          {t('common.signInWithGoogle')}
        </Button>
      )}
      {deviceFlow.deviceFlowError && (
        <div className="space-y-1.5">
          <p className="text-xs text-hs-danger">{deviceFlow.deviceFlowError}</p>
          {deviceFlow.clientIdHint && (
            <FieldHint>
              {t('settings.calendarPage.google.usingClientIdLabel')}{' '}
              <code className="text-hs-text-muted">{deviceFlow.clientIdHint}</code>
            </FieldHint>
          )}
          <FieldHint>
            {t('settings.calendarPage.google.verifyCredentialsPart1')}
            <Link
              href={settingsPath({ kind: 'defaults', page: 'integrations' })}
              className="text-hs-accent hover:text-hs-accent-hover underline"
            >
              {settingsPlaceText(tCore, 'integrations')}
            </Link>
            {t('settings.calendarPage.google.verifyCredentialsPart2')}
            <a
              href="https://console.cloud.google.com/apis/credentials"
              target="_blank"
              rel="noopener noreferrer"
              className="text-hs-accent hover:text-hs-accent-hover underline"
            >
              {t('settings.calendarPage.google.googleCloudConsoleLink')}
            </a>
            {t('settings.calendarPage.google.verifyCredentialsPart3')}
          </FieldHint>
        </div>
      )}
      <FieldHint>
        {t('settings.calendarPage.google.signInHelp')}
      </FieldHint>
    </div>
  );

  return (
    <div className="space-y-6">

      {/* 1. What to show: the window every calendar module starts from. First
          on purpose: a single slider that decides how far every list looks
          ahead should never sit below the long list of sources. */}
      <SettingsArea
        title={t('settings.calendarPage.areas.show')}
        description={t('settings.calendarPage.areas.showDescription')}
        testId="calendar-area-show"
      >
        <div data-field-id="calendar.daysAhead">
          <Slider
            label={t('settings.calendarPage.shared.daysAheadLabel')}
            value={daysAhead}
            min={1}
            max={90}
            onChange={(v) => onChange({ daysAhead: v })}
          />
        </div>
        <div className="mt-3 pt-3 border-t border-hs-border-strong" data-field-id="calendar.hideDeclined">
          <Toggle
            label={t('settings.calendarPage.google.hideDeclinedLabel')}
            checked={hideDeclined}
            onChange={(v) => onChange({ hideDeclined: v })}
            description={t('settings.calendarPage.shared.hideDeclinedHint')}
          />
        </div>
      </SettingsArea>

      {/* 2. Where events come from: every source type, each row with its health */}
      <SettingsArea
        title={t('settings.calendarPage.areas.sources')}
        description={t('settings.calendarPage.areas.sourcesDescription')}
        testId="calendar-area-sources"
      >
        <SourceBlock
          first
          fieldId="calendar.googleCalendar"
          title={t('settings.calendarPage.google.heading')}
          right={googleConnected && !googleLoading ? (
            <>
              <span className="text-xs text-hs-success flex items-center gap-1.5">
                <StatusDot tone="success" size="sm" />
                {t('settings.calendarPage.google.connected')}
              </span>
              <button
                onClick={disconnectGoogle}
                className="text-xs text-hs-text-faint hover:text-hs-danger transition-colors"
              >
                {t('settings.calendarPage.google.disconnect')}
              </button>
            </>
          ) : undefined}
        >
          {googleBlock}
          {stillUsedBy === 'photos' && (
            <p className="mt-2 text-[11px] leading-relaxed text-hs-text-faint" data-testid="google-still-used">
              {t('settings.calendarPage.google.stillUsedByPhotos')}
            </p>
          )}
          {missingGoogleIds.length > 0 && (
            <>
              {/* One explanation above the group, rather than the same three
                  failure sentences stacked inside every row. Rows carry the
                  last name we saw, the id underneath, and a way to remove
                  them, which iCal feeds have always had and these did not. */}
              <FieldHint className="mb-2">
                {/* Signed in, Google simply no longer lists them: deleted, or no longer shared. */}
                {t(googleConnected ? 'settings.calendarPage.google.goneExplanation' : 'settings.calendarPage.google.pausedExplanation')}
              </FieldHint>
              <div className="rounded-md bg-hs-card border border-hs-border-strong divide-y divide-hs-border-strong">
                {missingGoogleIds.map((id) => {
                  // The household's own name, then the last one Google gave,
                  // then the name every picker falls back to. Never the id:
                  // that sits underneath, for telling two calendars apart.
                  const name = storedOverride(calendarOverrides, id)?.name?.trim() || health.get(id)?.name || sourceNames.get(id) || '';
                  return (
                    <div key={id} className="flex items-center gap-3 px-3 py-2" data-testid="calendar-missing-google-row">
                      <span className="text-sm text-hs-text-body flex-1 min-w-0">
                        <span className="block truncate">{name}</span>
                        <code className="mt-0.5 block truncate font-mono text-[10px] text-hs-text-faint">
                          {id}
                        </code>
                      </span>
                      <StatusPill tone="warning">
                        {t(googleConnected ? 'settings.calendarPage.google.goneBadge' : 'settings.calendarPage.google.pausedBadge')}
                      </StatusPill>
                      <button
                        type="button"
                        onClick={() => toggleCalendar(id)}
                        title={t('settings.calendarPage.google.removeTitle', { name })}
                        aria-label={t('settings.calendarPage.google.removeTitle', { name })}
                        className="shrink-0 text-hs-text-faint transition-colors hover:text-hs-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </SourceBlock>

        <ICloudCalendarManager
          icloudSources={icloudSources}
          onChange={onChange}
          health={health}
          calendarOverrides={calendarOverrides}
          // Without Google's list, iCloud's carries the search anchor.
          searchAnchor={!(googleConnected && !googleLoading && googleCalendars.length > 0)}
          editingLookId={editingLookId}
          onEditLook={setEditingLookId}
          onLookChange={setLook}
        />

        <ICalFeedManager icalSources={icalSources} onChange={onChange} health={health} onSourceChecked={recordSourceHealth} />

        <SourceBlock title={t('settings.calendarPage.holidays.heading')} right={holidayCountry ? <SourceHealthBadge status={health.get('holidays')} /> : undefined}>
          <div className="space-y-2" data-field-id="calendar.holidayCountry">
            <select
              value={holidayCountry ?? ''}
              onChange={(e) => onChange({ holidayCountry: e.target.value || undefined })}
              className={`w-full ${SETTINGS_INPUT_SM_CLASS}`}
            >
              <option value="">{t('settings.calendarPage.holidays.none')}</option>
              {countryOptions.map((c) => (
                <option key={c.countryCode} value={c.countryCode}>
                  {c.name}
                </option>
              ))}
            </select>
            <FieldHint>
              {t('settings.calendarPage.holidays.help')}
            </FieldHint>
            {holidayCountry && <SourceHealthError status={health.get('holidays')} />}
          </div>
        </SourceBlock>
      </SettingsArea>

      {/* 3. Adding events from the phone and the wall */}
      <CalendarAddingArea
        eventEntry={values.eventEntry}
        wallEntry={values.wallEntry}
        googleCalendars={googleCalendars}
        googleUnreadable={googleConnected && calendarsUnreadable}
        googleSignedOut={!googleLoading && !googleConnected}
        shownGoogleIds={selectedCalendarIds}
        icloudSources={icloudSources}
        calendarOverrides={calendarOverrides}
        onChange={onChange}
      />

      {/* 4. The order a day draws its calendars in, across every source:
             a day mixes them, so one flat list is the only place that can
             say which calendar outranks which. */}
      <SettingsArea
        title={t('settings.calendarPage.ordering.heading')}
        description={t('settings.calendarPage.ordering.description')}
        testId="calendar-area-ordering"
      >
        <div data-field-id="calendar.calendarOrder">
          <CalendarOrderManager
            googleCalendars={googleCalendars}
            selectedIds={selectedCalendarIds}
            icalSources={icalSources}
            icloudSources={icloudSources}
            overrides={calendarOverrides}
            order={calendarOrder}
            onChange={(next) => onChange({ calendarOrder: next })}
          />
        </div>
      </SettingsArea>

      {/* The events the family hid from the wall or the phone, and the way
             back. Family data in its own store, so it is not part of Save. */}
      <SettingsArea
        title={t('settings.calendarPage.hidden.heading')}
        description={t('settings.calendarPage.hidden.description')}
        testId="calendar-area-hidden"
      >
        <div data-field-id="calendar.hiddenEvents">
          <HiddenEventsManager />
        </div>
      </SettingsArea>

      {/* 5. The colours the wall's own picker can reach. Beside the names and
             colours it feeds, not in a display section: it is about calendars,
             and it is the only way to change what that sheet offers. */}
      <SettingsArea
        title={t('settings.calendarPage.swatches.heading')}
        description={t('settings.calendarPage.swatches.help')}
        testId="calendar-area-swatches"
      >
        <CalendarSwatchesManager
          swatches={swatches}
          onChange={(next) => onChange({ swatches: next })}
        />
      </SettingsArea>

      {/* 6. People: who the calendars belong to */}
      <SettingsArea
        title={t('settings.calendarPage.people.heading')}
        description={t('settings.calendarPage.people.help')}
        testId="calendar-area-people"
      >
        <div data-field-id="calendar.personSources">
          {/* Named from the page's own reading of Google's list, which a sign-in or sign-out updates. */}
          <CalendarPeopleManager
            personSources={personSources}
            onChange={(next) => onChange({ personSources: next })}
            googleCalendars={googleCalendars}
          />
        </div>
      </SettingsArea>

    </div>
  );
}
