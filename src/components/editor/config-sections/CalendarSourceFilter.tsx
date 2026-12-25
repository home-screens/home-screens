'use client';

import { useFamilyData } from '@/hooks/useFamilyData';
import { anyFamilyBirthday, FAMILY_BIRTHDAYS_COLOR, FAMILY_BIRTHDAYS_SOURCE_ID } from '@/lib/family-birthdays';
import Link from 'next/link';
import { useState, useEffect } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { editorFetch } from '@/lib/editor-fetch';
import { useTranslate } from '@/i18n';
import type { ICalSource, ICloudSource } from '@/types/config';
import type { GoogleCalendar } from '@/hooks/useGoogleCalendars';
import { calendarLook } from '@/lib/calendar-overrides';
import { googleAccountName } from '@/lib/calendar-sources';
import { settingsPath } from '@/lib/settings-route';
import { CHECKBOX_CLASS } from '@/components/ui/input-classes';

// Stable fallbacks for the store selectors below. A literal `?? []` inside a
// zustand selector mints a new array per snapshot when the key is absent,
// which useSyncExternalStore reads as endless store changes (React #185,
// infinite re-render, tab crash). Same convention as EMPTY_DISPLAYS in
// DisplayControlConfigSection.
const EMPTY_IDS: string[] = [];
const EMPTY_ICAL: ICalSource[] = [];
const EMPTY_ICLOUD: ICloudSource[] = [];

export interface CalendarSource {
  id: string;
  name: string;
  color: string;
}

/**
 * Builds the unified calendar source list (Google + enabled iCal + enabled iCloud + holidays) from
 * global settings and the Google Calendar API. `googleAuthError` is set on a 403 so
 * callers that have a re-auth banner can surface it; callers without one ignore it.
 * `keyPrefix` is the `editor` namespace path to the caller's translations (e.g.
 * `configSections.calendar`) so the two calendar modules keep their own i18n keys.
 */
export function useCalendarSources(
  keyPrefix: string,
  /**
   * Google's calendar list when the caller already has it (Settings >
   * Calendar reads it once for the whole page), so it is not asked for again.
   */
  knownGoogleCalendars?: GoogleCalendar[],
): {
  availableSources: CalendarSource[];
  googleAuthError: boolean;
} {
  const t = useTranslate('editor');
  const googleCalendarIds = useEditorStore((s) => s.config?.settings?.calendar?.googleCalendarIds ?? EMPTY_IDS);
  const icalSources = useEditorStore((s) => s.config?.settings?.calendar?.icalSources ?? EMPTY_ICAL);
  const icloudSources = useEditorStore((s) => s.config?.settings?.calendar?.icloudSources ?? EMPTY_ICLOUD);
  const holidayCountry = useEditorStore((s) => s.config?.settings?.calendar?.holidayCountry);
  const calendarOverrides = useEditorStore((s) => s.config?.settings?.calendar?.calendarOverrides);
  // The family's birthdays are a calendar the hub makes by itself, once anybody has one.
  const hasBirthdays = anyFamilyBirthday(useFamilyData().members);
  const [fetchedGoogleCalendars, setGoogleCalendars] = useState<GoogleCalendar[]>([]);
  const [googleAuthError, setGoogleAuthError] = useState(false);
  const fetchesItsOwn = knownGoogleCalendars === undefined;

  useEffect(() => {
    if (!fetchesItsOwn) return;
    async function fetchGoogleCals() {
      try {
        const res = await editorFetch('/api/calendars');
        if (res.ok) {
          setGoogleCalendars(await res.json());
          setGoogleAuthError(false);
        } else if (res.status === 403) {
          setGoogleAuthError(true);
        }
      } catch { /* ignore */ }
    }
    if (googleCalendarIds.length > 0) fetchGoogleCals();
  }, [googleCalendarIds.length, fetchesItsOwn]);
  const googleCalendars = knownGoogleCalendars ?? fetchedGoogleCalendars;

  const availableSources: CalendarSource[] = [];
  let unnamedCount = 0;
  for (const gid of googleCalendarIds) {
    const cal = googleCalendars.find((c) => c.id === gid);
    // The household's own name and colour where it gave one, so a picker
    // names a calendar the way the wall does. It is saved with the settings,
    // so it holds while Google is signed out; Google's own name does not.
    const look = calendarLook(gid, { name: cal?.summary || googleAccountName(gid) || '', color: cal?.backgroundColor ?? '#3b82f6' }, calendarOverrides);
    // No name anywhere: a plain "Google Calendar", numbered, never the calendar's id.
    const name = look.name || (++unnamedCount > 1
      ? t(`${keyPrefix}.googleCalendarNumbered`, { n: unnamedCount })
      : t(`${keyPrefix}.googleCalendar`));
    availableSources.push({ id: gid, name, color: look.color });
  }
  for (const src of icalSources) {
    if (src.enabled) availableSources.push({ id: src.id, name: src.name, color: src.color });
  }
  for (const src of icloudSources) {
    if (src.enabled) availableSources.push({ id: src.id, ...calendarLook(src.id, { name: src.name, color: src.color }, calendarOverrides) });
  }
  if (holidayCountry) {
    availableSources.push({ id: 'holidays', name: t(`${keyPrefix}.publicHolidays`), color: '#10b981' });
  }
  if (hasBirthdays) {
    availableSources.push({ id: FAMILY_BIRTHDAYS_SOURCE_ID, name: t(`${keyPrefix}.familyBirthdays`), color: FAMILY_BIRTHDAYS_COLOR });
  }

  return { availableSources, googleAuthError };
}

