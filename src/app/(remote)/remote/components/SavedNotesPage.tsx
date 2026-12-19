'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { BookHeart, Check, Download, MoreHorizontal, Trash2 } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { useFamilyData } from '@/hooks/useFamilyData';
import { useSavedNotes } from '@/hooks/useSavedNotes';
import { buildDeleteConfirm, sheetQuestion } from '@/lib/delete-confirmations';
import { memberInitials, memberInk } from '@/lib/family-avatar';
import { refusalText } from '@/lib/hub-request';
import { groupByMonth } from '@/lib/saved-notes-rules';
import { NOTE_PAPER_INK, monthLabel, notePaperColor, savedAuthor } from '@/lib/saved-notes-words';
import { SAVED_NOTES_LIMITS, type SavedNoteWithDrawing } from '@/types/saved-notes';
import type { FamilyMember } from '@/types/family';
import { NoteDrawingArt } from '@/components/notes/NoteDrawingArt';
import { NOTE_PAGE_LOOKS } from '@/lib/note-drawing';
import { useHouseholdTimezone } from '../household-clock';
import { showToast } from '../remote-toast';
import BottomSheet from './BottomSheet';
import ConfirmSheet from './ConfirmSheet';
import EmptyState from './EmptyState';
import PhoneSpinner from './PhoneSpinner';
import PhoneSwitch from './PhoneSwitch';
import { LoadFailed } from './RetryButton';
import SavedNoteViewer from './SavedNoteViewer';
import { SavedNotesClearSheet, SavedNotesDownloadSheet, type SavedDownloadScope } from './SavedNotesSheets';
import { REMOTE_LAYERS } from './remote-layers';
import { SIDE_TABS_WIDTH, aboveTabBar } from './remote-tab-layout';
import { DANGER_BUTTON, GHOST_BUTTON, REMOTE_ACCENT, REMOTE_ACCENT_INK } from './remote-styles';
import { withAlpha } from '@/lib/hex-color';

const HEADER_BUTTON: CSSProperties = {
  minHeight: 44, padding: '0 14px', borderRadius: 10, border: '1px solid var(--hs-border-strong)', background: 'transparent',
  color: 'var(--hs-text-body)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, flex: 'none',
};

const MONTH_HEADING: CSSProperties = {
  display: 'flex', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--hs-text-faint)', margin: '6px 0 8px',
};

const NOTICE: CSSProperties = { borderRadius: 12, padding: '11px 13px', fontSize: 13, lineHeight: 1.4, marginBottom: 14, color: 'var(--hs-text-body)' };

const TILE_BOX: CSSProperties = { display: 'block', width: '100%', aspectRatio: '4 / 3', borderRadius: 12, overflow: 'hidden', border: '1px solid var(--hs-border)' };

function Tile({ note, members, day, someone, drawingLabel, picking, picked, onOpen }: {
  note: SavedNoteWithDrawing;
  members: ReadonlyMap<string, FamilyMember>;
  day: string;
  someone: string;
  drawingLabel: string;
  picking: boolean;
  picked: boolean;
  onOpen: () => void;
}) {
  const { name, member } = savedAuthor(note, members, someone);
  const outline: CSSProperties = picked ? { outline: `3px solid ${REMOTE_ACCENT}`, outlineOffset: -1 } : {};
  return (
    <button
      type="button"
      data-testid="saved-note"
      data-note-id={note.id}
      data-kind={note.kind}
      aria-pressed={picking ? picked : undefined}
      aria-label={`${name}, ${day}`}
      onClick={onOpen}
      className="press-scale"
      style={{ position: 'relative', display: 'block', width: '100%', padding: 0, border: 'none', background: 'none', textAlign: 'left', color: 'inherit', fontFamily: 'inherit', cursor: 'pointer', minWidth: 0 }}
    >
      {note.kind === 'drawing' ? (
        <span style={{ ...TILE_BOX, ...outline, background: NOTE_PAGE_LOOKS.paper.background, color: NOTE_PAGE_LOOKS.paper.ink }}>
          {note.drawing && <NoteDrawingArt drawing={note.drawing} surface="paper" label={drawingLabel} />}
        </span>
      ) : (
        <span
          style={{
            ...TILE_BOX, ...outline, padding: picking ? '38px 11px 10px' : '10px 11px', color: NOTE_PAPER_INK, fontSize: 13, lineHeight: 1.3,
            background: notePaperColor(member),
          }}
        >
          <span style={{ display: '-webkit-box', WebkitLineClamp: picking ? 3 : 5, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere' }}>{note.text}</span>
        </span>
      )}
      {picking && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute', top: 8, left: 8, width: 24, height: 24, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: '2px solid var(--hs-text-primary)', background: picked ? 'var(--hs-text-primary)' : 'var(--hs-bg-panel)', color: 'var(--hs-bg-body)',
          }}
        >
          {picked && <Check size={15} strokeWidth={3} />}
        </span>
      )}
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, fontSize: 12, color: 'var(--hs-text-muted)', minWidth: 0 }}>
        {member && (
          <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%', flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 800, background: member.color, color: memberInk(member.color) }}>
            {memberInitials(member.name)}
          </span>
        )}
        <b style={{ color: 'var(--hs-text-body)', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}>{name}</b>
        <span style={{ marginLeft: 'auto', color: 'var(--hs-text-faint)', whiteSpace: 'nowrap', flex: 'none' }}>{day}</span>
      </span>
    </button>
  );
}

