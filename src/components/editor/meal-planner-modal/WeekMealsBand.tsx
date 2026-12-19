'use client';

import { getMealSlotLabelKey } from '@/lib/meal-constants';
import { getMealCourseLabelKey } from '@/lib/meal-courses';
import type { ResolvedWeekMeal } from '@/lib/meal-week-meals';
import { useRecipeLink } from '@/components/meals/useMealieLink';
import { useTranslate } from '@/i18n';
import DishPicture from './DishPicture';

interface WeekMealsBandProps {
  /** The week meals for the week shown (`weekMealsFor`); nothing is drawn for none. */
  meals: readonly ResolvedWeekMeal[];
  /** The week shown holds today; another week says "that week". */
  thisWeek: boolean;
}

/**
 * The meals Mealie has planned for the week with no day chosen, as a band
 * above the planner's days. To read and to open the recipe only: the planner
 * never moves, changes or removes one. The day is chosen in Mealie, and the
 * band says so.
 */
export default function WeekMealsBand({ meals, thisWeek }: WeekMealsBandProps) {
  const tCore = useTranslate('core');
  const tModules = useTranslate('modules');
  const recipeLink = useRecipeLink();
  if (meals.length === 0) return null;
  const chip = 'inline-flex items-center gap-2 max-w-full rounded-md border border-hs-border-strong bg-hs-card px-2 py-1';
  return (
    <section data-testid="planner-week-meals" className="mx-5 mt-3 rounded-lg border border-hs-border-strong px-3 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-hs-text-muted">
          {tModules(thisWeek ? 'meal-planner.anyDayThisWeek' : 'meal-planner.anyDayThatWeek')}
        </h3>
        <p className="text-[11px] text-hs-text-faint">{tCore('mealie.pickDayHint')}</p>
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-1.5">
        {meals.map((m) => {
          const href = m.meal ? recipeLink(m.meal) : '';
          const body = (
            <>
              <DishPicture meal={m.meal} size={20} typed="pencil" />
              <span className="min-w-0 truncate text-sm text-hs-text-body">{m.name}</span>
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-hs-text-faint">
                {tModules(m.kind === 'main' ? getMealSlotLabelKey(m.slot) : getMealCourseLabelKey(m.kind))}
              </span>
            </>
          );
          return (
            <li key={m.key} data-testid="planner-week-meal" className="min-w-0 max-w-full">
              {href ? (
                <a href={href} target="_blank" rel="noopener noreferrer" className={`${chip} hover:bg-hs-hover transition-colors`}>
                  {body}
                </a>
              ) : (
                <span className={chip}>{body}</span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