/**
 * The "All sources" + per-source checkbox list. An empty `sourceFilter` means "all";
 * `onChange` receives `undefined` to revert to "all" or the explicit list otherwise.
 * Renders nothing when there are fewer than two sources to choose between.
 */
export function CalendarSourceFilter({
  keyPrefix,
  availableSources,
  sourceFilter,
  onChange,
}: {
  keyPrefix: string;
  availableSources: CalendarSource[];
  sourceFilter: string[];
  onChange: (next: string[] | undefined) => void;
}) {
  const t = useTranslate('editor');
  const allSelected = sourceFilter.length === 0;

  function toggleSource(id: string) {
    if (allSelected) {
      // Switching from "all" to individual: select all except this one
      onChange(availableSources.filter((s) => s.id !== id).map((s) => s.id));
    } else if (sourceFilter.includes(id)) {
      const next = sourceFilter.filter((s) => s !== id);
      // If removing the last one, revert to "all"
      onChange(next.length === 0 ? undefined : next);
    } else {
      const next = [...sourceFilter, id];
      // If all are now selected, revert to "all"
      onChange(next.length >= availableSources.length ? undefined : next);
    }
  }

  if (availableSources.length <= 1) return null;

  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs text-hs-text-muted">{t(`${keyPrefix}.sources`)}</span>
      <div className="rounded-md bg-hs-card border border-hs-border-strong divide-y divide-hs-border-strong max-h-40 overflow-y-auto">
        <label className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-hs-hover">
          <input
            type="radio"
            checked={allSelected}
            onChange={() => onChange(undefined)}
            className={CHECKBOX_CLASS}
          />
          <span className="text-sm text-hs-text-body">{t(`${keyPrefix}.allSources`)}</span>
        </label>
        {availableSources.map((src) => (
          <label key={src.id} className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-hs-hover">
            <input
              type="checkbox"
              checked={allSelected || sourceFilter.includes(src.id)}
              onChange={() => toggleSource(src.id)}
              className={CHECKBOX_CLASS}
            />
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: src.color }} />
            <span className="text-sm text-hs-text-body truncate">{src.name}</span>
          </label>
        ))}
      </div>
      {/* The names and colours above are set once for every card, in Settings. */}
      <Link
        href={settingsPath({ kind: 'defaults', page: 'calendar' })}
        data-testid="calendar-sources-settings-link"
        className="mt-1 self-start text-[11px] text-hs-accent hover:text-hs-accent-hover underline"
      >
        {t('settings.calendarPage.appearance.changeInSettings')}
      </Link>
    </div>
  );
}
