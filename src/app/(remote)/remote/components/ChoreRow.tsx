'use client';

import { Check, ChevronDown, ChevronUp, Lock, Minus, MoreHorizontal } from 'lucide-react';
import ChoreIcon from '@/components/modules/chore-chart/ChoreIcon';
import { useHoldToUncheck } from '@/hooks/useHoldToUncheck';
import { useLongPress } from '@/hooks/useLongPress';
import { useMovedTapGuard } from '@/hooks/useMovedTapGuard';
import { useTranslate } from '@/i18n';
import { ticketWords } from './ticket-words';
import { memberInk } from '@/lib/family-avatar';

/** Minimal shape the row renders from: the parent's assignment carries more fields. */
export interface ChoreRowAssignment {
  choreId: string;
  choreName: string;
  choreEmoji: string;
  points: number;
  isCompleted: boolean;
  /** A grown-up marked it "not today" for this person. */
  isSkipped?: boolean;
}

interface ChoreRowProps {
  assignment: ChoreRowAssignment;
  /** Optimistic in-flight toggle for this row: dims and disables it. */
  isToggling: boolean;
  /** True for kids viewing a past day: locked chip, non-interactive, not a button. */
  readOnly: boolean;
  /**
   * Kid view: un-checking a finished chore takes a press-and-hold instead of a
   * tap. A tap is how a sibling "accidentally" undoes someone else's work; a
   * hold is deliberate. Checking a chore off stays a single tap.
   */
  holdToUncheck?: boolean;
  /** Fill color for the completed checkbox (selected member's color, else accent). */
  checkedColor: string;
  showPoints: boolean;
  onToggle: () => void;
  /** Grown-ups only: a hold (or right-click) opens the chore's menu. */
  onLongPress?: () => void;
  /** Grown-ups only: a visible "..." that opens the same menu, so it can be found without knowing to hold. */
  onMenu?: () => void;
  /** The person and day on screen: picking another redraws the list without it counting as the row moving. */
  view: string;
  /** How to do it, one entry per step (`choreStepLines`). With any, the row gets a chevron that opens the list under it. */
  steps?: string[];
  stepsOpen?: boolean;
  onToggleSteps?: () => void;
  /**
   * A line under the row, for a tap that did not go through ("That didn't
   * save"). Under the row, not in a banner above the list: a banner moves
   * every row down just as someone goes to tap again.
   */
  notice?: string | null;
}

/**
 * A single chore card in the Today list. The read-only branch (kids viewing a
 * past day) renders a non-interactive div with a locked chip rather than a
 * button, so it is not announced as clickable.
 */
