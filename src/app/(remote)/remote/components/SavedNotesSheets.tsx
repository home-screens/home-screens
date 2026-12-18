'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { formatBytes } from '@/lib/format-bytes';
import { refusalText } from '@/lib/hub-request';
import { NOTE_PAGE_LOOKS } from '@/lib/note-drawing';
import { downloadSavedNotes, loadDownloadEstimate, type SavedDownloadChoice } from '@/lib/saved-notes-client';
import { clearOutChoices, savedYears } from '@/lib/saved-notes-rules';
import { NoteDrawingArt } from '@/components/notes/NoteDrawingArt';
import { DEFAULT_SAVED_NOTE_LOOK, SAVED_NOTE_LOOKS, type SavedNoteLook } from '@/types/saved-notes';
import type { NoteDrawing } from '@/types/notes';
import BottomSheet from './BottomSheet';
import PrimaryButton from './PrimaryButton';
import { monthLabel } from '@/lib/saved-notes-words';
import { DANGER_BUTTON, FIELD_SELECT, GHOST_BUTTON, HELPER_TEXT, REMOTE_ACCENT, REMOTE_ACCENT_INK, SEGMENT_ROW, SHEET_LABEL, segmentStyle } from './remote-styles';

type Months = readonly { month: string; count: number }[];

/**
 * "Clear out older notes": pick a month, see how many notes from before it
 * would go, download them first or delete them. Deleting is the only thing
 * here that cannot be taken back, so its button says how many.
 */
export function SavedNotesClearSheet({ months, onClose, onDownloadFirst, onDelete }: {
  months: Months;
  onClose: () => void;
  onDownloadFirst: (month: string, count: number) => void;
  onDelete: (month: string) => Promise<void>;
}) {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const choices = useMemo(() => clearOutChoices(months), [months]);
  // The oldest stop first: the smallest thing this sheet can delete.
  const [month, setMonth] = useState(() => choices[choices.length - 1]?.month ?? '');
  const [busy, setBusy] = useState(false);
  const choice = choices.find((c) => c.month === month) ?? choices[choices.length - 1];

  return (
    <BottomSheet title={t('savedNotes.clear.title')} onClose={onClose} testId="saved-clear-sheet">
      {!choice ? (
        <p data-testid="saved-clear-nothing" style={{ ...HELPER_TEXT, fontSize: 14 }}>{t('savedNotes.clear.nothingOlder')}</p>
      ) : (
        <>
          <label htmlFor="saved-clear-month" style={{ ...SHEET_LABEL, marginTop: 0 }}>{t('savedNotes.clear.before')}</label>
          <select id="saved-clear-month" data-testid="saved-clear-month" value={choice.month} onChange={(e) => setMonth(e.target.value)} style={FIELD_SELECT}>
            {choices.map((c) => <option key={c.month} value={c.month}>{monthLabel(c.month, locale)}</option>)}
          </select>
          <p data-testid="saved-clear-summary" style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--hs-text-muted)', margin: '12px 0' }}>
            {choice.from === choice.to
              ? t('savedNotes.clear.summaryOne', { count: choice.count, month: monthLabel(choice.from, locale) })
              : t('savedNotes.clear.summary', { count: choice.count, from: monthLabel(choice.from, locale), to: monthLabel(choice.to, locale) })}
          </p>
          <button type="button" className="press-scale" data-testid="saved-clear-download" disabled={busy} onClick={() => onDownloadFirst(choice.month, choice.count)} style={GHOST_BUTTON}>
            {t('savedNotes.clear.downloadFirst')}
          </button>
          <button
            type="button"
            className="press-scale"
            data-testid="saved-clear-delete"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onDelete(choice.month).finally(() => setBusy(false));
            }}
            style={{ ...DANGER_BUTTON, opacity: busy ? 0.6 : 1 }}
          >
            {t('savedNotes.deleteCount', { count: choice.count })}
          </button>
        </>
      )}
    </BottomSheet>
  );
}

