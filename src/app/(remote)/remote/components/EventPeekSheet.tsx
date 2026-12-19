'use client';

import type { ReactNode } from 'react';
import { CalendarDays, Clock, EyeOff, MapPin, Repeat } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { daySheetHeading } from '@/lib/calendar-day-sheet';
import { formatTimeOfDay } from '@/lib/timezone';
import { parseEventWallTime } from '@/lib/calendar-utils';
import type { CalendarEvent } from '@/types/config';
import { useHouseholdClockFormat, useHouseholdTimezone } from '../household-clock';
import BottomSheet from './BottomSheet';
import { dateOfIso } from './DayNoteSheet';
import { GHOST_BUTTON } from './remote-styles';

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, fontSize: 15, color: 'var(--hs-text-body)', lineHeight: 1.35 }}>
      <span aria-hidden="true" style={{ flex: 'none', width: 20, marginTop: 1, color: 'var(--hs-text-faint)', display: 'flex', justifyContent: 'center' }}>{icon}</span>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{children}</span>
    </div>
  );
}

const SMALL = { display: 'block', fontSize: 12.5, color: 'var(--hs-text-faint)', marginTop: 1 } as const;

/**
 * An event the phone cannot change (a school link, a calendar that only
 * reads), opened from its day: when, where and which calendar, and the one
 * thing a family can do about it, which is to stop showing it. `day` is the
 * day it was opened from, since a long event sits on several.
 */
export default function EventPeekSheet({ event, day, busy, onHide, onClose }: {
  event: CalendarEvent;
  day: string;
  busy: boolean;
  onHide: () => void;
  onClose: () => void;
}) {
  const t = useTranslate('remote');
  const locale = useFormattingLocale();
  const zone = useHouseholdTimezone();
  const timeFormat = useHouseholdClockFormat();
  const time = (iso: string) => formatTimeOfDay(parseEventWallTime(iso, zone), { timeFormat, locale });
  return (
    <BottomSheet title={event.title} onClose={() => { if (!busy) onClose(); }} testId="event-peek">
      <div style={{ display: 'grid', gap: 10, margin: '2px 0 16px' }}>
        <Fact icon={<Clock size={17} />}>
          {daySheetHeading(dateOfIso(day), locale).full}
          <span style={SMALL}>{event.allDay ? t('calendarTab.allDay') : `${time(event.start)} – ${time(event.end)}`}</span>
        </Fact>
        {event.location && <Fact icon={<MapPin size={17} />}>{event.location}</Fact>}
        <Fact icon={<CalendarDays size={17} />}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
            <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: event.calendarColor, flex: 'none' }} />
            {event.sourceName}
          </span>
          {event.repeats && <span style={{ ...SMALL, display: 'flex', alignItems: 'center', gap: 5 }}><Repeat size={12} aria-hidden="true" />{t('calendarTab.repeats')}</span>}
        </Fact>
      </div>
      <button
        type="button"
        className="press-scale"
        data-testid="event-peek-hide"
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={onHide}
        style={{ ...GHOST_BUTTON, marginTop: 0, gap: 8, color: 'var(--hs-text-primary)', ...(busy ? { opacity: 0.6 } : {}) }}
      >
        <EyeOff size={17} aria-hidden="true" />
        {t('calendarTab.hide.button')}
      </button>
      <p style={{ fontSize: 12.5, color: 'var(--hs-text-faint)', lineHeight: 1.45, margin: '10px 2px 0' }}>
        {event.sourceName ? t('calendarTab.hide.explain', { calendar: event.sourceName }) : t('calendarTab.hide.explainPlain')}
      </p>
    </BottomSheet>
  );
}
