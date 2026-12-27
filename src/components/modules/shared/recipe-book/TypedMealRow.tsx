'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { chipsThatFit } from '@/lib/meal-recipe-book';
import { mixSafe } from '@/lib/color-mix-safe';
import { wallPressProps } from '../wallPress';
import { SECTION_LABEL, type Px } from './RecipeBookParts';

/** Meals planned without a recipe, as the recipe book offers them while it is open for one meal. */
export interface TypedMealPicks {
  /** Meals to offer, in order (`typedMealChoices`). */
  choices: readonly string[];
  onPick: (text: string) => void;
  /** Open the keyboard for something new. */
  onType: () => void;
  /** Words from the search box as they would go on the menu. */
  asMeal: (words: string) => string;
}

/** The gap between two buttons, in authored pixels. */
const GAP = 12;

/**
 * "Without a recipe": the remembered meals, as many as fit on one line, then
 * "Type a meal". One line and never a sideways scroll, since a sideways flick
 * on a wall changes screens; the ones that do not fit are the ones used
 * longest ago. The plus tells them from the filters above, which only change
 * what the book shows. `inline` puts the label at the line's start, for a
 * landscape wall where the row shares the filters' line.
 */
export function TypedMealRow({ picks, P, room, inline = false, disabled = false }: {
  picks: TypedMealPicks;
  P: Px;
  /** The width it may take, in this surface's pixels. */
  room: number;
  inline?: boolean;
  /** A change is on its way: the buttons wait. */
  disabled?: boolean;
}) {
  const t = useTranslate('modules');
  const { choices } = picks;
  const label = t('meal-planner.typed.label');
  const typeLabel = t('meal-planner.typed.type');
  const measureRef = useRef<HTMLDivElement>(null);
  const [widths, setWidths] = useState<{ key: string; label: number; choices: number[]; type: number } | null>(null);
  const measureKey = `${choices.join('|')}|${label}|${typeLabel}|${P(100)}|${inline}`;
  useLayoutEffect(() => {
    const el = measureRef.current;
    if (!el || widths?.key === measureKey) return;
    const all = Array.from(el.children, (k) => (k as HTMLElement).offsetWidth);
    setWidths({ key: measureKey, label: all[0], choices: all.slice(1, -1), type: all[all.length - 1] });
  }, [measureKey, widths?.key]);

  const gap = P(GAP);
  // One very long meal still leaves room for the button that types another.
  const longest = Math.max(P(200), room * (inline ? 0.3 : 0.5));
  const measured = widths?.key === measureKey ? widths : null;
  const lineRoom = room - (inline && measured ? measured.label + gap * 2 : 0);
  const shown = measured && room > 0
    ? chipsThatFit([...measured.choices.map((w) => Math.min(w, longest)), measured.type], lineRoom, gap, measured.type, 1).filter((i) => i < choices.length)
    : [];

  const chip: CSSProperties = {
    display: 'inline-flex', alignItems: 'center', gap: P(10), height: Math.max(44, P(inline ? 62 : 76)), boxSizing: 'border-box', flexShrink: 0,
    padding: `0 ${P(inline ? 20 : 22)}px 0 ${P(inline ? 16 : 18)}px`, borderRadius: P(22), border: `${Math.max(1, P(2))}px solid var(--fmp-border)`,
    background: 'var(--fmp-surface)', color: 'var(--fmp-text)', font: 'inherit', fontSize: P(inline ? 26 : 28), fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer',
  };
  const icon: CSSProperties = { flexShrink: 0, color: mixSafe('color-mix(in srgb, var(--fmp-accent) 70%, var(--fmp-text))') };
  const choice = (text: string): ReactNode => (
    <>
      <Plus size={P(26)} strokeWidth={2.6} aria-hidden="true" style={icon} />
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</span>
    </>
  );
  const typeChip: CSSProperties = { ...chip, background: 'transparent', borderStyle: 'dashed', color: 'var(--fmp-text-2)' };
  const typeBody = <><Pencil size={P(24)} strokeWidth={2.2} aria-hidden="true" style={icon} />{typeLabel}</>;
  const labelStyle: CSSProperties = { ...SECTION_LABEL, fontSize: P(inline ? 21 : 23), whiteSpace: 'nowrap', color: 'var(--fmp-text-2)' };

  return (
    <div data-testid="typed-meal-row" role="group" aria-label={label} style={{ position: 'relative', opacity: disabled ? 0.5 : 1, ...(inline ? { display: 'flex', alignItems: 'center', gap: gap * 2 } : {}) }}>
      <div style={{ ...labelStyle, ...(inline ? { flexShrink: 0 } : { marginBottom: P(14) }) }}>{label}</div>
      <div style={{ display: 'flex', gap, minWidth: 0 }}>
        {shown.map((i) => (
          <button
            key={choices[i]}
            type="button"
            {...wallPressProps}
            data-testid="typed-meal-choice"
            disabled={disabled}
            onClick={() => picks.onPick(choices[i])}
            style={{ ...chip, maxWidth: longest }}
          >
            {choice(choices[i])}
          </button>
        ))}
        <button type="button" {...wallPressProps} data-testid="typed-meal-type" disabled={disabled} onClick={picks.onType} style={typeChip}>
          {typeBody}
        </button>
      </div>
      {/* Everything on one line, measured once, in a clipped box of no size (see `RecipeBookChips`). */}
      <div aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0, width: 0, height: 0, overflow: 'hidden' }}>
        <div ref={measureRef} inert style={{ visibility: 'hidden', display: 'flex', width: 'max-content', whiteSpace: 'nowrap', pointerEvents: 'none' }}>
          <div style={{ ...labelStyle, flexShrink: 0 }}>{label}</div>
          {choices.map((text) => <span key={text} style={chip}>{choice(text)}</span>)}
          <span style={typeChip}>{typeBody}</span>
        </div>
      </div>
    </div>
  );
}

