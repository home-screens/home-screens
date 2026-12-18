'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { useFamilyData } from '@/hooks/useFamilyData';
import { useSavedNotes } from '@/hooks/useSavedNotes';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { NoteDrawingArt } from '@/components/notes/NoteDrawingArt';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import IconButton from '@/components/ui/IconButton';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';
import SegmentedControl from '@/components/ui/SegmentedControl';
import { LoadingLine } from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Toggle';
import { SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import { buildDeleteConfirm } from '@/lib/delete-confirmations';
import { memberInitials, memberInk } from '@/lib/family-avatar';
import { formatBytes } from '@/lib/format-bytes';
import { refusalText } from '@/lib/hub-request';
import { NOTE_PAGE_LOOKS } from '@/lib/note-drawing';
import { downloadSavedNotes, loadDownloadEstimate, savedPictureUrl, type SavedDownloadChoice } from '@/lib/saved-notes-client';
import { clearOutChoices, groupByMonth, savedYears } from '@/lib/saved-notes-rules';
import { NOTE_PAPER_INK, monthLabel, notePaperColor, savedAuthor } from '@/lib/saved-notes-words';
import { useConfirmStore } from '@/stores/confirm-store';
import type { FamilyMember } from '@/types/family';
import type { NoteDrawing } from '@/types/notes';
import { DEFAULT_SAVED_NOTE_LOOK, SAVED_NOTE_LOOKS, type SavedNoteLook, type SavedNoteWithDrawing } from '@/types/saved-notes';


type Months = readonly { month: string; count: number }[];
type DownloadScope = { kind: 'all' } | { kind: 'picked'; ids: string[] } | { kind: 'before'; month: string; count: number };

function AuthorDot({ member, size }: { member: FamilyMember; size: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex flex-none items-center justify-center rounded-full font-extrabold"
      style={{ width: size, height: size, fontSize: size / 2, background: member.color, color: memberInk(member.color) }}
    >
      {memberInitials(member.name)}
    </span>
  );
}

/**
 * Settings > Saved notes: the same keepsakes the phone's Saved page shows,
 * at desktop size. The switch, how full Saved is, the notes by month, and
 * Select, Clear out older notes and Download. A click opens a note; while
 * selecting, a click picks one and a shift-click picks the run up to it.
 * The rules and requests are the phone's (`useSavedNotes`,
 * `saved-notes-client.ts`); only the markup is this page's own.
 */
export default function SavedNotesPage() {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const timezone = useEditorHouseholdTimezone();
  const { members } = useFamilyData();
  const membersById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const confirm = useConfirmStore((s) => s.confirm);
  const [message, setMessage] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
  const api = useSavedNotes({
    timezone,
    fallback: t('refusals.saveFailed'),
    onError: (error) => setMessage({ tone: 'danger', text: refusalText(error, t, 'refusals.saveFailed', 'refusals.hubUnreachable') }),
  });
  const { summary, notes } = api;
  const keepId = useId();

  const [viewing, setViewing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const lastPicked = useRef<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [download, setDownload] = useState<DownloadScope | null>(null);

  const groups = useMemo(() => groupByMonth(notes, timezone), [notes, timezone]);
  const sample = useMemo(() => notes.find((n) => n.drawing)?.drawing, [notes]);
  const monthCounts = useMemo(() => new Map(summary?.months.map((m) => [m.month, m.count]) ?? []), [summary]);
  const dayFormat = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', timeZone: timezone });
    } catch {
      return new Intl.DateTimeFormat('en-US', { weekday: 'short', day: 'numeric' });
    }
  }, [locale, timezone]);

  const sentinel = useRef<HTMLDivElement>(null);
  const loadMore = api.loadMore;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !api.hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) void loadMore(); }, { rootMargin: '400px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [api.hasMore, loadMore, notes.length]);

  const stopPicking = () => { setPicking(false); setPicked(new Set()); lastPicked.current = null; };

  const pick = (id: string, run: boolean) => {
    // Read now: the updater below runs later, after `lastPicked` has moved on to this click.
    const from = run && lastPicked.current ? notes.findIndex((n) => n.id === lastPicked.current) : -1;
    const to = notes.findIndex((n) => n.id === id);
    setPicked((current) => {
      const next = new Set(current);
      if (from >= 0 && to >= 0) {
        for (let i = Math.min(from, to); i <= Math.max(from, to); i++) next.add(notes[i].id);
      } else if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    lastPicked.current = id;
  };

  const deleteNotes = async (ids: string[]) => {
    const question = buildDeleteConfirm({
      verb: 'delete',
      question: t('savedNotes.deleteConfirm.question', { count: ids.length }),
      consequence: t('savedNotes.deleteConfirm.consequence', { count: ids.length }),
    }, t);
    if (!(await confirm(question))) return;
    setViewing(null);
    const removed = await api.remove({ ids });
    if (removed !== null) {
      setMessage({ tone: 'success', text: t('savedNotes.deleted', { count: removed }) });
      stopPicking();
    }
  };

  const clearBefore = async (month: string) => {
    const removed = await api.remove({ before: month });
    if (removed !== null) setMessage({ tone: 'success', text: t('savedNotes.deleted', { count: removed }) });
    return removed !== null;
  };

  if (!api.loaded && api.loadError) {
    return (
      <Notice tone="danger" role="alert" action={<Button size="sm" onClick={() => void api.retry()}>{t('routeError.retry')}</Button>}>
        {t('savedNotes.loadError')}
      </Notice>
    );
  }
  if (!api.loaded || !summary) return <LoadingLine />;

  const share = Math.min(1, summary.usedBytes / summary.maxBytes);
  const viewIndex = viewing ? notes.findIndex((n) => n.id === viewing) : -1;
  const pickedIds = [...picked];

  return (
    <div data-testid="saved-notes-settings">
      <div className="flex items-start gap-4 border-b border-hs-border pb-4" data-field-id="savedNotes.keepDrawings">
        <div className="min-w-0 flex-1">
          <label htmlFor={keepId} className="block text-sm font-medium text-hs-text-primary">{t('savedNotes.keep.label')}</label>
          <FieldHint id={`${keepId}-hint`}>{t('savedNotes.keep.note')}</FieldHint>
        </div>
        <Switch id={keepId} describedBy={`${keepId}-hint`} checked={summary.keepDrawings} onChange={(on) => void api.setKeepDrawings(on)} testId="saved-keep-drawings" />
      </div>

      {message && (
        <Notice tone={message.tone} role={message.tone === 'danger' ? 'alert' : 'status'} className="mt-4" testId="saved-message">
          {message.text}
        </Notice>
      )}
      {summary.fullness !== 'ok' && (
        <Notice
          tone={summary.fullness === 'full' ? 'danger' : 'warning'}
          role="status"
          className="mt-4"
          testId="saved-fullness"
          action={<Button size="sm" variant={summary.fullness === 'full' ? 'secondary' : 'warning'} onClick={() => setClearing(true)}>{t('savedNotes.clear.title')}</Button>}
        >
          {t(summary.fullness === 'full' ? 'savedNotes.full' : 'savedNotes.nearlyFull')}
        </Notice>
      )}

      <div className="my-4 flex items-center gap-3">
        <div className="h-2 w-24 shrink-0 overflow-hidden rounded bg-hs-card" aria-hidden>
          <div className={`h-full rounded ${share > 0.8 ? 'bg-hs-warning' : 'bg-hs-accent'}`} style={{ width: `${Math.max(share * 100, summary.usedBytes ? 1.5 : 0)}%` }} />
        </div>
        <span className="flex-1 text-xs text-hs-text-muted" data-testid="saved-count">
          {picking
            ? t('savedNotes.picked', { count: picked.size })
            : <>{t('savedNotes.count', { count: summary.count })} · {t('savedNotes.used', { used: formatBytes(summary.usedBytes, locale), max: formatBytes(summary.maxBytes, locale) })}</>}
        </span>
        {picking ? (
          <>
            <Button disabled={picked.size === 0} onClick={() => setDownload({ kind: 'picked', ids: pickedIds })} data-testid="saved-download-picked">{t('savedNotes.downloadCount', { count: picked.size })}</Button>
            <Button variant="danger" disabled={picked.size === 0} onClick={() => void deleteNotes(pickedIds)} data-testid="saved-delete-picked">{t('savedNotes.deleteCount', { count: picked.size })}</Button>
            <Button variant="ghost" onClick={stopPicking} data-testid="saved-select-done">{t('actions.done')}</Button>
          </>
        ) : (
          <>
            <Button disabled={summary.count === 0} onClick={() => setPicking(true)} data-testid="saved-select">{t('savedNotes.select')}</Button>
            <Button disabled={summary.count === 0} onClick={() => setClearing(true)} data-field-id="savedNotes.clear" data-testid="saved-clear">{t('savedNotes.clear.titleMore')}</Button>
            <Button variant="primary" disabled={summary.count === 0} onClick={() => setDownload({ kind: 'all' })} data-field-id="savedNotes.download" data-testid="saved-download">{t('savedNotes.download.actionMore')}</Button>
          </>
        )}
      </div>
      {picking && <FieldHint className="-mt-2 mb-3">{t('savedNotes.selectHint')}</FieldHint>}

      {summary.count === 0 ? (
        <div className="rounded-lg border border-dashed border-hs-border-strong px-6 py-10 text-center" data-testid="saved-empty">
          <div className="text-sm font-medium text-hs-text-primary">{t('savedNotes.empty.title')}</div>
          <p className="mt-1 text-xs text-hs-text-muted">{t('savedNotes.empty.body')}</p>
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.month} data-testid="saved-month" data-month={group.month} className="mb-5">
            <h3 className="mb-2 flex text-xs font-semibold uppercase tracking-wider text-hs-text-faint">
              <span>{monthLabel(group.month, locale)}</span>
              <span className="ml-auto font-medium tracking-normal">{monthCounts.get(group.month) ?? group.notes.length}</span>
            </h3>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
              {group.notes.map((note) => {
                const { name, member } = savedAuthor(note, membersById, t('savedNotes.someone'));
                const on = picked.has(note.id);
                const day = dayFormat.format(new Date(Date.parse(note.postedAt) || 0));
                return (
                  <button
                    key={note.id}
                    type="button"
                    data-testid="saved-note"
                    data-note-id={note.id}
                    data-kind={note.kind}
                    aria-pressed={picking ? on : undefined}
                    aria-label={`${name}, ${day}`}
                    onClick={(e) => (picking ? pick(note.id, e.shiftKey) : setViewing(note.id))}
                    className="relative block min-w-0 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hs-accent"
                  >
                    <span
                      className={`block aspect-[4/3] overflow-hidden rounded-lg border border-hs-border ${on ? 'outline-3 -outline-offset-1 outline-hs-accent' : ''}`}
                      style={note.kind === 'drawing'
                        ? { background: NOTE_PAGE_LOOKS.paper.background, color: NOTE_PAGE_LOOKS.paper.ink }
                        : { background: notePaperColor(member), color: NOTE_PAPER_INK, padding: picking ? '34px 10px 8px' : '8px 10px', fontSize: 12.5, lineHeight: 1.3 }}
                    >
                      {note.kind === 'drawing'
                        ? note.drawing && <NoteDrawingArt drawing={note.drawing} surface="paper" label={t('savedNotes.drawing')} />
                        : <span className="line-clamp-4 break-words">{note.text}</span>}
                    </span>
                    {picking && (
                      <span aria-hidden className={`absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-full border-2 ${on ? 'border-hs-accent bg-hs-accent text-white' : 'border-white bg-black/35'}`}>
                        {on && <Check size={12} strokeWidth={3} />}
                      </span>
                    )}
                    <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-hs-text-muted">
                      {member && <AuthorDot member={member} size={18} />}
                      <b className="min-w-0 truncate font-semibold text-hs-text-body">{name}</b>
                      <span className="ml-auto flex-none text-hs-text-faint">{day}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}
      <div ref={sentinel} />
      {api.loadingMore && <LoadingLine />}

      {viewIndex >= 0 && (
        <NoteWindow
          note={notes[viewIndex]}
          position={t('savedNotes.viewer.position', { index: viewIndex + 1, count: summary.count })}
          members={membersById}
          timezone={timezone}
          onStep={(delta) => {
            const to = notes[viewIndex + delta];
            if (to) setViewing(to.id);
            if (viewIndex + delta >= notes.length - 3) void api.loadMore();
          }}
          canStep={{ back: viewIndex > 0, on: viewIndex < notes.length - 1 }}
          onDelete={() => void deleteNotes([notes[viewIndex].id])}
          onClose={() => setViewing(null)}
        />
      )}
      {clearing && (
        <ClearWindow
          months={summary.months}
          onClose={() => setClearing(false)}
          onDownloadFirst={(month, count) => { setClearing(false); setDownload({ kind: 'before', month, count }); }}
          onDelete={async (month) => { if (await clearBefore(month)) setClearing(false); }}
        />
      )}
      {download && (
        <DownloadWindow
          scope={download}
          months={summary.months}
          sample={sample}
          onClose={() => setDownload(null)}
          onMakeRoom={async (month) => { await clearBefore(month); setDownload(null); }}
        />
      )}
    </div>
  );
}

function NoteWindow({ note, position, members, timezone, onStep, canStep, onDelete, onClose }: {
  note: SavedNoteWithDrawing;
  position: string;
  members: ReadonlyMap<string, FamilyMember>;
  timezone?: string;
  onStep: (delta: 1 | -1) => void;
  canStep: { back: boolean; on: boolean };
  onDelete: () => void;
  onClose: () => void;
}) {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const titleId = useId();
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const { name, member } = savedAuthor(note, members, t('savedNotes.someone'));
  let when = '';
  try {
    when = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: timezone }).format(new Date(Date.parse(note.postedAt) || 0));
  } catch { /* an unknown zone: the name alone */ }

  return (
    <ModalFrame labelledBy={titleId} onClose={onClose} className="max-w-2xl">
      <ModalPanel>
        <ModalHeader
          titleId={titleId}
          title={<span className="inline-flex items-center gap-2">{member && <AuthorDot member={member} size={20} />}<span data-testid="saved-viewer-name">{name}</span></span>}
          subtitle={`${when} · ${position}`}
          actions={(
            <>
              <IconButton label={t('savedNotes.viewer.previous')} size="md" disabled={!canStep.back} onClick={() => onStep(-1)} icon={ChevronLeft} />
              <IconButton label={t('savedNotes.viewer.next')} size="md" disabled={!canStep.on} onClick={() => onStep(1)} icon={ChevronRight} />
            </>
          )}
          onClose={onClose}
        />
        <ModalBody>
          <div data-testid="saved-viewer" data-note-id={note.id}>
            {note.kind === 'drawing' ? (
              <div className="relative overflow-hidden rounded-lg" style={{ aspectRatio: '1120 / 870', background: NOTE_PAGE_LOOKS.paper.background, color: NOTE_PAGE_LOOKS.paper.ink }}>
                {note.drawing && loadedId !== note.id && (
                  <div className="absolute" style={{ inset: '6.9% 5.36%' }}>
                    <NoteDrawingArt drawing={note.drawing} surface="paper" label={t('savedNotes.drawing')} />
                  </div>
                )}
                <img
                  key={note.id}
                  src={savedPictureUrl(note.id)}
                  alt={t('savedNotes.drawing')}
                  onLoad={() => setLoadedId(note.id)}
                  className="absolute inset-0 block h-full w-full"
                  style={{ opacity: loadedId === note.id ? 1 : 0 }}
                />
              </div>
            ) : (
              <div className="min-h-52 whitespace-pre-wrap break-words rounded-md px-6 py-7 text-2xl leading-tight" style={{ background: notePaperColor(member), color: NOTE_PAPER_INK }}>
                {note.text}
              </div>
            )}
          </div>
        </ModalBody>
        <ModalFooter
          start={note.kind === 'drawing' ? (
            <a
              href={savedPictureUrl(note.id, 'paper', true)}
              download
              data-testid="saved-viewer-download"
              className="inline-flex items-center gap-1.5 rounded-md border border-hs-border-strong bg-hs-card px-3 py-1.5 text-sm font-medium text-hs-text-body hover:bg-hs-hover"
            >
              <Download size={14} aria-hidden />
              {t('savedNotes.viewer.downloadPicture')}
            </a>
          ) : undefined}
          onCancel={onClose}
          cancelLabel={t('actions.close')}
          primary={{ label: t('actions.delete'), variant: 'danger', onClick: onDelete, testId: 'saved-viewer-delete' }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}

function ClearWindow({ months, onClose, onDownloadFirst, onDelete }: {
  months: Months;
  onClose: () => void;
  onDownloadFirst: (month: string, count: number) => void;
  onDelete: (month: string) => Promise<void>;
}) {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const titleId = useId();
  const fieldId = useId();
  const choices = useMemo(() => clearOutChoices(months), [months]);
  const [month, setMonth] = useState(() => choices[choices.length - 1]?.month ?? '');
  const [busy, setBusy] = useState(false);
  const choice = choices.find((c) => c.month === month) ?? choices[choices.length - 1];

  return (
    <ModalFrame labelledBy={titleId} onClose={onClose} closable={!busy} className="max-w-md">
      <ModalPanel>
        <ModalHeader titleId={titleId} title={t('savedNotes.clear.title')} onClose={onClose} closable={!busy} />
        <ModalBody>
          {!choice ? (
            <p className="text-sm text-hs-text-muted" data-testid="saved-clear-nothing">{t('savedNotes.clear.nothingOlder')}</p>
          ) : (
            <>
              <label htmlFor={fieldId} className="mb-1 block text-xs font-medium text-hs-text-muted">{t('savedNotes.clear.before')}</label>
              <select id={fieldId} data-testid="saved-clear-month" value={choice.month} onChange={(e) => setMonth(e.target.value)} className={SETTINGS_INPUT_CLASS}>
                {choices.map((c) => <option key={c.month} value={c.month}>{monthLabel(c.month, locale)}</option>)}
              </select>
              <p className="mt-3 text-sm text-hs-text-muted" data-testid="saved-clear-summary">
                {choice.from === choice.to
                  ? t('savedNotes.clear.summaryOne', { count: choice.count, month: monthLabel(choice.from, locale) })
                  : t('savedNotes.clear.summary', { count: choice.count, from: monthLabel(choice.from, locale), to: monthLabel(choice.to, locale) })}
              </p>
            </>
          )}
        </ModalBody>
        <ModalFooter
          onCancel={onClose}
          cancelDisabled={busy}
          alternate={choice ? { label: t('savedNotes.clear.downloadFirst'), disabled: busy, onClick: () => onDownloadFirst(choice.month, choice.count), testId: 'saved-clear-download' } : undefined}
          primary={choice ? {
            label: t('savedNotes.deleteCount', { count: choice.count }),
            variant: 'danger',
            disabled: busy,
            testId: 'saved-clear-delete',
            onClick: () => { setBusy(true); void onDelete(choice.month).finally(() => setBusy(false)); },
          } : undefined}
        />
      </ModalPanel>
    </ModalFrame>
  );
}

type Phase = { step: 'choose' } | { step: 'working'; share: number } | { step: 'done'; name: string };

function DownloadWindow({ scope, months, sample, onClose, onMakeRoom }: {
  scope: DownloadScope;
  months: Months;
  sample?: NoteDrawing;
  onClose: () => void;
  onMakeRoom: (month: string) => Promise<void>;
}) {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const titleId = useId();
  const years = useMemo(() => savedYears(months), [months]);
  const [what, setWhat] = useState('all');
  const [look, setLook] = useState<SavedNoteLook>(DEFAULT_SAVED_NOTE_LOOK);
  const [phase, setPhase] = useState<Phase>({ step: 'choose' });
  const [estimate, setEstimate] = useState<{ notes: number; bytes: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [clearingOut, setClearingOut] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const choice = useMemo<SavedDownloadChoice>(() => {
    if (scope.kind === 'picked') return { what: 'ids', ids: scope.ids };
    if (scope.kind === 'before') return { what: 'before', month: scope.month };
    return what === 'all' ? { what: 'all' } : { what: 'year', year: Number(what) };
  }, [scope, what]);

  const fallback = t('savedNotes.download.failed');
  useEffect(() => {
    let live = true;
    setEstimate(null);
    loadDownloadEstimate(choice, fallback).then(
      (answer) => { if (live) setEstimate({ notes: answer.notes, bytes: answer.bytes }); },
      () => { /* the window still downloads; it only cannot say how big */ },
    );
    return () => { live = false; };
  }, [choice, fallback]);

  const start = async () => {
    setProblem(null);
    setPhase({ step: 'working', share: 0 });
    abort.current = new AbortController();
    try {
      const name = await downloadSavedNotes(choice, look, fallback, (share) => setPhase({ step: 'working', share }), abort.current.signal);
      // Finished: closing the window must not cancel a request that is already whole.
      abort.current = null;
      setPhase({ step: 'done', name });
    } catch (error) {
      if (abort.current?.signal.aborted) return;
      setProblem(refusalText(error, t, 'savedNotes.download.failed', 'savedNotes.download.unreachable'));
      setPhase({ step: 'choose' });
    }
  };

  return (
    <ModalFrame labelledBy={titleId} onClose={onClose} className="max-w-lg">
      <ModalPanel>
        <ModalHeader titleId={titleId} title={t('savedNotes.download.title')} onClose={onClose} />
        <ModalBody>
          {phase.step === 'working' ? (
            <div data-testid="saved-download-working">
              <p className="text-sm font-medium text-hs-text-primary">
                {estimate ? t('savedNotes.download.working', { count: estimate.notes }) : t('savedNotes.download.workingPlain')}
              </p>
              <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(phase.share * 100)} className="mt-3 h-2 overflow-hidden rounded bg-hs-card">
                <div className="h-full bg-hs-accent transition-[width]" style={{ width: `${Math.max(4, phase.share * 100)}%` }} />
              </div>
              <FieldHint className="mt-2">{t('savedNotes.download.keepOpen')}</FieldHint>
            </div>
          ) : phase.step === 'done' ? (
            <div data-testid="saved-download-done">
              <p className="text-sm font-medium text-hs-text-primary">{t('savedNotes.download.done')}</p>
              <p className="mt-1 break-words text-sm text-hs-text-muted">{t('savedNotes.download.lookFor', { name: phase.name })}</p>
            </div>
          ) : (
            <>
              {scope.kind === 'all' && years.length > 1 && (
                <div className="mb-4">
                  <div className="mb-1 text-xs font-medium text-hs-text-muted">{t('savedNotes.download.what')}</div>
                  <SegmentedControl
                    label={t('savedNotes.download.what')}
                    fit="content"
                    value={what}
                    onChange={setWhat}
                    options={[{ value: 'all', label: t('savedNotes.download.everything') }, ...years.map((y) => ({ value: String(y), label: String(y) }))]}
                  />
                </div>
              )}
              <div className="mb-1 text-xs font-medium text-hs-text-muted" id={`${titleId}-look`}>{t('savedNotes.download.look')}</div>
              <div role="group" aria-labelledby={`${titleId}-look`} className="grid grid-cols-4 gap-2">
                {SAVED_NOTE_LOOKS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={look === id}
                    data-look={id}
                    data-testid="saved-download-look"
                    onClick={() => setLook(id)}
                    className={`rounded-md text-center text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hs-accent ${look === id ? 'font-semibold text-hs-accent-hover' : 'text-hs-text-muted'}`}
                  >
                    <span
                      className={`mb-1 block aspect-[4/3] overflow-hidden rounded-md border-2 p-1 ${look === id ? 'border-hs-accent' : 'border-hs-border'}`}
                      style={{ background: NOTE_PAGE_LOOKS[id].background, color: NOTE_PAGE_LOOKS[id].ink }}
                    >
                      {sample && <NoteDrawingArt drawing={sample} surface={id} label="" />}
                    </span>
                    {t(`savedNotes.looks.${id}`)}
                  </button>
                ))}
              </div>
              <p className="mt-4 text-sm text-hs-text-muted" data-testid="saved-download-summary">
                {t('savedNotes.download.explain')}
                {estimate && estimate.notes > 0 && <> {t('savedNotes.download.size', { count: estimate.notes, size: formatBytes(estimate.bytes, locale) })}</>}
              </p>
              {problem && <Notice tone="danger" role="alert" className="mt-3" testId="saved-download-problem">{problem}</Notice>}
            </>
          )}
        </ModalBody>
        {phase.step === 'choose' && (
          <ModalFooter onCancel={onClose} primary={{ label: t('savedNotes.download.action'), disabled: estimate?.notes === 0, onClick: () => void start(), testId: 'saved-download-start' }} />
        )}
        {phase.step === 'working' && <ModalFooter onCancel={onClose} />}
        {phase.step === 'done' && (
          <ModalFooter
            alternate={scope.kind === 'before' ? {
              label: t('savedNotes.download.makeRoom', { count: scope.count }),
              disabled: clearingOut,
              testId: 'saved-download-make-room',
              onClick: () => { setClearingOut(true); void onMakeRoom(scope.month).finally(() => setClearingOut(false)); },
            } : undefined}
            primary={{ label: t('actions.done'), onClick: onClose, testId: 'saved-download-close' }}
          />
        )}
      </ModalPanel>
    </ModalFrame>
  );
}