/**
 * The Saved page of the /remote Notes tab: the notes and drawings the family
 * keeps, by month, newest first. The Keep every drawing switch sits on top;
 * a tile opens large; Select picks several to download or delete; the menu
 * holds Download and Clear out older notes.
 */
export default function SavedNotesPage() {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const timezone = useHouseholdTimezone();
  const { members } = useFamilyData();
  const membersById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const api = useSavedNotes({
    timezone,
    fallback: t('refusals.saveFailed'),
    onError: (error) => showToast(refusalText(error, t, 'refusals.saveFailed', 'refusals.hubUnreachable'), 'error'),
  });
  const { summary, notes } = api;

  const [viewing, setViewing] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [download, setDownload] = useState<SavedDownloadScope | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);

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

  // More arrive as the end of the list comes into view.
  const sentinel = useRef<HTMLDivElement>(null);
  const loadMore = api.loadMore;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !api.hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) void loadMore(); }, { rootMargin: '400px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [api.hasMore, loadMore, notes.length]);

  const stopPicking = () => { setPicking(false); setPicked(new Set()); };
  const toggle = (id: string) => setPicked((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const runDelete = async (ids: string[]) => {
    setConfirmDelete(null);
    setViewing(null);
    const removed = await api.remove({ ids });
    if (removed !== null) {
      showToast(t('savedNotes.deleted', { count: removed }));
      stopPicking();
    }
  };

  if (!api.loaded && api.loadError) return <LoadFailed testId="saved-load-error" message={t('savedNotes.loadError')} onRetry={api.retry} />;
  if (!api.loaded || !summary) return null;

  const pastHalf = summary.usedBytes > summary.maxBytes / 2 || summary.count > SAVED_NOTES_LIMITS.maxNotes / 2;
  const viewIndex = viewing ? notes.findIndex((n) => n.id === viewing) : -1;
  const pickedIds = [...picked];

  return (
    <div data-testid="saved-notes-page" style={{ paddingBottom: picking ? 84 : 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
        <div data-testid="saved-count" style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--hs-text-faint)' }}>
          <b style={{ color: 'var(--hs-text-body)', fontWeight: 600 }}>
            {picking ? t('savedNotes.picked', { count: picked.size }) : t('savedNotes.count', { count: summary.count })}
          </b>
          {!picking && pastHalf && summary.fullness !== 'full' && <> · {t('savedNotes.room', { count: summary.room })}</>}
        </div>
        {picking ? (
          <button type="button" data-testid="saved-select-done" onClick={stopPicking} style={HEADER_BUTTON}>{t('actions.done')}</button>
        ) : summary.count > 0 && (
          <>
            <button type="button" data-testid="saved-select" onClick={() => setPicking(true)} style={HEADER_BUTTON}>{t('savedNotes.select')}</button>
            <button type="button" data-testid="saved-menu" aria-label={t('savedNotes.more')} onClick={() => setMenuOpen(true)} style={{ ...HEADER_BUTTON, width: 44, padding: 0 }}>
              <MoreHorizontal size={18} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {summary.fullness !== 'ok' && (
        <div
          data-testid="saved-fullness"
          data-fullness={summary.fullness}
          role="status"
          style={{
            ...NOTICE,
            background: withAlpha(summary.fullness === 'full' ? 'var(--hs-danger)' : REMOTE_ACCENT, 0.14),
            border: `1px solid ${withAlpha(summary.fullness === 'full' ? 'var(--hs-danger)' : REMOTE_ACCENT, 0.45)}`,
          }}
        >
          {t(summary.fullness === 'full' ? 'savedNotes.full' : 'savedNotes.nearlyFull')}
          <button
            type="button"
            onClick={() => setClearing(true)}
            style={{ display: 'block', minHeight: 44, marginTop: 2, padding: 0, border: 'none', background: 'none', color: REMOTE_ACCENT_INK, fontWeight: 700, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer' }}
          >
            {t('savedNotes.clear.title')}
          </button>
        </div>
      )}

      {!picking && (
        <PhoneSwitch
          testId="saved-keep-drawings"
          checked={summary.keepDrawings}
          onChange={(on) => void api.setKeepDrawings(on)}
          label={t('savedNotes.keep.label')}
          description={t('savedNotes.keep.note')}
          style={{ marginBottom: 14 }}
        />
      )}

      {summary.count === 0 ? (
        <EmptyState testId="saved-empty" icon={BookHeart} title={t('savedNotes.empty.title')} body={t('savedNotes.empty.body')} />
      ) : (
        groups.map((group) => (
          <section key={group.month} data-testid="saved-month" data-month={group.month}>
            <h3 style={MONTH_HEADING}>
              <span>{monthLabel(group.month, locale)}</span>
              <span style={{ marginLeft: 'auto', fontWeight: 600, letterSpacing: 0 }}>{monthCounts.get(group.month) ?? group.notes.length}</span>
            </h3>
            <div className="saved-notes-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10, marginBottom: 14 }}>
              {group.notes.map((note) => (
                <Tile
                  key={note.id}
                  note={note}
                  members={membersById}
                  day={dayFormat.format(new Date(Date.parse(note.postedAt) || 0))}
                  someone={t('savedNotes.someone')}
                  drawingLabel={t('savedNotes.drawing')}
                  picking={picking}
                  picked={picked.has(note.id)}
                  onOpen={() => (picking ? toggle(note.id) : setViewing(note.id))}
                />
              ))}
            </div>
          </section>
        ))
      )}
      <div ref={sentinel} />
      {api.loadingMore && <div style={{ display: 'flex', justifyContent: 'center', padding: 16 }}><PhoneSpinner /></div>}

      {picking && (
        <div
          data-testid="saved-select-bar"
          style={{
            position: 'fixed', left: SIDE_TABS_WIDTH, right: 0, bottom: aboveTabBar(), zIndex: REMOTE_LAYERS.pageChrome,
            display: 'flex', justifyContent: 'center', background: 'var(--hs-bg-body)', borderTop: '1px solid var(--hs-border)',
          }}
        >
          <div style={{ display: 'flex', gap: 10, width: '100%', maxWidth: 640, padding: '10px 16px' }}>
            <button
              type="button"
              className="press-scale"
              data-testid="saved-download-picked"
              disabled={picked.size === 0}
              onClick={() => setDownload({ kind: 'picked', ids: pickedIds })}
              style={{ ...GHOST_BUTTON, marginTop: 0, flex: 1, gap: 6, opacity: picked.size === 0 ? 0.5 : 1 }}
            >
              <Download size={16} aria-hidden="true" />
              {t('savedNotes.downloadCount', { count: picked.size })}
            </button>
            <button
              type="button"
              className="press-scale"
              data-testid="saved-delete-picked"
              disabled={picked.size === 0}
              onClick={() => setConfirmDelete(pickedIds)}
              style={{ ...DANGER_BUTTON, marginTop: 0, flex: 1, gap: 6, opacity: picked.size === 0 ? 0.5 : 1 }}
            >
              <Trash2 size={16} aria-hidden="true" />
              {t('savedNotes.deleteCount', { count: picked.size })}
            </button>
          </div>
        </div>
      )}

      {menuOpen && (
        <BottomSheet title={t('savedNotes.title')} onClose={() => setMenuOpen(false)} testId="saved-menu-sheet">
          <button type="button" className="press-scale" data-testid="saved-menu-download" onClick={() => { setMenuOpen(false); setDownload({ kind: 'all' }); }} style={{ ...GHOST_BUTTON, marginTop: 0, gap: 8 }}>
            <Download size={16} aria-hidden="true" />
            {t('savedNotes.download.action')}
          </button>
          <button type="button" className="press-scale" data-testid="saved-menu-clear" onClick={() => { setMenuOpen(false); setClearing(true); }} style={{ ...GHOST_BUTTON, gap: 8 }}>
            <Trash2 size={16} aria-hidden="true" />
            {t('savedNotes.clear.title')}
          </button>
        </BottomSheet>
      )}

      {clearing && (
        <SavedNotesClearSheet
          months={summary.months}
          onClose={() => setClearing(false)}
          onDownloadFirst={(month, count) => { setClearing(false); setDownload({ kind: 'before', month, count }); }}
          onDelete={async (month) => {
            const removed = await api.remove({ before: month });
            if (removed !== null) {
              showToast(t('savedNotes.deleted', { count: removed }));
              setClearing(false);
            }
          }}
        />
      )}

      {download && (
        <SavedNotesDownloadSheet
          scope={download}
          months={summary.months}
          sample={sample}
          onClose={() => setDownload(null)}
          onMakeRoom={async (month) => {
            const removed = await api.remove({ before: month });
            if (removed !== null) showToast(t('savedNotes.deleted', { count: removed }));
            setDownload(null);
          }}
        />
      )}

      {viewIndex >= 0 && (
        <SavedNoteViewer
          notes={notes}
          index={viewIndex}
          total={summary.count}
          members={membersById}
          onStep={(delta) => {
            const to = notes[viewIndex + delta];
            if (to) setViewing(to.id);
            if (viewIndex + delta >= notes.length - 3) void api.loadMore();
          }}
          onDelete={(note) => setConfirmDelete([note.id])}
          onClose={() => setViewing(null)}
        />
      )}

      {confirmDelete && (
        <ConfirmSheet
          {...sheetQuestion(buildDeleteConfirm({
            verb: 'delete',
            question: t('savedNotes.deleteConfirm.question', { count: confirmDelete.length }),
            consequence: t('savedNotes.deleteConfirm.consequence', { count: confirmDelete.length }),
          }, t))}
          onConfirm={() => void runDelete(confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}
