'use client';

import { useEffect, useRef } from 'react';
import type { TodoList } from '@/types/todos';
import { useTranslate } from '@/i18n';
import { SECTION_HEADING, radioRingStyle, selectedPillStyle } from './remote-styles';

interface MealsSettingsExtrasSectionProps {
  /** The family's lists, in their own order. */
  lists: TodoList[];
  /** The list picked (`MealSettings.groceryExtrasListId`), or none. */
  listId: string | undefined;
  onChange: (listId: string | undefined) => void;
  /** The sheet was opened for this choice: bring it into view. */
  inView?: boolean;
}

/**
 * "Other things to buy": which of the family's lists joins the grocery list
 * (paper towels, dog food). The same choice Settings > Meals has on the
 * computer, saved with the sheet. A picked list that has since been deleted
 * reads as None.
 */
export default function MealsSettingsExtrasSection({ lists, listId, onChange, inView = false }: MealsSettingsExtrasSectionProps) {
  const t = useTranslate('remote');
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (inView) section.current?.scrollIntoView({ block: 'start' });
  }, [inView]);
  const picked = lists.some((l) => l.id === listId) ? listId : undefined;
  const options: Array<{ id: string | undefined; name: string; color?: string; left?: number }> = [
    { id: undefined, name: t('mealsSettings.extras.none') },
    ...lists.map((l) => ({ id: l.id, name: l.name, color: l.color, left: l.items.filter((it) => !it.completed).length })),
  ];
  return (
    <section ref={section} data-testid="meals-settings-extras" style={{ marginBottom: 24, scrollMarginTop: 12 }}>
      <h4 style={SECTION_HEADING}>{t('mealsSettings.extras.heading')}</h4>
      <p style={{ margin: '0 2px 10px', fontSize: 13, lineHeight: 1.4, color: 'var(--hs-text-muted)' }}>
        {t('mealsSettings.extras.description')}
      </p>
      <div role="radiogroup" aria-label={t('mealsSettings.extras.heading')}>
        {options.map((option) => {
          const on = option.id === picked;
          return (
            <button
              key={option.id ?? ''}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(option.id)}
              className="press-scale-sm"
              style={{
                display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 48, padding: '0 12px', marginBottom: 4,
                borderRadius: 10, ...selectedPillStyle(on, 'var(--hs-text-body)'), fontSize: 14, fontWeight: 500,
                textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer',
              }}
            >
              <span aria-hidden="true" style={radioRingStyle(on)} />
              {option.color && <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', background: option.color, flexShrink: 0 }} />}
              <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--hs-text-body)' }}>{option.name}</span>
              {option.left !== undefined && (
                <span style={{ flex: 'none', fontSize: 12, fontWeight: 400, color: 'var(--hs-text-faint)' }}>{t('mealsSettings.extras.left', { count: option.left })}</span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
