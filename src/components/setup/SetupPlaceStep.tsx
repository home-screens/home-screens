'use client';

import { useState } from 'react';
import { LocateFixed, MapPin, Search } from 'lucide-react';
import { useLocale, useTranslate } from '@/i18n';
import { editorFetch } from '@/lib/editor-fetch';
import TimezoneSelect from '@/components/editor/TimezoneSelect';
import { FOCUS_RING_CLASS } from '@/components/ui/input-classes';
import { localeTimeFormat } from '@/lib/clock-time';
import { isKnownTimezone, timezoneLabel } from '@/lib/timezone';
import { suggestHouseholdZone } from '@/lib/zone-suggestion';
import { unitsForCountry, withPlace } from '@/lib/setup-wizard';
import type { TimeFormat } from '@/types/config';
import { SETUP_INPUT_CLASS, SegmentedChoice, SetupButton, StepFrame } from './SetupParts';
import { patchConfig } from './setup-save';
import type { SetupStepProps } from './setup-context';

interface Town {
  name: string | null;
  latitude: number;
  longitude: number;
}

type Lookup = 'idle' | 'looking' | 'notFound' | 'failed';

function browserZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * Where the household lives. A town is enough: its time zone, °F or °C and
 * the clock are filled in from it, and each can be changed in place.
 */
