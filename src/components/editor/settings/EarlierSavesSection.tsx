'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { useConfirmStore } from '@/stores/confirm-store';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { editorFetch } from '@/lib/editor-fetch';
import { formatDateInTZ, formatTimeInTZ, isoDateInTZ } from '@/lib/timezone';
import { UNDO_WINDOW_MS } from '@/lib/undo-window';
import {
  EARLIER_SAVES_KEPT, EARLIER_SAVES_STRETCH_GAP_MS, earlierSaveDayGap, type EarlierSave,
} from '@/lib/earlier-saves-list';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import StatusPill from '@/components/ui/StatusPill';
import Toast from '@/components/ui/Toast';
import { SettingsPanel } from '@/components/editor/settings/shared/SettingsPanel';
import { useFormattingLocale, useTranslate } from '@/i18n';

const K = 'settings.dataPage.earlierSaves';
/** Rows shown before "Show more": a week of evenings fits without scrolling. */
const FIRST_ROWS = 5;

interface Listing {
  saves: EarlierSave[];
  current: { at: string | null; screens: number; modules: number };
}

/**
 * Settings > Backups & data > Earlier saves: the screens and settings as they
 * were before each of the last saves, and a way back to any of them. Going
 * back is itself a save, so the list gains how things were and Undo is one
 * more trip through the same door.
 */
