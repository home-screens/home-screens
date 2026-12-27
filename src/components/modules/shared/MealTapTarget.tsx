'use client';

import { lazy, Suspense, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { RecipeTapAction, SavedMeal } from '@/types/config';
import { useTranslate } from '@/i18n';
import { toISODate } from '@/lib/meal-constants';
import { mainDishMark, wallPlanDayOpen } from '@/lib/meal-plan-wall';
import { recipeTapOpens } from '@/lib/meal-recipe';
import { useRecipeLink } from '@/components/meals/useMealieLink';
import { useMealRecipeContext, type MealRecipeContextValue, type MealServingRef } from './MealRecipeContext';
import { WallButton } from './WallButton';

// Lazy so qrcode.react is only fetched/parsed after the first tap: most
// displays run with tapRecipeAction 'off' and never pay for it.
const RecipeOverlay = lazy(() =>
  import('./RecipeOverlay').then((m) => ({ default: m.RecipeOverlay })),
);
const RecipeCard = lazy(() =>
  import('./RecipeCard').then((m) => ({ default: m.RecipeCard })),
);

/**
 * How tapping a meal behaves in the current render context:
 * - 'off': inert (config disabled)
 * - 'qr': display kiosk, fullscreen QR overlay
 * - 'card': display kiosk, the recipe drawn on a card (RecipeCard)
 * - 'iframe': display kiosk, embedded recipe overlay
 * - 'link': editor preview, open the recipe in a new tab
 */
export type RecipeTapMode = RecipeTapAction | 'link';

/**
 * Maps the configured action to the render-context mode. ScreenRenderer
 * threads screenId/moduleId on real displays only; the editor preview gets
 * neither and falls back to opening recipes in a new tab.
 */
export function resolveRecipeTapMode(
  action: RecipeTapAction | undefined,
  screenId: string | undefined,
  moduleId: string | undefined,
): RecipeTapMode {
  const resolved = action ?? 'off';
  if (resolved === 'off') return 'off';
  return screenId && moduleId ? resolved : 'link';
}

interface MealTapTargetProps {
  meal: SavedMeal | null;
  mode: RecipeTapMode;
  /** The day and meal the dish is planned for, for the recipe card's badge and courses. */
  serving?: MealServingRef;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * The words of a typed meal planned at `serving` that a tap may change: it
 * has no recipe to open, so it is a target only where the wall may plan that
 * day. Null for anything else, a recipe included.
 */
function changeableTypedMeal(ctx: MealRecipeContextValue | null, serving: MealServingRef | undefined): string | null {
  if (!ctx?.wallPlan || !ctx.openTyped || !serving) return null;
  if (!wallPlanDayOpen(serving.date, toISODate(ctx.now), ctx.settings.weekStartDay)) return null;
  const mark = mainDishMark(ctx.plan.find((p) => p.date === serving.date && p.slot === serving.slot));
  return mark.startsWith('t:') ? mark.slice(2) : null;
}

/** A tappable meal looks like its plain row: no box of its own, only the arrow at the end. */
const ROW_RESET: CSSProperties = { border: 0, padding: 0, margin: 0, font: 'inherit', color: 'inherit', textAlign: 'inherit', cursor: 'pointer' };

function RowChevron() {
  return <ChevronRight size="1.1em" aria-hidden="true" data-testid="meal-chevron" style={{ opacity: 0.4, marginLeft: 'auto', flexShrink: 0, alignSelf: 'center' }} />;
}

/**
 * Wraps a meal's emoji+name cluster in all 9 meal-planner views. Always
 * renders exactly one container element so swapping div/button/anchor never
 * changes the layout: className/style pass through 1:1.
 */
export function MealTapTarget({ meal, mode, serving, className, style, children }: MealTapTargetProps) {
  const t = useTranslate('modules');
  const [overlay, setOverlay] = useState<'qr' | 'iframe' | 'card' | null>(null);
  const ctx = useMealRecipeContext();
  const openCard = ctx?.openCard;
  const typed = meal ? null : changeableTypedMeal(ctx, serving);
  // The card draws the recipe itself, so a saved meal with ingredients opens
  // one without a link; the code and the page need a link, and a meal without
  // one opens the card instead (`recipeTapOpens`).
  const opensAs = mode === 'off' || mode === 'link' ? null : recipeTapOpens(mode, meal);
  const opens = mode === 'link' ? !!meal?.recipeUrl : opensAs !== null;

  // Changing the menu is planning, not opening a recipe, so it does not ask what a tap on a recipe does.
  if (typed !== null && serving) {
    return (
      <WallButton
        row
        aria-label={t('meal-planner.typed.openAria', { name: typed })}
        onClick={() => ctx?.openTyped?.(serving)}
        className={className ? `bg-transparent ${className}` : 'bg-transparent'}
        style={{ ...ROW_RESET, ...style }}
      >
        {children}
        <RowChevron />
      </WallButton>
    );
  }

  if (mode === 'off' || !meal || !opens) {
    return (
      <div className={className} style={style}>
        {children}
      </div>
    );
  }

  if (mode === 'link') {
    return (
      <RecipeLink meal={meal} className={className} style={style}>
        {children}
      </RecipeLink>
    );
  }

  return (
    <>
      <WallButton
        row
        aria-label={t('meal-planner.openRecipeAria', { name: meal.name })}
        onClick={() => (opensAs === 'card' && openCard ? openCard(meal, serving) : setOverlay(opensAs))}
        // The ground as a class, so the row's pressed tint can show over it.
        className={className ? `bg-transparent ${className}` : 'bg-transparent'}
        style={{ ...ROW_RESET, ...style }}
      >
        {children}
        <RowChevron />
      </WallButton>
      {overlay === 'card' && (
        <Suspense fallback={null}>
          <RecipeCard meal={meal} at={serving} onClose={() => setOverlay(null)} />
        </Suspense>
      )}
      {(overlay === 'qr' || overlay === 'iframe') && (
        <Suspense fallback={null}>
          <RecipeOverlay meal={meal} variant={overlay} onClose={() => setOverlay(null)} />
        </Suspense>
      )}
    </>
  );
}

/**
 * Editor preview: the canvas wrapper sets pointer-events: none, so the anchor
 * opts back in; stopPropagation keeps the click from selecting the module
 * (drags need 5px of movement, so plain clicks are safe). A Mealie recipe
 * opens through the address this browser can reach Mealie at.
 */
function RecipeLink({ meal, className, style, children }: { meal: SavedMeal; className?: string; style?: CSSProperties; children: ReactNode }) {
  const recipeLink = useRecipeLink();
  return (
    <a
      href={recipeLink(meal)}
      target="_blank"
      rel="noopener noreferrer"
      className={className}
      style={{ ...style, pointerEvents: 'auto', cursor: 'pointer' }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  );
}
