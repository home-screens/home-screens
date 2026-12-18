'use client';

import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { editorFetch } from '@/lib/editor-fetch';
import { displayCommandRequest } from '@/lib/display-dispatch';
import { CALENDAR_COMMAND_MODULE, type LookAheadCommandAction } from '@/lib/look-ahead';
import { useDisplayTarget } from '../display-target';
import PrimaryButton from './PrimaryButton';
import { CONTROL_ROUND_BUTTON } from './SlideshowControls';

/**
 * Earlier, Today and later for the calendar on the wall right now, shown
 * only while the screen on show has one that moves: the phone turns the
 * wall's calendar to another week or month while the family plans, on a wall
 * nobody can touch too. The wall says which week it is showing and goes back
 * to today by itself a minute after the last press, so this card keeps no
 * place of its own.
 */
export default function CalendarControls({ disabled }: { disabled: boolean }) {
  const t = useTranslate('remote');
  const { target } = useDisplayTarget();

  const send = (action: LookAheadCommandAction) => {
    const { url, init } = displayCommandRequest('module-command', target, { module: CALENDAR_COMMAND_MODULE, action });
    editorFetch(url, init).catch(() => {});
  };

  return (
    <div className={`mx-5 mt-4 p-4 bg-hs-card border border-hs-border rounded-[14px] ${disabled ? 'opacity-40' : ''}`} data-testid="calendar-controls">
      <div className="flex items-center gap-2 text-sm font-semibold text-hs-text-primary mb-3">
        <CalendarDays className="w-[18px] h-[18px] text-hs-success" aria-hidden="true" />
        {t('calendarControls.title')}
      </div>
      <div className="flex items-center justify-center gap-6">
        <button
          type="button"
          onClick={() => send('prev')}
          disabled={disabled}
          className={CONTROL_ROUND_BUTTON}
          aria-label={t('calendarControls.earlier')}
          data-testid="calendar-earlier"
        >
          <ChevronLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <PrimaryButton compact onClick={() => send('today')} disabled={disabled} data-testid="calendar-today">
          {t('calendarControls.today')}
        </PrimaryButton>
        <button
          type="button"
          onClick={() => send('next')}
          disabled={disabled}
          className={CONTROL_ROUND_BUTTON}
          aria-label={t('calendarControls.later')}
          data-testid="calendar-later"
        >
          <ChevronRight className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
