'use client';

import type { CSSProperties } from 'react';
import { TEXT_OPACITY } from '@/lib/constants';
import { mixSafe } from '@/lib/color-mix-safe';
import { SLOT_META, getMealSlotLabelKey } from '@/lib/meal-constants';
import { getMealCourseLabelKey } from '@/lib/meal-courses';
import type { ResolvedWeekMeal } from '@/lib/meal-week-meals';
import { useTranslate } from '@/i18n';
import MealPicture, { mealHasPicture } from '@/components/meals/MealPicture';
import { MealTapTarget, type RecipeTapMode } from './MealTapTarget';

/** "Any day this week", or "Any day that week" for a week the arrows stepped to. */
function useWeekMealsHeading(thisWeek: boolean): string {
  const t = useTranslate('modules');
  return t(thisWeek ? 'meal-planner.anyDayThisWeek' : 'meal-planner.anyDayThatWeek');
}

/** Which meal a week meal is for, in words: "Dinner", or "Side" for a course. */
function useWeekMealKind(): (meal: ResolvedWeekMeal) => string {
  const t = useTranslate('modules');
  return (meal) => t(meal.kind === 'main' ? getMealSlotLabelKey(meal.slot) : getMealCourseLabelKey(meal.kind));
}

interface WeekMealsLineProps {
  /** The week meals to list (`weekMealsFor`); nothing is drawn for none. */
  meals: readonly ResolvedWeekMeal[];
  /** The week listed holds today; another week says "that week". */
  thisWeek: boolean;
  recipeTapMode: RecipeTapMode;
  style?: CSSProperties;
}

/**
 * The meals Mealie has planned for a week with no day chosen, as one quiet
 * line on a meal card: a small heading and the names, two lines at most.
 * Never a day's meal: no time, no "now", no rating. A name opens its recipe
 * as a day's meal does.
 */
export function WeekMealsLine({ meals, thisWeek, recipeTapMode, style }: WeekMealsLineProps) {
  const heading = useWeekMealsHeading(thisWeek);
  if (meals.length === 0) return null;
  return (
    <div data-testid="week-meals" style={{ flexShrink: 0, minWidth: 0, ...style }}>
      <div
        className="uppercase tracking-[0.15em] font-semibold"
        style={{ fontSize: '0.5em', opacity: TEXT_OPACITY.secondary }}
      >
        {heading}
      </div>
      <div
        style={{
          display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: '0.9em',
          fontSize: '0.72em', lineHeight: 1.35, maxHeight: '2.7em', overflow: 'hidden',
          opacity: TEXT_OPACITY.heading,
        }}
      >
        {meals.map((m, i) => (
          <span key={m.key} className="inline-flex items-baseline min-w-0" style={{ maxWidth: '100%', gap: '0.9em' }}>
            {/* A dot between names, so two typed meals do not read as one. */}
            {i > 0 && <span aria-hidden="true" style={{ opacity: TEXT_OPACITY.dim }}>&middot;</span>}
            <MealTapTarget
              meal={m.meal}
              mode={recipeTapMode}
              className="inline-flex items-baseline min-w-0"
              style={{ gap: '0.2em', maxWidth: '100%' }}
            >
              <span data-testid="week-meal" className="truncate">{m.name}</span>
            </MealTapTarget>
          </span>
        ))}
      </div>
    </div>
  );
}

interface WeekMealsBandProps extends Omit<WeekMealsLineProps, 'style'> {
  /** Authored canvas pixels in the module's scale (`px(s, n)`). */
  P: (n: number) => number;
  showEmoji: boolean;
}

/**
 * The same meals on the full-screen week: a band above the days, a small
 * card for each with its picture, its name and which meal it is. No plus:
 * the day is chosen in Mealie.
 */
export function WeekMealsBand({ meals, thisWeek, recipeTapMode, P, showEmoji }: WeekMealsBandProps) {
  const heading = useWeekMealsHeading(thisWeek);
  const kindOf = useWeekMealKind();
  if (meals.length === 0) return null;
  const picture = P(44);
  return (
    <div
      data-testid="week-meals"
      style={{
        flexShrink: 0, marginBottom: P(10), padding: `${P(12)}px ${P(12)}px ${P(14)}px`,
        borderRadius: P(16), border: '1px solid var(--fmp-border-sub)', background: mixSafe('color-mix(in srgb, var(--fmp-text) 3%, transparent)'),
      }}
    >
      <div style={{ fontSize: P(21), fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--fmp-text-2)', margin: `0 ${P(4)}px ${P(10)}px` }}>
        {heading}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: P(10) }}>
        {meals.map((m) => {
          const color = SLOT_META[m.slot].color;
          return (
            <div
              key={m.key}
              style={{
                // Three to a row on a portrait wall; a longer list wraps.
                flex: `1 1 ${P(280)}px`, minWidth: 0, maxWidth: '100%',
                background: 'var(--fmp-surface)', borderRadius: P(12),
                borderTop: `${P(4)}px solid ${color}`,
                borderRight: '1px solid var(--fmp-border-sub)',
                borderBottom: '1px solid var(--fmp-border-sub)',
                borderLeft: '1px solid var(--fmp-border-sub)',
                boxShadow: 'var(--fmp-card-shadow)',
                padding: `${P(10)}px ${P(14)}px`, display: 'flex',
              }}
            >
              <MealTapTarget
                meal={m.meal}
                mode={recipeTapMode}
                style={{ display: 'flex', alignItems: 'center', gap: P(12), flex: 1, minWidth: 0 }}
              >
                {showEmoji && mealHasPicture(m.meal) && (
                  <MealPicture
                    meal={m.meal}
                    photoSize={`${picture}px`}
                    emojiStyle={{ fontSize: picture * 0.78, lineHeight: 1, flexShrink: 0, width: picture, textAlign: 'center' }}
                  />
                )}
                <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: P(2) }}>
                  <span
                    data-testid="week-meal"
                    style={{ fontSize: P(26), fontWeight: 600, lineHeight: 1.15, color: 'var(--fmp-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {m.name}
                  </span>
                  <span style={{ fontSize: P(17), fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color }}>
                    {kindOf(m)}
                  </span>
                </span>
              </MealTapTarget>
            </div>
          );
        })}
      </div>
    </div>
  );
}
