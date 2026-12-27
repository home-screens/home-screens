'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { TYPED_MEAL_STARTER_KEYS, typedMealChoices, type TypedMealMemory } from '@/lib/typed-meals';
import { REMOTE_ACCENT_INK, SECTION_HEADING } from './remote-styles';

/**
 * The meals the family plans without a recipe, one tap each, under the
 * picker's filters (`typed-meals.ts`). Edit turns each into a tap that takes
 * it off the list, for a misspelling or something nobody will have again:
 * the one place in the household that does. Meals already planned stay.
 */
export default function TypedMealChips({ memory, onPick, onForget }: {
  memory: TypedMealMemory | undefined;
  onPick: (text: string) => void;
  onForget: (text: string) => void;
}) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const tModules = useTranslate('modules');
  const [editing, setEditing] = useState(false);
  const choices = typedMealChoices(memory, TYPED_MEAL_STARTER_KEYS.map((key) => tModules(key)));
  if (choices.length === 0) return null;
  const label = tModules('meal-planner.typed.label');
  return (
    <div role="group" aria-label={label} data-testid="typed-meal-chips" style={{ paddingBottom: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ ...SECTION_HEADING, margin: 0 }}>{label}</span>
        <button
          type="button"
          onClick={() => setEditing((on) => !on)}
          aria-pressed={editing}
          data-testid="typed-meal-edit"
          className="press-scale-sm"
          style={{
            minHeight: 44, minWidth: 44, padding: '0 0 0 12px', border: 'none', background: 'transparent', cursor: 'pointer',
            fontFamily: 'inherit', fontSize: 13, fontWeight: 600, textAlign: 'right', color: REMOTE_ACCENT_INK,
          }}
        >
          {tCore(editing ? 'actions.done' : 'actions.edit')}
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', scrollbarWidth: 'none', margin: '0 -16px', padding: '0 16px' }}>
        {choices.map((text) => (
          <button
            key={text}
            type="button"
            onClick={() => (editing ? onForget(text) : onPick(text))}
            aria-label={editing ? t('mealPicker.forgetAria', { name: text }) : undefined}
            data-testid="typed-meal-chip"
            className="press-scale-sm"
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none', minHeight: 44, maxWidth: '75%', padding: '0 14px',
              borderRadius: 11, border: '1px solid var(--hs-border-strong)', background: 'var(--hs-bg-panel)', color: 'var(--hs-text-primary)',
              fontFamily: 'inherit', fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer',
            }}
          >
            {!editing && <Plus size={14} strokeWidth={2.4} aria-hidden style={{ color: 'var(--hs-text-muted)', flex: 'none' }} />}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{text}</span>
            {editing && <X size={14} strokeWidth={2.4} aria-hidden style={{ color: 'var(--hs-text-muted)', flex: 'none' }} />}
          </button>
        ))}
      </div>
    </div>
  );
}