export default function SetupPlaceStep({ view, questions, busy, error, run, goNext, goBack, skipAll }: SetupStepProps) {
  const t = useTranslate('core');
  const locale = useLocale();
  const saved = view.place;
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<Lookup>('idle');
  const [town, setTown] = useState<Town | null>(saved.found ? { name: saved.name, latitude: saved.latitude, longitude: saved.longitude } : null);
  const [zone, setZone] = useState<string>(saved.timezone ?? '');
  const [pickingZone, setPickingZone] = useState(false);
  const [units, setUnits] = useState(saved.units);
  // The clock follows the language until the family picks one themselves.
  const [clock, setClock] = useState<TimeFormat | null>(saved.timeFormat);
  const shownClock = clock ?? localeTimeFormat(locale);

  const take = (data: { latitude?: unknown; longitude?: unknown; displayName?: unknown; timezone?: unknown; countryCode?: unknown }) => {
    const latitude = Number(data.latitude);
    const longitude = Number(data.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) throw new Error('No place in the answer');
    setTown({ name: typeof data.displayName === 'string' ? data.displayName : null, latitude, longitude });
    const found = suggestHouseholdZone(typeof data.timezone === 'string' ? data.timezone : null, browserZone());
    setZone(found?.timezone ?? '');
    setPickingZone(false);
    if (typeof data.countryCode === 'string') setUnits(unitsForCountry(data.countryCode));
    setLookup('idle');
  };

  const ask = async (url: string) => {
    setLookup('looking');
    try {
      const res = await editorFetch(url);
      if (res.status === 404) return setLookup('notFound');
      if (!res.ok) return setLookup('failed');
      take(await res.json());
    } catch {
      setLookup('failed');
    }
  };

  const lookUp = () => {
    const q = query.trim();
    if (q) void ask(`/api/geocode?q=${encodeURIComponent(q)}`);
  };

  const useMine = () => {
    // A browser gives its place only to a page served over https; at home the hub is plain http, so it asks by the internet address instead.
    if (!navigator.geolocation || window.location.protocol === 'http:') return void ask('/api/geocode?detect=ip');
    setLookup('looking');
    navigator.geolocation.getCurrentPosition(
      (pos) => void ask(`/api/geocode?q=${pos.coords.latitude.toFixed(4)},${pos.coords.longitude.toFixed(4)}`),
      () => void ask('/api/geocode?detect=ip'),
      { timeout: 10_000 },
    );
  };

  const save = () => {
    if (!town) return;
    void run(async () => {
      await patchConfig((config) => withPlace(config, {
        latitude: town.latitude,
        longitude: town.longitude,
        locationName: town.name ?? undefined,
        timezone: zone && isKnownTimezone(zone) ? zone : undefined,
        units,
        timeFormat: clock ?? undefined,
      }));
    }, goNext);
  };

  const looking = lookup === 'looking';
  return (
    <StepFrame
      question="place"
      questions={questions}
      title={t('setup.place.title')}
      lede={t('setup.place.lede')}
      onSkipAll={skipAll}
      error={error}
      footer={{ onBack: goBack, onSkip: goNext, onNext: save, nextDisabled: !town || looking, busy }}
    >
      <form
        className="text-left"
        onSubmit={(e) => { e.preventDefault(); lookUp(); }}
      >
        <label htmlFor="setup-town" className="mb-[7px] block text-[13.5px] font-medium text-hs-text-secondary">{t('setup.place.label')}</label>
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <input
            id="setup-town"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('setup.place.placeholder')}
            autoComplete="postal-code"
            enterKeyHint="search"
            className={SETUP_INPUT_CLASS}
          />
          <div className="flex gap-2.5">
            <SetupButton type="submit" disabled={!query.trim() || looking} className="flex-1 sm:flex-none">
              <Search className="h-4 w-4" aria-hidden /> {t('setup.place.lookUp')}
            </SetupButton>
            <SetupButton onClick={useMine} disabled={looking} className="flex-1 sm:hidden">
              <LocateFixed className="h-4 w-4" aria-hidden /> {t('setup.place.useMineShort')}
            </SetupButton>
          </div>
        </div>
        <button type="button" onClick={useMine} disabled={looking} className={`mt-2.5 hidden items-center gap-[7px] rounded text-[13.5px] text-hs-accent-hover hover:underline disabled:opacity-50 sm:inline-flex ${FOCUS_RING_CLASS}`}>
          <LocateFixed className="h-4 w-4" aria-hidden /> {t('setup.place.useMine')}
        </button>
      </form>

      <p role="status" className="mt-2 min-h-[1.25rem] text-left text-[12.5px] text-hs-text-faint">
        {looking && t('setup.place.looking')}
        {lookup === 'notFound' && <span className="text-hs-danger">{t('setup.place.notFound')}</span>}
        {lookup === 'failed' && <span className="text-hs-danger">{t('setup.place.lookupFailed')}</span>}
        {lookup === 'idle' && !town && t('setup.place.beforeHint')}
      </p>

      {town && (
        <>
          <div data-testid="setup-place-found" className="mb-[22px] mt-1.5 flex items-start gap-3 rounded-xl border border-hs-success/30 bg-hs-success/5 px-3.5 py-[13px] text-left">
            <MapPin className="mt-px h-[19px] w-[19px] flex-none text-hs-success" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold text-hs-text-primary">
                {town.name ?? t('setup.place.coords', { lat: town.latitude.toFixed(2), lon: town.longitude.toFixed(2) })}
              </div>
              <div className="mt-[3px] text-[13px] text-hs-text-muted">
                {zone ? t('setup.place.zone', { zone: timezoneLabel(zone, locale) }) : t('setup.place.zoneUnknown')}
                {!pickingZone && (
                  <button type="button" onClick={() => setPickingZone(true)} className={`ml-1.5 rounded text-hs-accent-hover hover:underline ${FOCUS_RING_CLASS}`}>
                    {zone ? t('setup.place.change') : t('setup.place.pickZone')}
                  </button>
                )}
              </div>
              {pickingZone && (
                <div className="mt-2.5">
                  <TimezoneSelect
                    value={zone}
                    onChange={(next) => { setZone(next); if (next) setPickingZone(false); }}
                    defaultOptionLabel={t('setup.place.zoneDefault')}
                    ariaLabel={t('setup.place.pickZone')}
                    inputClassName={SETUP_INPUT_CLASS}
                  />
                </div>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 text-left sm:grid-cols-2">
            <SegmentedChoice
              label={t('setup.place.temperature')}
              value={units}
              onChange={setUnits}
              options={[
                { value: 'imperial', label: '°F', hint: t('setup.place.fahrenheit') },
                { value: 'metric', label: '°C', hint: t('setup.place.celsius') },
              ]}
            />
            <SegmentedChoice
              label={t('setup.place.clock')}
              value={shownClock}
              onChange={(next) => setClock(next)}
              options={[
                { value: '12h', label: t('setup.place.clock12'), hint: '8:00 PM' },
                { value: '24h', label: t('setup.place.clock24'), hint: '20:00' },
              ]}
            />
          </div>
          <p className="mt-3 text-left text-[12.5px] text-hs-text-faint">{t('setup.place.filledHint')}</p>
        </>
      )}
    </StepFrame>
  );
}