export default function ChoreRow({
  assignment,
  isToggling,
  readOnly,
  holdToUncheck = false,
  checkedColor,
  showPoints,
  onToggle,
  onLongPress,
  onMenu,
  view,
  notice,
  steps,
  stepsOpen,
  onToggleSteps,
}: ChoreRowProps) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const done = assignment.isCompleted;
  const skipped = !!assignment.isSkipped && !done;
  const holdMode = holdToUncheck && done && !readOnly && !isToggling;

  // The gesture itself lives in the hook, shared with the wall chart so the
  // two surfaces cannot drift apart on what a tap and a hold each mean.
  const hold = useHoldToUncheck();
  const longPress = useLongPress();
  // A "not today" is a grown-up's mark: a kid's tap does nothing to it, and a
  // grown-up's tap takes it away again.
  // A tap right after the row slid on screen was meant for what was there before.
  const { ref: rowRef, guard } = useMovedTapGuard<HTMLElement>(view);
  const tapHandlers = skipped && !onLongPress ? {} : hold.rowHandlers(assignment.choreId, holdMode, guard(onToggle)!);
  const handlers = longPress(guard(onLongPress), tapHandlers);
  const holding = hold.holdingKey === assignment.choreId;
  const hint = hold.hintKey === assignment.choreId;

  const rowStyle = {
    width: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '14px 16px',
    background: done || skipped ? 'var(--hs-bg-card)' : 'var(--hs-bg-hover)',
    borderRadius: 12,
    marginBottom: 6,
    cursor: readOnly ? ('default' as const) : ('pointer' as const),
    transition: 'all 0.15s',
    border: 'none',
    color: 'inherit',
    textAlign: 'left' as const,
    opacity: isToggling ? 0.6 : 1,
    // A long press must not open the browser's copy/share sheet.
    userSelect: 'none' as const,
    WebkitUserSelect: 'none' as const,
    WebkitTouchCallout: 'none' as const,
    touchAction: 'pan-y' as const,
  };

  const checkbox = skipped ? (
    <div
      aria-hidden="true"
      style={{
        width: 28, height: 28, borderRadius: 8, flexShrink: 0,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        border: '2px dashed var(--hs-border-strong)', color: 'var(--hs-text-faint)',
      }}
    >
      <Minus size={14} strokeWidth={2.5} aria-hidden />
    </div>
  ) : readOnly ? (
    // Locked chip: kid-viewing-past, visually distinct, not interactive
    <div
      style={{
        width: 28,
        height: 28,
        borderRadius: 8,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        background: done ? 'var(--hs-bg-hover)' : 'var(--hs-bg-card)',
        border: done ? 'none' : '1px dashed var(--hs-border-strong)',
        color: 'var(--hs-text-faint)',
      }}
      aria-hidden="true"
    >
      {done ? (
        <Check size={16} color="var(--hs-text-muted)" strokeWidth={2.5} />
      ) : (
        <Lock size={12} color="var(--hs-text-faint)" strokeWidth={2.25} />
      )}
    </div>
  ) : (
    <div
      style={{
        position: 'relative',
        width: 28,
        height: 28,
        borderRadius: 8,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        transition: 'all 0.15s',
        background: done ? checkedColor : 'transparent',
        border: done ? 'none' : '2px solid var(--hs-border-strong)',
        overflow: 'hidden',
      }}
    >
      {/* Hold progress: the fill drains from the checkbox as the hold runs. */}
      {holding && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
            background: 'var(--hs-bg-card)',
            transformOrigin: 'bottom',
            transform: `scaleY(${hold.progress})`,
            opacity: 0.85,
          }}
        />
      )}
      {done && <Check size={16} color={memberInk(checkedColor)} strokeWidth={2.5} style={{ position: 'relative' }} />}
    </div>
  );

  const rowInner = (
    <>
      {checkbox}

      {assignment.choreEmoji && (
        <span style={{ flexShrink: 0 }}>
          <ChoreIcon value={assignment.choreEmoji} size={20} color={done ? 'var(--hs-text-faint)' : 'var(--hs-text-muted)'} />
        </span>
      )}

      {/* The hold hint takes the name's place rather than adding a line: a row
          that grows and shrinks moves the rows under it, and a second tap
          then lands on the wrong chore. */}
      {/* The tickets sit beside a short name and go under a long one, which
          would otherwise be squeezed into a narrow column by the buttons. */}
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4 }}>
        <span style={{ flex: '1 1 auto', maxWidth: '100%', minWidth: 0, position: 'relative', display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span
            style={{
              fontSize: 15,
              fontWeight: 500,
              textDecoration: done ? 'line-through' : 'none',
              color: done || skipped ? 'var(--hs-text-faint)' : 'var(--hs-text-body)',
              visibility: hint ? 'hidden' : 'visible',
            }}
          >
            {assignment.choreName}
          </span>
          {hint && (
            <span
              role="status"
              style={{
                position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, display: 'flex', alignItems: 'center',
                fontSize: 13, color: checkedColor, fontWeight: 600, lineHeight: 1.25,
              }}
            >
              {tCore('chores.holdToUncheck')}
            </span>
          )}
        </span>

        {skipped && (
          <span style={{ fontSize: 11, flexShrink: 0, padding: '2px 8px', borderRadius: 999, border: '1px dashed var(--hs-border-strong)', color: 'var(--hs-text-faint)' }}>
            {t('choresTab.notToday.chip')}
          </span>
        )}

        {!skipped && showPoints && assignment.points > 0 && (
          <span
            style={{
              fontSize: 11,
              flexShrink: 0,
              padding: '2px 8px',
              borderRadius: 999,
              background: 'var(--hs-bg-hover)',
              color: 'var(--hs-text-faint)',
              opacity: done ? 0.3 : 1,
            }}
          >
            {ticketWords(t, assignment.points, 'choresTab')}
          </span>
        )}
      </span>
    </>
  );

  const stepsButton = steps && steps.length > 0 && onToggleSteps ? (
    <button
      type="button"
      data-testid={`chore-steps-${assignment.choreId}`}
      // Not behind the moved-tap guard: opening steps never costs a ticket, and
      // a chevron that goes dead for three seconds after the list shifted reads as broken.
      onClick={onToggleSteps}
      aria-expanded={!!stepsOpen}
      aria-label={t(stepsOpen ? 'choresTab.steps.hide' : 'choresTab.steps.show', { chore: assignment.choreName })}
      style={{
        flexShrink: 0, width: 48, border: 'none', borderRadius: 12,
        background: stepsOpen ? `color-mix(in srgb, ${checkedColor} 15%, transparent)` : 'var(--hs-bg-card)',
        color: stepsOpen ? checkedColor : 'var(--hs-text-faint)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
      }}
    >
      {stepsOpen ? <ChevronUp size={20} aria-hidden /> : <ChevronDown size={20} aria-hidden />}
    </button>
  ) : null;
  // Under the row, never above it: the finger that opened it stays on the same chore.
  const stepsPanel = stepsOpen && steps && steps.length > 0 ? (
    <ol
      data-testid={`chore-steps-list-${assignment.choreId}`}
      style={{
        margin: '-3px 0 10px', padding: '10px 14px', listStyle: 'none',
        background: 'var(--hs-bg-card)', border: '1px solid var(--hs-border)', borderRadius: 12,
        fontSize: 15, lineHeight: 1.55, color: 'var(--hs-text-body)',
      }}
    >
      {/* The numbers are drawn by hand: the page's base styles drop list markers. */}
      {steps.map((step, i) => (
        <li key={i} style={{ display: 'flex', gap: 8 }}>
          <span aria-hidden style={{ flexShrink: 0, minWidth: 18, textAlign: 'right', fontWeight: 700, color: checkedColor, fontVariantNumeric: 'tabular-nums' }}>{i + 1}.</span>
          <span>{step}</span>
        </li>
      ))}
    </ol>
  ) : null;

  if (readOnly || (skipped && !onLongPress)) {
    // Non-interactive row: not a button, no press-scale, not announced as clickable.
    const plain = <div ref={rowRef as React.RefObject<HTMLDivElement>} style={stepsButton ? { ...rowStyle, marginBottom: 0, flex: 1, minWidth: 0 } : rowStyle}>{rowInner}</div>;
    if (!stepsButton) return plain;
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'stretch', gap: 8, marginBottom: 6 }}>{plain}{stepsButton}</div>
        {stepsPanel}
      </>
    );
  }

  const sideButtons = !!stepsButton || !!onMenu;
  const rowButton = (
    <button
      ref={sideButtons ? undefined : (rowRef as React.RefObject<HTMLButtonElement>)}
      className="press-scale"
      {...handlers}
      disabled={isToggling}
      aria-label={
        skipped
          ? t('choresTab.notToday.ariaLabel', { chore: assignment.choreName })
          : done
            ? t('choresTab.choreAriaLabelCompleted', { chore: assignment.choreName })
            : t('choresTab.choreAriaLabelMarkComplete', { chore: assignment.choreName })
      }
      style={sideButtons ? { ...rowStyle, marginBottom: 0, flex: 1, minWidth: 0 } : rowStyle}
    >
      {rowInner}
    </button>
  );
  const noticeLine = notice ? (
    <p role="status" data-testid={`chore-notice-${assignment.choreId}`} style={{ margin: '-2px 4px 8px', fontSize: 12.5, color: 'var(--hs-text-muted)' }}>
      {notice}
    </p>
  ) : null;
  if (!sideButtons) return <>{rowButton}{noticeLine}</>;

  return (
    <>
    {/* An 8 px gap and 48 px buttons: a thumb aiming at the chevron must not tick the chore. */}
    <div ref={rowRef as React.RefObject<HTMLDivElement>} style={{ display: 'flex', alignItems: 'stretch', gap: 8, marginBottom: 6 }}>
      {rowButton}
      {stepsButton}
      {onMenu && (
        <button
          type="button"
          data-testid={`chore-menu-${assignment.choreId}`}
          onClick={guard(onMenu)}
          aria-label={t('choresTab.dayMenu.open', { chore: assignment.choreName })}
          style={{
            flexShrink: 0, width: 48, border: 'none', borderRadius: 12, background: 'var(--hs-bg-card)',
            color: 'var(--hs-text-faint)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
          }}
        >
          <MoreHorizontal size={20} aria-hidden />
        </button>
      )}
    </div>
    {stepsPanel}
    {noticeLine}
    </>
  );
}