/**
 * The words in the search box, offered as a meal of their own: "Put
 * “Leftovers” on the menu". `lit` when no recipe matched them, and it is the
 * likely answer rather than one more choice under the recipes.
 */
export function TypedMealOffer({ text, lit, P, disabled, onPick }: { text: string; lit: boolean; P: Px; disabled: boolean; onPick: (text: string) => void }) {
  const t = useTranslate('modules');
  return (
    <button
      type="button"
      {...wallPressProps}
      data-testid="typed-meal-offer"
      data-lit={lit ? '' : undefined}
      disabled={disabled}
      onClick={() => onPick(text)}
      style={{
        display: 'flex', alignItems: 'center', gap: P(24), width: '100%', minHeight: P(124), padding: `${P(18)}px ${P(28)}px`, borderRadius: P(26), boxSizing: 'border-box',
        background: lit ? mixSafe('color-mix(in srgb, var(--fmp-accent) 16%, var(--fmp-surface))') : 'var(--fmp-surface)',
        border: `${Math.max(1, P(2))}px solid ${lit ? 'var(--fmp-accent)' : 'var(--fmp-border)'}`,
        color: 'var(--fmp-text)', font: 'inherit', textAlign: 'left', cursor: 'pointer', opacity: disabled ? 0.5 : 1,
      }}
    >
      <span aria-hidden="true" style={{
        width: P(72), height: P(72), borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'var(--fmp-accent)', color: 'var(--fmp-on-accent, #fff)',
      }}>
        <Plus size={P(38)} strokeWidth={2.8} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: P(33), fontWeight: 700, lineHeight: 1.2, overflowWrap: 'anywhere' }}>{t('meal-planner.typed.offer', { text })}</span>
        <span style={{ display: 'block', fontSize: P(25), color: 'var(--fmp-text-2)' }}>{t('meal-planner.typed.offerHint')}</span>
      </span>
    </button>
  );
}
