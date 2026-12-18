'use client';

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { memberInitials, memberInk } from '@/lib/family-avatar';
import { NOTE_PAGE_LOOKS } from '@/lib/note-drawing';
import { savedPictureUrl } from '@/lib/saved-notes-client';
import { NoteDrawingArt } from '@/components/notes/NoteDrawingArt';
import type { FamilyMember } from '@/types/family';
import type { SavedNoteWithDrawing } from '@/types/saved-notes';
import { useHouseholdTimezone } from '../household-clock';
import FormOverlay from './FormOverlay';
import IconButton from './IconButton';
import { NOTE_PAPER_INK, notePaperColor, savedAuthor } from '@/lib/saved-notes-words';
import { DANGER_BUTTON, GHOST_BUTTON } from './remote-styles';

/** How far a finger has to travel sideways before it counts as a swipe. */
const SWIPE_PX = 50;

/**
 * One saved note, large. A drawing shows as the picture the hub makes, so
 * pressing and holding it offers "Save to Photos" the way any picture does;
 * its lines are drawn underneath until the picture arrives. A typed note is
 * a large paper with its words. Swipe or the arrows step to the next.
 */
export default function SavedNoteViewer({ notes, index, total, members, onStep, onDelete, onClose }: {
  notes: readonly SavedNoteWithDrawing[];
  index: number;
  /** Every saved note, loaded or not, for "3 of 214". */
  total: number;
  members: ReadonlyMap<string, FamilyMember>;
  onStep: (delta: 1 | -1) => void;
  onDelete: (note: SavedNoteWithDrawing) => void;
  onClose: () => void;
}) {
  const t = useTranslate('core');
  const locale = useFormattingLocale();
  const timezone = useHouseholdTimezone();
  const note = notes[index];
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  if (!note) return null;

  const { name, member } = savedAuthor(note, members, t('savedNotes.someone'));
  let when = '';
  try {
    when = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: timezone }).format(new Date(Date.parse(note.postedAt) || 0));
  } catch { /* an unknown zone: the name alone */ }

  const onPointerDown = (e: ReactPointerEvent) => { down.current = { x: e.clientX, y: e.clientY }; };
  const onPointerUp = (e: ReactPointerEvent) => {
    const start = down.current;
    down.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
    if (dx < 0 && index < notes.length - 1) onStep(1);
    if (dx > 0 && index > 0) onStep(-1);
  };

  return (
    <FormOverlay
      title={t('savedNotes.viewer.position', { index: index + 1, count: total })}
      onBack={onClose}
      footer={(
        <div style={{ display: 'flex', gap: 10 }}>
          {note.kind === 'drawing' && (
            <a
              href={savedPictureUrl(note.id, 'paper', true)}
              download
              data-testid="saved-viewer-download"
              className="press-scale"
              style={{ ...GHOST_BUTTON, marginTop: 0, flex: 1, gap: 6, textDecoration: 'none' }}
            >
              <Download size={16} aria-hidden="true" />
              {t('savedNotes.viewer.downloadPicture')}
            </a>
          )}
          <button type="button" className="press-scale" data-testid="saved-viewer-delete" onClick={() => onDelete(note)} style={{ ...DANGER_BUTTON, marginTop: 0, flex: 1 }}>
            {t('actions.delete')}
          </button>
        </div>
      )}
    >
      <div data-testid="saved-viewer" data-note-id={note.id} onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { down.current = null; }} style={{ touchAction: 'pan-y' }}>
        {note.kind === 'drawing' ? (
          <div style={{ position: 'relative', aspectRatio: '1120 / 870', borderRadius: 14, overflow: 'hidden', background: NOTE_PAGE_LOOKS.paper.background, color: NOTE_PAGE_LOOKS.paper.ink }}>
            {note.drawing && loadedId !== note.id && (
              <div style={{ position: 'absolute', inset: '6.9% 5.36%' }}>
                <NoteDrawingArt drawing={note.drawing} surface="paper" label={t('savedNotes.drawing')} />
              </div>
            )}
            <img
              key={note.id}
              src={savedPictureUrl(note.id)}
              alt={t('savedNotes.drawing')}
              data-testid="saved-viewer-picture"
              onLoad={() => setLoadedId(note.id)}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block', opacity: loadedId === note.id ? 1 : 0 }}
            />
          </div>
        ) : (
          <div
            data-testid="saved-viewer-words"
            style={{
              borderRadius: 6, padding: '26px 22px', minHeight: 230, fontSize: 24, lineHeight: 1.25, color: NOTE_PAPER_INK, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
              background: notePaperColor(member),
            }}
          >
            {note.text}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16 }}>
          {member && (
            <span aria-hidden="true" style={{ width: 28, height: 28, borderRadius: '50%', flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, background: member.color, color: memberInk(member.color) }}>
              {memberInitials(member.name)}
            </span>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div data-testid="saved-viewer-name" style={{ fontSize: 17, fontWeight: 600, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>{name}</div>
            <div style={{ fontSize: 13, color: 'var(--hs-text-muted)' }}>{when}</div>
          </div>
          <IconButton label={t('savedNotes.viewer.previous')} onClick={() => onStep(-1)} disabled={index === 0} framed testId="saved-viewer-previous">
            <ChevronLeft size={20} aria-hidden="true" />
          </IconButton>
          <IconButton label={t('savedNotes.viewer.next')} onClick={() => onStep(1)} disabled={index >= notes.length - 1} framed testId="saved-viewer-next">
            <ChevronRight size={20} aria-hidden="true" />
          </IconButton>
        </div>
        {note.kind === 'drawing' && <p style={{ fontSize: 12.5, color: 'var(--hs-text-faint)', margin: '14px 0 0' }}>{t('savedNotes.viewer.holdHint')}</p>}
      </div>
    </FormOverlay>
  );
}