/** What the download sheet was opened for. */
export type SavedDownloadScope =
  | { kind: 'all' }
  | { kind: 'picked'; ids: string[] }
  | { kind: 'before'; month: string; count: number };

type Phase = { step: 'choose' } | { step: 'working'; share: number } | { step: 'done'; name: string };

/**
 * The download sheet: what to take (everything or one year, unless it was
 * opened for picked notes or a clear-out), the look the drawings are drawn
 * on, and one line saying what comes out. After a download that came from
 * "Download them first" it offers to delete what was just downloaded.
 */
export function SavedNotesDownloadSheet({ scope, months, sample, onClose, onMakeRoom }: {
  scope: SavedDownloadScope;
  months: Months;
  /** A saved drawing to show each look with. */
  sample?: NoteDrawing;
  onClose: () => void;
  onMakeRoom: (month: string) => Promise<void>;
}) {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const years = useMemo(() => savedYears(months), [months]);
  const [year, setYear] = useState<number | null>(null);
  const [look, setLook] = useState<SavedNoteLook>(DEFAULT_SAVED_NOTE_LOOK);
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [estimate, setEstimate] = useState<{ notes: number; bytes: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const choice = useMemo<SavedDownloadChoice>(() => {
    if (scope.kind === 'picked') return { what: 'ids', ids: scope.ids };
    if (scope.kind === 'before') return { what: 'before', month: scope.month };
    return year === null ? { what: 'all' } : { what: 'year', year };
  }, [scope, year]);

  const fallback = t('savedNotes.download.failed');
  useEffect(() => {
    let live = true;
    setEstimate(null);
    loadDownloadEstimate(choice, fallback).then(
      (answer) => { if (live) setEstimate({ notes: answer.notes, bytes: answer.bytes }); },
      () => { /* the sheet still downloads; it only cannot say how big */ },
    );
    return () => { live = false; };
  }, [choice, fallback]);

  const start = async () => {
    setProblem(null);
    setPhase({ step: 'working', share: 0 });
    abort.current = new AbortController();
    try {
      const name = await downloadSavedNotes(choice, look, fallback, (share) => setPhase({ step: 'working', share }), abort.current.signal);
      // Finished: closing the sheet must not cancel a request that is already whole.
      abort.current = null;
      setPhase({ step: 'done', name });
    } catch (error) {
      if (abort.current?.signal.aborted) return;
      setProblem(refusalText(error, t, 'savedNotes.download.failed', 'savedNotes.download.unreachable'));
      setPhase({ step: 'choose' });
    }
  };

  const title = t('savedNotes.download.title');

  if (phase.step === 'working') {
    return (
      <BottomSheet title={title} onClose={onClose} testId="saved-download-sheet">
        <p data-testid="saved-download-working" style={{ fontSize: 15, fontWeight: 600, color: 'var(--hs-text-primary)', margin: '0 0 12px' }}>
          {estimate ? t('savedNotes.download.working', { count: estimate.notes }) : t('savedNotes.download.workingPlain')}
        </p>
        <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phase.share * 100)} style={{ height: 8, borderRadius: 4, background: 'var(--hs-bg-hover)', overflow: 'hidden' }}>
          <div style={{ height: '100%', width: `${Math.max(4, phase.share * 100)}%`, background: REMOTE_ACCENT, transition: 'width 0.3s' }} />
        </div>
        <p style={{ ...HELPER_TEXT, marginTop: 10 }}>{t('savedNotes.download.keepOpen')}</p>
      </BottomSheet>
    );
  }

  if (phase.step === 'done') {
    return (
      <BottomSheet title={title} onClose={onClose} testId="saved-download-sheet">
        <p data-testid="saved-download-done" style={{ fontSize: 15, fontWeight: 600, color: 'var(--hs-text-primary)', margin: '0 0 6px' }}>{t('savedNotes.download.done')}</p>
        <p style={{ ...HELPER_TEXT, fontSize: 13, overflowWrap: 'anywhere' }}>{t('savedNotes.download.lookFor', { name: phase.name })}</p>
        {scope.kind === 'before' && (
          <button
            type="button"
            className="press-scale"
            data-testid="saved-download-make-room"
            disabled={clearing}
            onClick={() => {
              setClearing(true);
              void onMakeRoom(scope.month).finally(() => setClearing(false));
            }}
            style={{ ...DANGER_BUTTON, opacity: clearing ? 0.6 : 1 }}
          >
            {t('savedNotes.download.makeRoom', { count: scope.count })}
          </button>
        )}
        <button type="button" className="press-scale" data-testid="saved-download-close" onClick={onClose} style={GHOST_BUTTON}>{t('actions.done')}</button>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet title={title} onClose={onClose} testId="saved-download-sheet">
      {scope.kind === 'all' && years.length > 0 && (
        <>
          <span style={{ ...SHEET_LABEL, marginTop: 0 }} id="saved-download-what">{t('savedNotes.download.what')}</span>
          <div style={{ ...SEGMENT_ROW, flexWrap: 'wrap' }} role="group" aria-labelledby="saved-download-what">
            <button type="button" aria-pressed={year === null} data-testid="saved-download-all" onClick={() => setYear(null)} style={{ ...segmentStyle(year === null), flex: 'none', padding: '0 14px' }}>
              {t('savedNotes.download.everything')}
            </button>
            {years.length > 1 && years.map((y) => (
              <button key={y} type="button" aria-pressed={year === y} data-year={y} onClick={() => setYear(y)} style={{ ...segmentStyle(year === y), flex: 'none', padding: '0 14px' }}>
                {y}
              </button>
            ))}
          </div>
        </>
      )}

      <span style={scope.kind === 'all' ? SHEET_LABEL : { ...SHEET_LABEL, marginTop: 0 }} id="saved-download-look">{t('savedNotes.download.look')}</span>
      <div role="group" aria-labelledby="saved-download-look" style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
        {SAVED_NOTE_LOOKS.map((id) => {
          const on = look === id;
          return (
            <button
              key={id}
              type="button"
              aria-pressed={on}
              data-look={id}
              data-testid="saved-download-look"
              onClick={() => setLook(id)}
              style={{ padding: 0, border: 'none', background: 'none', fontFamily: 'inherit', cursor: 'pointer', minHeight: 44, fontSize: 11.5, fontWeight: on ? 700 : 500, color: on ? REMOTE_ACCENT_INK : 'var(--hs-text-muted)' }}
            >
              <span style={{ display: 'block', aspectRatio: '4 / 3', borderRadius: 9, overflow: 'hidden', marginBottom: 4, padding: 4, border: `2px solid ${on ? REMOTE_ACCENT : 'var(--hs-border)'}`, background: NOTE_PAGE_LOOKS[id].background, color: NOTE_PAGE_LOOKS[id].ink }}>
                {sample && <NoteDrawingArt drawing={sample} surface={id} label="" />}
              </span>
              {t(`savedNotes.looks.${id}`)}
            </button>
          );
        })}
      </div>

      <p data-testid="saved-download-summary" style={{ fontSize: 13, lineHeight: 1.45, color: 'var(--hs-text-muted)', margin: '14px 0 0' }}>
        {t('savedNotes.download.explain')}
        {estimate && estimate.notes > 0 && <> {t('savedNotes.download.size', { count: estimate.notes, size: formatBytes(estimate.bytes, locale) })}</>}
      </p>
      {problem && <p role="alert" data-testid="saved-download-problem" style={{ fontSize: 13, color: 'var(--hs-danger)', margin: '10px 0 0' }}>{problem}</p>}
      <PrimaryButton data-testid="saved-download-start" disabled={estimate?.notes === 0} onClick={() => void start()} style={{ marginTop: 16 }}>
        {t('savedNotes.download.action')}
      </PrimaryButton>
    </BottomSheet>
  );
}
