'use client';

import { wallPressProps } from '@/components/modules/shared/wallPress';
import { useEffect, useRef } from 'react';
import { Undo2 } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { UNDO_WINDOW_MS } from '@/lib/undo-window';

export interface ToastItem {
  id: string;
  choreId: string;
  memberId: string;
  choreName: string;
  memberName: string;
  memberColor: string;
  wasCompleted: boolean;
  /** A reward someone got: `choreName` holds the reward, and there is nothing to undo. */
  reward?: boolean;
  /**
   * A whole sentence shown in place of name, verb and chore, with no Undo:
   * what an Undo just did ("Make your bed is not done for Mia").
   */
  message?: string;
}

interface ChoreToastProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  /** Absent on a look-only wall: its toasts only tell, with nothing to take back. */
  onUndo?: (id: string) => void;
  /**
   * An un-tick that took someone's tickets below zero, already worded. It
   * rides in the strip rather than in a toast of its own: it arrives with the
   * server's answer, after the toast for that tap is already up, and it is a
   * statement about a balance rather than something to undo.
   */
  notice?: string | null;
  /**
   * A tick or grab that did not go through, already worded: a bonus refusal
   * ("Esme is already on that one") carries the grab hand, anything else
   * ("That didn't save") no mark.
   */
  alert?: { text: string; bonus: boolean } | null;
  /** Text scale: 1 draws 24px text, sized for a 1080-wide wall panel. */
  scale?: number;
  /**
   * Distance from the top edge. The strip sits over the header, never over
   * the chore rows, which are what a child is tapping in the evening rush.
   */
  top?: number;
}

/**
 * Stand-ins for the name and the chore while the sentence is looked up, so the
 * two can be drawn bold wherever a language puts them. Private-use characters:
 * nothing a person types as a name or a chore can be one.
 */
const MEMBER_MARK = '\uE000';
const THING_MARK = '\uE001';

/** One whole sentence per case: the words around a name change with the language. */
function toastSentenceKey(toast: ToastItem): string {
  if (toast.reward) return 'fullscreen-chore-chart.toast.got';
  return toast.wasCompleted ? 'fullscreen-chore-chart.toast.did' : 'fullscreen-chore-chart.undone.notDone';
}

function sentenceParts(sentence: string): string[] {
  return sentence.split(/([\uE000\uE001])/).filter(Boolean);
}

function ToastEntry({
  toast,
  scale,
  onDismiss,
  onUndo,
}: {
  toast: ToastItem;
  scale: number;
  onDismiss: (id: string) => void;
  onUndo?: (id: string) => void;
}) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const t = useTranslate('modules');
  const fontSize = 24 * scale;

  useEffect(() => {
    // The toast carries an Undo, so it stays as long as every other Undo does.
    timerRef.current = setTimeout(() => onDismiss(toast.id), UNDO_WINDOW_MS);
    return () => clearTimeout(timerRef.current);
  }, [toast.id, onDismiss]);

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: fontSize * 0.5,
        padding: `${fontSize * 0.55}px ${fontSize * 0.8}px`,
        // Laid over the theme's solid background, as the sheets are: a
        // frosted theme's surface alone let the chart show through.
        backgroundColor: 'var(--fcc-bg)',
        backgroundImage: 'linear-gradient(var(--fcc-surface), var(--fcc-surface))',
        border: '1px solid var(--fcc-border)',
        borderLeft: `${Math.max(4, fontSize * 0.25)}px solid ${toast.memberColor}`,
        borderRadius: fontSize * 0.6,
        boxShadow: '0 6px 32px rgba(0,0,0,0.35)',
        animation: 'toast-in 200ms ease-out',
        maxWidth: fontSize * 28,
        fontSize,
        lineHeight: 1.25,
      }}
    >
      {toast.message ? (
        <div data-testid="chore-undone-toast" style={{ flex: 1, minWidth: 0, color: 'var(--fcc-text)' }}>{toast.message}</div>
      ) : (
        <div style={{ flex: 1, minWidth: 0, color: 'var(--fcc-text-2)' }}>
          {sentenceParts(t(toastSentenceKey(toast), { member: MEMBER_MARK, chore: THING_MARK, reward: THING_MARK })).map((part, i) => (
            part === MEMBER_MARK || part === THING_MARK
              ? <span key={i} style={{ fontWeight: 700, color: 'var(--fcc-text)' }}>{part === MEMBER_MARK ? toast.memberName : toast.choreName}</span>
              : part
          ))}
        </div>
      )}

      {/* Undo: hidden for non-chore toasts (e.g. redemptions). The one part of
          a toast that takes a tap: the rest lets a tap through to the chart. */}
      {toast.choreId && !toast.message && onUndo && <button
        type="button"
        onClick={() => onUndo(toast.id)}
        {...wallPressProps}
        style={{
          pointerEvents: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minWidth: Math.max(44, fontSize * 2),
          minHeight: Math.max(44, fontSize * 2),
          padding: 0,
          background: 'none',
          border: 'none',
          color: 'var(--fcc-accent)',
          cursor: 'pointer',
          touchAction: 'pan-y',
          borderRadius: fontSize * 0.4,
        }}
        aria-label={t(
          toast.wasCompleted
            ? 'fullscreen-chore-chart.ariaLabels.undoCompleting'
            : 'fullscreen-chore-chart.ariaLabels.undoUncompleting',
          { chore: toast.choreName },
        )}
      >
        <Undo2 size={fontSize * 1.1} />
      </button>}
    </div>
  );
}

