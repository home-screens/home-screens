'use client';

import { ChevronRight } from 'lucide-react';
import { SLOT_META, getMealSlotLabelKey } from '@/lib/meal-constants';
import { getMealCourseLabelKey } from '@/lib/meal-courses';
import type { ResolvedWeekMeal } from '@/lib/meal-week-meals';
import { useRecipeLink } from '@/components/meals/useMealieLink';
import { useTranslate } from '@/i18n';
import MealThumb from './MealThumb';

interface MealsWeekMealsProps {
  /** The week meals for the week shown (`weekMealsFor`); nothing is drawn for none. */
  meals: readonly ResolvedWeekMeal[];
  /** The week shown holds today; another week says "that week". */
  thisWeek: boolean;
}

/**
 * The meals Mealie has planned for the week with no day chosen, above the
 * days on Week and Plan. To read and to open the recipe only: the phone never
 * moves, changes or removes one, so nothing it saves can touch them. The day
 * is chosen in Mealie, and the card says so.
 */
export default function MealsWeekMeals({ meals, thisWeek }: MealsWeekMealsProps) {
  const t = useTranslate('remote');
  const tModules = useTranslate('modules');
  const tCore = useTranslate('core');
  const recipeLink = useRecipeLink();
  if (meals.length === 0) return null;
  return (
    <section
      data-testid="meals-week-meals"
      style={{
        marginBottom: 16,
        padding: '10px 12px 8px',
        borderRadius: 12,
        border: '1px solid var(--hs-border)',
        background: 'var(--hs-bg-card)',
      }}
    >
      <h3 style={{ margin: '0 0 4px', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--hs-text-muted)' }}>
        {t(thisWeek ? 'mealsTab.weekMeals.thisWeek' : 'mealsTab.weekMeals.thatWeek')}
      </h3>
      {meals.map((m, i) => {
        const href = m.meal ? recipeLink(m.meal) : '';
        const kind = tModules(m.kind === 'main' ? getMealSlotLabelKey(m.slot) : getMealCourseLabelKey(m.kind));
        const row = (
          <>
            <MealThumb meal={m.meal} size={32} radius={8} emojiSize={20} />
            <span style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: 600, color: 'var(--hs-text-primary)', overflowWrap: 'anywhere' }}>
              {m.name}
            </span>
            <span style={{ flex: 'none', fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: SLOT_META[m.slot].color }}>
              {kind}
            </span>
            {href && <ChevronRight size={16} aria-hidden style={{ flex: 'none', color: 'var(--hs-text-faint)' }} />}
          </>
        );
        const style = {
          display: 'flex', alignItems: 'center', gap: 10, minHeight: 48, padding: '6px 0',
          borderTop: i === 0 ? undefined : '1px solid var(--hs-border)',
          textDecoration: 'none',
        } as const;
        return href ? (
          <a key={m.key} data-testid="meals-week-meal" href={href} target="_blank" rel="noopener noreferrer" className="press-scale" style={style}>
            {row}
          </a>
        ) : (
          <div key={m.key} data-testid="meals-week-meal" style={style}>{row}</div>
        );
      })}
      <p style={{ margin: '4px 0 2px', fontSize: 12, color: 'var(--hs-text-faint)' }}>{tCore('mealie.pickDayHint')}</p>
    </section>
  );
}
