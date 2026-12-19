'use client';

import { Repeat } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { daySheetHeading } from '@/lib/calendar-day-sheet';
import { DEFAULT_EVENT_COLOR } from '@/lib/calendar-color';
import { hiddenEventsList } from '@/lib/hidden-events';
import { formatTimeOfDay } from '@/lib/timezone';
import { parseEventWallTime } from '@/lib/calendar-utils';
import type { HiddenEvent } from '@/types/hidden-events';
import { useHouseholdClockFormat, useHouseholdTimezone } from '../household-clock';
import { dateOfIso } from './DayNoteSheet';
import { GROUP_HEADING } from './remote-styles';
import TallSheet from './TallSheet';

/**
 * The events the family chose not to show, with the way back. "Every time"
 * first, since those stay for good; a hidden day leaves by itself once it
 * is over.
 */
export default function HiddenEventsSheet({ hidden, busyId, onShowAgain, onClose }: {
  hidden: readonly HiddenEvent[];
  /** The one on its way back; nothing else can be pressed until it has answered. */
  busyId: string | null;
  onShowAgain: (entry: HiddenEvent) => void;
  onClose: () => void;
}) {
  const t = useTranslate('remote');
  const locale = useFormattingLocale();
  const zone = useHouseholdTimezone();
  const timeFormat = useHouseholdClockFormat();
  const { everyTime, oneDay } = hiddenEventsList(hidden);

  const when = (entry: HiddenEvent) => {
    const heading = daySheetHeading(dateOfIso(entry.lastDay), locale);
    const day = `${heading.weekday}, ${heading.date}`;
    return entry.allDay ? day : `${day}, ${formatTimeOfDay(parseEventWallTime(entry.start, zone), { timeFormat, locale })}`;
  };

  const row = (entry: HiddenEvent) => {
    const color = entry.color ?? DEFAULT_EVENT_COLOR;
    return (
      <div
        key={entry.id}
        data-testid="hidden-event"
        style={{
          position: 'relative', overflow: 'hidden', display: 'flex', alignItems: 'center', gap: 10, minHeight: 60, padding: '8px 8px 8px 15px',
          marginBottom: 6, borderRadius: 10, border: '1px solid var(--hs-border)', background: 'var(--hs-bg-body)',
        }}
      >
        <span aria-hidden="true" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 3, background: color }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <b style={{ display: 'block', fontSize: 15, fontWeight: 600, lineHeight: 1.25, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>{entry.title}</b>
          <span style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '2px 6px', fontSize: 12, color: 'var(--hs-text-faint)', marginTop: 2 }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: color, flex: 'none' }} />
            {entry.sourceName}
            {entry.scope === 'series'
              ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Repeat size={12} aria-hidden="true" />{t('calendarTab.repeats')}</span>
              : <span>{when(entry)}</span>}
          </span>
        </span>
        <button
          type="button"
          className="press-scale"
          data-testid="hidden-event-show"
          aria-label={t('calendarTab.hidden.showAgainAria', { title: entry.title })}
          disabled={busyId !== null}
          aria-busy={busyId === entry.id || undefined}
          onClick={() => onShowAgain(entry)}
          style={{
            flex: 'none', minHeight: 44, padding: '0 12px', borderRadius: 10, border: 'none', background: 'var(--hs-bg-hover)',
            color: 'var(--hs-text-primary)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
            ...(busyId !== null ? { opacity: 0.6 } : {}),
          }}
        >
          {t('calendarTab.hidden.showAgain')}
        </button>
      </div>
    );
  };

  return (
    <TallSheet label={t('calendarTab.hidden.title')} title={t('calendarTab.hidden.title')} onClose={onClose} testId="hidden-events-sheet">
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 16px calc(20px + env(safe-area-inset-bottom, 0px))' }}>
      <p style={{ fontSize: 14, color: 'var(--hs-text-faint)', lineHeight: 1.5, margin: '0 2px 6px' }}>{t('calendarTab.hidden.intro')}</p>
      {everyTime.length > 0 && <>
        <div style={{ ...GROUP_HEADING, margin: '14px 2px 8px' }}>{t('calendarTab.everyTime')}</div>
        {everyTime.map(row)}
      </>}
      {oneDay.length > 0 && <>
        <div style={{ ...GROUP_HEADING, margin: '14px 2px 8px' }}>{t('calendarTab.hidden.oneDay')}</div>
        {oneDay.map(row)}
        <p style={{ fontSize: 12.5, color: 'var(--hs-text-faint)', lineHeight: 1.45, margin: '10px 2px 0' }}>{t('calendarTab.hidden.passes')}</p>
      </>}
      </div>
    </TallSheet>
  );
}