export default function EarlierSavesSection() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const timezone = useEditorHouseholdTimezone();
  const timeFormat = useHouseholdTimeFormat(useEditorStore((s) => s.config?.settings?.timeFormat));
  // A save made on this page (the reminder switch) adds a row; read again after each.
  const revision = useEditorStore((s) => s.configRevision);
  const [listing, setListing] = useState<Listing | null>(null);
  const [failed, setFailed] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; undo: { id: string; when: string } | null } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  const read = useCallback(async () => {
    try {
      const res = await editorFetch('/api/config/saves');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = (await res.json()) as Listing;
      setListing(next);
      setFailed(false);
      return next;
    } catch {
      setFailed(true);
      return null;
    }
  }, []);
  useEffect(() => { void read(); }, [read, revision]);

  const words = useMemo(() => {
    const today = isoDateInTZ(new Date(), timezone);
    const partsOf = (iso: string) => {
      const at = new Date(iso);
      return {
        time: formatTimeInTZ(at, { timezone, locale, hour12: timeFormat === '12h' }),
        gap: earlierSaveDayGap(isoDateInTZ(at, timezone), today),
        date: () => formatDateInTZ(at, timezone, { weekday: 'short', month: 'short', day: 'numeric' }, locale),
      };
    };
    return {
      /** A row's label: "Today, 4:12 PM", "Yesterday, 8:41 PM", "Tue, Dec 8, 7:15 PM". */
      when(iso: string): string {
        const { time, gap, date } = partsOf(iso);
        if (gap === 0) return t(`${K}.when.today`, { time });
        if (gap === 1) return t(`${K}.when.yesterday`, { time });
        return `${date()}, ${time}`;
      },
      /** The same time inside a sentence: "from today at 4:12 PM", "from Tue, Dec 8 at 7:15 PM". */
      from(iso: string): string {
        const { time, gap, date } = partsOf(iso);
        if (gap === 0) return t(`${K}.from.today`, { time });
        if (gap === 1) return t(`${K}.from.yesterday`, { time });
        return t(`${K}.from.day`, { date: date(), time });
      },
      contents(of: { screens: number; modules: number }): string {
        return `${t(`${K}.screens`, { count: of.screens })}, ${t(`${K}.modules`, { count: of.modules })}`;
      },
    };
  }, [t, locale, timezone, timeFormat]);

  const goBackTo = useCallback(async (id: string, when: string): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      // Work not saved yet becomes a save first, so it is in the list too.
      const editor = useEditorStore.getState();
      if (editor.isDirty) await editor.saveConfig();
      const res = await editorFetch('/api/config/saves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) {
        setProblem(t(res.status === 404 ? `${K}.gone` : `${K}.failed`));
        await read();
        return;
      }
      const { undoId } = (await res.json()) as { undoId?: string };
      // The editor's own copy is now the old one; take the hub's.
      await useEditorStore.getState().loadConfig();
      const next = await read();
      // Undo goes back to what was just replaced, now the list's newest row.
      const replaced = next?.saves.find((s) => s.id === undoId);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      setToast({ message: t(`${K}.done`, { when }), undo: replaced ? { id: replaced.id, when: words.from(replaced.at) } : null });
      toastTimer.current = setTimeout(() => setToast(null), UNDO_WINDOW_MS);
    } catch {
      setProblem(t(`${K}.failed`));
    } finally {
      setBusy(false);
    }
  }, [t, read, words]);

  const ask = useCallback(async (save: EarlierSave) => {
    const when = words.from(save.at);
    const ok = await useConfirmStore.getState().confirm({
      title: t(`${K}.dialog.title`, { when }),
      message: t(`${K}.dialog.message`, { contents: words.contents(save) }),
      confirmLabel: t(`${K}.dialog.confirm`),
      variant: 'primary',
    });
    if (ok) await goBackTo(save.id, when);
  }, [t, words, goBackTo]);

  const saves = listing?.saves ?? [];
  const shown = showAll ? saves : saves.slice(0, FIRST_ROWS);
  const current = listing?.current;

  return (
    <SettingsPanel
      title={t(`${K}.title`)}
      description={t(`${K}.description`, { count: EARLIER_SAVES_KEPT, minutes: EARLIER_SAVES_STRETCH_GAP_MS / 60_000 })}
      data-field-id="data.earlierSaves"
    >
      <div>
        {failed && <FieldHint>{t(`${K}.loadFailed`)}</FieldHint>}
        {listing && saves.length === 0 && <FieldHint>{t(`${K}.empty`)}</FieldHint>}
        {listing && saves.length > 0 && (
          <>
            <ul className="divide-y divide-hs-border border-y border-hs-border" data-testid="earlier-saves">
              {current?.at && (
                <li className="flex items-center gap-3 py-2.5">
                  <span className="w-44 shrink-0 text-sm font-medium text-hs-text-primary">{words.when(current.at)}</span>
                  <span className="min-w-0 flex-1 text-xs text-hs-text-muted">{words.contents(current)}</span>
                  <StatusPill tone="success">{t(`${K}.now`)}</StatusPill>
                </li>
              )}
              {shown.map((save) => (
                <li key={save.id} className="flex items-center gap-3 py-2" data-testid="earlier-save-row">
                  <span className="w-44 shrink-0 text-sm font-medium text-hs-text-primary">{words.when(save.at)}</span>
                  <span className="min-w-0 flex-1 text-xs text-hs-text-muted">{words.contents(save)}</span>
                  <Button variant="secondary" size="sm" disabled={busy} onClick={() => void ask(save)}>
                    {t(`${K}.goBack`)}
                  </Button>
                </li>
              ))}
            </ul>
            {!showAll && saves.length > FIRST_ROWS && (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="mt-2.5 text-xs text-hs-accent-hover hover:underline"
              >
                {t(`${K}.showMore`, { count: saves.length - FIRST_ROWS })}
              </button>
            )}
            <FieldHint className="mt-2.5">{t(`${K}.scope`)}</FieldHint>
          </>
        )}
        {problem && <p role="alert" className="mt-2 text-xs text-hs-danger">{problem}</p>}
      </div>
      {toast && (
        <Toast
          message={toast.message}
          testId="earlier-save-toast"
          action={toast.undo ? {
            label: tCore('lists.undo'),
            disabled: busy,
            onClick: () => {
              const { undo } = toast;
              setToast(null);
              if (undo) void goBackTo(undo.id, undo.when);
            },
          } : undefined}
          onDismiss={() => setToast(null)}
          dismissLabel={tCore('actions.close')}
        />
      )}
    </SettingsPanel>
  );
}