/**
 * The overspent line. Same shape as a toast so the strip reads as one thing,
 * but in the accent rather than a member's colour, and with no undo button:
 * the tickets are already spent, and putting the chore back would only move
 * the balance again.
 */
function NoticeEntry({ notice, scale, testId = 'chore-overspent-toast', mark = '\u{1F39F}' }: { notice: string; scale: number; testId?: string; mark?: string }) {
  const fontSize = 24 * scale;
  return (
    <div
      data-testid={testId}
      style={{
        padding: `${fontSize * 0.55}px ${fontSize * 0.8}px`,
        // Laid over the theme's solid background, as the sheets are: a
        // frosted theme's surface alone let the chart show through.
        backgroundColor: 'var(--fcc-bg)',
        backgroundImage: 'linear-gradient(var(--fcc-surface), var(--fcc-surface))',
        border: '1px solid var(--fcc-border)',
        borderLeft: `${Math.max(4, fontSize * 0.25)}px solid var(--fcc-accent)`,
        borderRadius: fontSize * 0.6,
        boxShadow: '0 6px 32px rgba(0,0,0,0.35)',
        animation: 'toast-in 200ms ease-out',
        maxWidth: fontSize * 28,
        fontSize: fontSize * 0.85,
        lineHeight: 1.3,
        color: 'var(--fcc-text)',
      }}
    >
      {mark ? `${mark} ` : ''}{notice}
    </div>
  );
}

export default function ChoreToast({ toasts, onDismiss, onUndo, notice, alert, scale = 1, top = 16 }: ChoreToastProps) {
  // Show at most 3 toasts
  const visible = toasts.slice(-3);

  if (visible.length === 0 && !notice && !alert) return null;

  return (
    <>
      <style>{`
        @keyframes toast-in {
          from { opacity: 0; transform: translateY(12px) scale(0.96); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
      `}</style>
      <div
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          top,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8 * scale,
          pointerEvents: 'none',
          // Above the bonus sheets (40): a tick made inside one must keep its Undo in reach.
          zIndex: 50,
        }}
      >
        {/* Nothing in the strip takes a tap but an Undo button: a toast laid
            over a chore row must not swallow a child's tap on that row. */}
        {visible.map((toast) => (
          <div key={toast.id} data-testid="chore-toast" style={{ pointerEvents: 'none' }}>
            <ToastEntry toast={toast} scale={scale} onDismiss={onDismiss} onUndo={onUndo} />
          </div>
        ))}
        {notice && <NoticeEntry notice={notice} scale={scale} />}
        {alert && <NoticeEntry notice={alert.text} scale={scale} testId="chore-refused-toast" mark={alert.bonus ? '\u270B' : ''} />}
      </div>
    </>
  );
}
