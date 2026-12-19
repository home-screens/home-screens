'use client';

import { useCallback, useEffect, useState } from 'react';
import { Repeat } from 'lucide-react';
import { fullDateHeading, useFormattingLocale, useTranslate } from '@/i18n';
import Button from '@/components/ui/Button';
import { LoadingLine } from '@/components/ui/Spinner';
import { DEFAULT_EVENT_COLOR } from '@/lib/calendar-color';
import { editorFetch } from '@/lib/editor-fetch';
import { hiddenEventsList } from '@/lib/hidden-events';
import { localDateFromIso } from '@/lib/iso-date';
import type { HiddenEvent } from '@/types/hidden-events';

/**
 * The events the family chose not to show, with the way back. They are
 * hidden from an event's own sheet on the wall or the phone; here is where a
 * grown-up at the computer sees what is hidden and shows one again. Not part
 * of the page's Save: showing one again happens at once, like on the phone.
 */
export default function HiddenEventsManager() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const [hidden, setHidden] = useState<HiddenEvent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await editorFetch('/api/calendar/hidden');
      if (!res.ok) throw new Error(String(res.status));
      const json = await res.json() as { hidden?: HiddenEvent[] };
      setHidden(Array.isArray(json.hidden) ? json.hidden : []);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const showAgain = async (entry: HiddenEvent) => {
    setBusyId(entry.id);
    try {
      const res = await editorFetch(`/api/calendar/hidden/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(String(res.status));
      setHidden((list) => list?.filter((h) => h.id !== entry.id) ?? list);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusyId(null);
    }
  };

  if (hidden === null) {
    return failed
      ? <p className="text-[13px] text-hs-danger" role="alert">{t('settings.calendarPage.hidden.loadFailed')}</p>
      : <LoadingLine />;
  }
  const { everyTime, oneDay } = hiddenEventsList(hidden);
  const rows = [...everyTime, ...oneDay];
  return (
    <div data-testid="hidden-events-manager">
      {failed && <p className="mb-2 text-[13px] text-hs-danger" role="alert">{tCore('refusals.failed')}</p>}
      {rows.length === 0 && <p className="text-[13px] text-hs-text-muted">{t('settings.calendarPage.hidden.empty')}</p>}
      <ul className="space-y-1.5">
        {rows.map((entry) => (
          <li key={entry.id} data-testid="hidden-event-row" className="flex items-center gap-3 rounded-md border border-hs-border px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium text-hs-text-primary">{entry.title}</div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-hs-text-faint">
                <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full" style={{ background: entry.color ?? DEFAULT_EVENT_COLOR }} />
                {entry.sourceName && <span>{entry.sourceName}</span>}
                <span aria-hidden="true">·</span>
                {entry.scope === 'series'
                  ? <span className="inline-flex items-center gap-1"><Repeat size={11} aria-hidden="true" />{t('settings.calendarPage.hidden.everyTime')}</span>
                  : <span>{fullDateHeading(localDateFromIso(entry.lastDay), locale)}</span>}
              </div>
            </div>
            <Button
              size="sm"
              disabled={busyId !== null}
              aria-label={t('settings.calendarPage.hidden.showAgainAria', { title: entry.title })}
              onClick={() => void showAgain(entry)}
            >
              {t('settings.calendarPage.hidden.showAgain')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
