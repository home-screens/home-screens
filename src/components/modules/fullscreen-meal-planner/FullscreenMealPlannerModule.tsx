'use client';

import { useMemo, useRef } from 'react';
import { useFullscreenDims } from '@/hooks/useFullscreenDims';
import { useRotation } from '@/components/display/rotation-context';
import { useFitScale, FIT_FACTOR_ATTR, FIT_MIN_FACTOR, FIT_SETTLED_ATTR } from '@/hooks/useFitScale';
import { getThemeTokens, getTypoMultiplier, getDensityMultiplier, buildThemeCSSVars, resolveFullscreenAccent, resolveFullscreenOnAccent } from '@/lib/fullscreen-themes';
import type { ResolvedCourse } from '@/lib/meal-courses';
import { mealPhotoSrc } from '@/components/meals/MealPicture';
import { useAuthImageState } from '@/components/display/useAuthImage';
import MealPhotoBackdrop from './MealPhotoBackdrop';
import type { FullscreenMealPlannerConfig, SavedMeal } from '@/types/config';
import type { ModuleStyle } from '@/types/config';
import { DEFAULT_ACCENT_COLOR, resolveMealWithEntry, getNextPlannedMeal, currentMealSlot, mealDayLead, fromISODate, planHasDrawnMeal, toISODate } from '@/lib/meal-constants';
import FamilyEmptyState from '../FamilyEmptyState';
import { ModuleLoadingState } from '../ModuleStates';
import { fullscreenStateStyle } from '../shared/FullscreenStateShell';
import { FullscreenStateContext } from '../shared/fullscreen-state-context';
import { mealLookAhead } from '@/lib/look-ahead';
import { EMPTY_STATE_PX, footPadding, px, type MealPlannerViewProps } from './meal-planner-utils';
import WeekView from './WeekView';
import TodayView from './TodayView';
import MenuBoardView from './MenuBoardView';
import NextMealView from './NextMealView';
import RecipeView from './RecipeView';
import GroceryView from './GroceryView';
import RecipeBookView from './RecipeBookView';
import { MealRecipeScope } from '../shared/MealRecipeScope';
import { useMealWeek, useWallMeals } from '../shared/useWallMeals';
import { MealVotesScope } from '@/components/meals/meal-votes';
import { useLookAhead } from '../shared/useLookAhead';
import { useWallRecipeBook } from '../shared/recipe-book/useWallRecipeBook';
import { recipeBookSource } from '@/lib/meal-recipe-book';
import { UI_SANS_STACK } from '@/lib/font-registry';
import { useTranslate } from '@/i18n';
import { heldPulseKeyframes } from '@/lib/held-pulse';
import { mealieTitleKey, mealieWords } from '../shared/mealie-problem';

// The now dot's blink, redrawn 12 times a second rather than on every refresh.
const NOW_DOT_PULSE_KEYFRAMES = heldPulseKeyframes('fmpPulse', { rest: 1, peak: 0.3, periodMs: 2000 });

interface FullscreenMealPlannerModuleProps {
  config: FullscreenMealPlannerConfig;
  style: ModuleStyle;
  timezone?: string;
  fullscreenTheme?: string;
  screenId?: string;
  moduleId?: string;
}

export default function FullscreenMealPlannerModule({
  config,
  style,
  timezone,
  fullscreenTheme,
  screenId,
  moduleId,
}: FullscreenMealPlannerModuleProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const view = config.view ?? 'week';
  // ── Data fetching ──
  const {
    data, error, now, todayISO, nowMinutes, settings, timeFormat, savedMeals, fullPlan, plan,
    mealie, grocery, interactive, recipeTapMode, recipeContext, familyRatings, weekMeals,
  } = useWallMeals({ moduleType: 'fullscreen-meal-planner', view, timezone, theme: config.theme ?? fullscreenTheme, config, screenId, moduleId });
  // The Week view steps a week at a time on a touch wall and draws the week
  // stepped to; today's meal and every other view stay on this week.
  const look = useLookAhead({ step: mealLookAhead(view, mealie.state !== 'local'), enabled: interactive, today: fromISODate(todayISO) });
  const shownWeek = useMealWeek(fullPlan, toISODate(look.anchor), settings.weekStartDay);
  // The recipe book is Mealie's recipes whenever Mealie is connected, else the saved meals with a recipe.
  const book = useWallRecipeBook({
    source: recipeBookSource(data?.mealieConnected ?? false),
    savedMeals,
    enabled: view === 'recipes' && data !== null,
  });

  // ── Scale system ──
  const { containerRef, dims } = useFullscreenDims();
  const rotation = useRotation();
  const dotsWidth = rotation?.dotsWidth ?? 0;

  // ── Theme ──
  const theme = getThemeTokens(config.theme ?? fullscreenTheme);

  const bu = Math.min(dims.w, dims.h) / 100;
  const typoMul = getTypoMultiplier(config.typographySize ?? 'medium');
  const densityMul = getDensityMultiplier(config.density ?? 'cozy');
  const d = densityMul;
  const landscape = dims.w > dims.h;

  const slots = settings.enabledSlots;
  // The card's rule for a plan with nothing in it (`planHasDrawnMeal`). Week
  // says so per week, and the recipe, grocery and recipe book views draw
  // their own; the rest show the card's empty state.
  const planEmpty = (view === 'today' || view === 'next-meal' || view === 'menu-board')
    && data !== null && !planHasDrawnMeal(fullPlan, slots, savedMeals);
  const defaultTimes = settings.defaultSlotTimes;

  // Today's meal being served now, by its serving time (`currentMealSlot`).
  const activeSlot = currentMealSlot(todayISO, nowMinutes, slots, plan, savedMeals, defaultTimes);
  // The next meal, worked out once for the Next meal view, its fit and its photo.
  const next = useMemo(
    () => (view === 'next-meal' ? getNextPlannedMeal(todayISO, nowMinutes, fullPlan, savedMeals, slots, defaultTimes) : null),
    [view, todayISO, nowMinutes, fullPlan, savedMeals, slots, defaultTimes],
  );

  // The today, menu-board and next-meal views are authored to fill a 1080
  // canvas at `medium` (see `px` in meal-planner-utils). A larger
  // typographySize, a long dish name or a five-course day can push them past
  // the canvas, so the rendered stack is measured and shrunk to fit: the
  // same loop fullscreen weather uses. The week view is measured too: its
  // seven day rows are a fixed stack, and on a landscape wall (1080 high)
  // they ran past the bottom, with Saturday off the screen and no way to
  // scroll a wall to it.
  //
  // Deps are content *shape*, not array identities: the number of meals the
  // view draws and how much text they carry. A refetch that returns the same
  // plan must not restart the bisection.
  const { mealCount, textLength } = useMemo(() => {
    let count = 0;
    let length = 0;
    // A meal typed straight into the day draws text like any other, so it has
    // to be counted here or the fit is measured against a slot the view does
    // not actually consider empty.
    // A meal's courses are lines of their own in the views that list them,
    // so a dessert added to tonight has to be able to shrink the view.
    const tally = (name: string | null, meal: SavedMeal | null, courses: ResolvedCourse[] = [], notes: readonly string[] = []) => {
      if (!name) return;
      count += 1 + courses.length;
      length += name.length + notes.join('').length + (meal?.tags?.join('').length ?? 0)
        + courses.reduce((n, c) => n + c.name.length, 0);
    };
    if (view === 'recipe' || view === 'grocery' || view === 'recipes') {
      // These fit, page or scroll themselves inside the box; they never overflow the stack.
    } else if (view === 'week') {
      for (const entry of shownWeek.plan) {
        const { meal, name, courses, notes } = resolveMealWithEntry(entry.date, entry.slot, shownWeek.plan, savedMeals);
        tally(name, meal, courses, notes);
      }
    } else if (view === 'next-meal') {
      tally(next?.name ?? null, next?.meal ?? null, next?.courses, next?.notes);
    } else if (view === 'today') {
      // Late in the evening Today shows tomorrow (`mealDayLead`).
      const day = mealDayLead(todayISO, nowMinutes, slots, fullPlan, savedMeals, defaultTimes)?.date ?? todayISO;
      for (const slot of slots) {
        const { meal, name, courses, notes } = resolveMealWithEntry(day, slot, fullPlan, savedMeals);
        tally(name, meal, courses, notes);
      }
    } else {
      for (const slot of slots) {
        const { meal, name, courses, notes } = resolveMealWithEntry(todayISO, slot, plan, savedMeals);
        tally(name, meal, courses, notes);
      }
    }
    return { mealCount: count, textLength: length };
  }, [view, todayISO, nowMinutes, fullPlan, plan, shownWeek, savedMeals, slots, defaultTimes, next]);

  // Next meal over the dish's photo: the backdrop and the light text only
  // once the photo is in, never light text on the theme's own background.
  const showEmoji = config.showEmoji ?? true;
  const backdrop = useAuthImageState(mealPhotoSrc(showEmoji ? next?.meal ?? null : null, 'full'));
  const backdropUrl = backdrop.status === 'ready' ? backdrop.url : undefined;

  // A recipe's first vote adds its stars row; refit for that, not for each change of score.
  const ratingLayout = useMemo(
    () => (config.showFamilyRatings === false ? '' : [...new Set(familyRatings.map((vote) => vote.mealId))].sort().join('|')),
    [config.showFamilyRatings, familyRatings],
  );
  const stackRef = useRef<HTMLDivElement>(null);
  const { factor: fit, settled: fitSettled } = useFitScale(stackRef, [
    view, config.typographySize, config.density, dims.w, dims.h,
    config.showEmoji, config.showPrepTime, config.showTags, config.showDifficulty, config.showTitle, config.showFamilyRatings,
    slots.length, mealCount, textLength, ratingLayout,
    // Another week has its own meals, and the heading changes with it.
    shownWeek.weekDates[0],
    // The backdrop takes the big picture out of the stack, which frees room.
    !!backdropUrl,
    // The dots take room from the foot of a view (`footPad`).
    dotsWidth,
    // The stack is only drawn once the plan is in. A day with nothing planned
    // changes none of the counts above, so without this the fit never ran on it.
    data !== null,
  ], view !== 'recipes'); // The recipe book scrolls; shrinking it to fit would only make it unreadable.
  const s = bu * typoMul * fit;

  const pad = s * 2 * d;
  const headerFont = "var(--font-dm-serif), 'DM Serif Display', Georgia, serif";
  // Not the bare family name: `'Inter'` only matched because next/font happens
  // to name the face `inter` and CSS family matching is case-insensitive. If
  // that generated name ever changes this silently falls through to the
  // generic, which a Pi resolves to an emoji font.
  const bodyFont = UI_SANS_STACK;

  // ── CSS custom properties ──
  // Empty accentColor follows the theme's own accent (see the registry default).
  const accent = resolveFullscreenAccent(config.accentColor, theme, DEFAULT_ACCENT_COLOR);
  const cssVars = {
    ...buildThemeCSSVars('fmp', theme),
    '--fmp-accent': accent,
    // Text on an accent fill (the recipe's Next step): dark on a light accent.
    '--fmp-on-accent': resolveFullscreenOnAccent(config.accentColor, theme, DEFAULT_ACCENT_COLOR),
  } as React.CSSProperties;

  // ── View props ──
  const viewProps: MealPlannerViewProps = {
    config, settings, timeFormat, savedMeals, plan, now, slots, activeSlot,
    bu, s, pad,
    showEmoji,
    showPrepTime: config.showPrepTime ?? true,
    showTags: config.showTags ?? true,
    showDifficulty: config.showDifficulty ?? false,
    showTitle: config.showTitle !== false,
    headerFont, bodyFont,
    recipeTapMode,
    landscape,
    photoBackdrop: !!backdropUrl,
    interactive,
    fitFloored: fitSettled && fit <= FIT_MIN_FACTOR,
    footPad: (own, corners) => footPadding(own, dims.w, dotsWidth, corners, rotation?.dotsClear),
  };

  return (
    <div
      ref={containerRef}
      className="fmp-root"
      style={{
        width: '100%',
        height: '100%',
        fontFamily: bodyFont,
        overflow: 'hidden',
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        colorScheme: theme.isDark ? 'dark' : 'light',
        ...cssVars,
      } as React.CSSProperties}
      // While stepped to another week, a touch means someone is reading it: the minute starts again.
      {...look.rootProps}
    >
      <style>{`
        .fmp-root {
          background-color: var(--fmp-bg);
          background-image: var(--fmp-bg-image);
          color: var(--fmp-text);
        }
        ${NOW_DOT_PULSE_KEYFRAMES}
        .fmp-now-dot {
          animation: fmpPulse 2s linear infinite;
        }
      `}</style>

      {backdropUrl && data !== null && <MealPhotoBackdrop url={backdropUrl} />}
      {/* Around the empty state too: taking the last planned meal off must not take the sheet that did it, and its Undo, along. */}
      <MealVotesScope votes={familyRatings}>
      <MealRecipeScope value={recipeContext}>
      {mealie.state === 'unreachable' && view !== 'grocery' && view !== 'recipes' ? (
        // The plan is in Mealie and Mealie never answered: say so rather than
        // "nothing planned", which would be wrong.
        <div data-testid="fmp-mealie-unreachable" style={{ flex: 1, display: 'flex', color: 'var(--fmp-text-2)' }}>
          <FamilyEmptyState
            icon={<>&#127869;</>}
            title={tCore(mealieTitleKey(mealieWords(mealie.problem)))}
            hint={t(`meal-planner.${mealieWords(mealie.problem)}Hint`)}
            fontSize={px(s, EMPTY_STATE_PX)}
          />
        </div>
      ) : data === null ? (
        // Until the first answer the plan is unknown, not empty: the views
        // would say "No meals planned" on every load of a slow Pi.
        <div style={{ flex: 1, minHeight: 0 }}>
          <FullscreenStateContext.Provider value>
            <ModuleLoadingState style={fullscreenStateStyle(style, theme, dims)} message={t('meal-planner.loading')} error={error} />
          </FullscreenStateContext.Provider>
        </div>
      ) : planEmpty ? (
        // Nothing planned anywhere: the card's words and the phone's address,
        // not a bare line.
        <div data-testid="fmp-plan-empty" style={{ flex: 1, display: 'flex', color: 'var(--fmp-text-2)' }}>
          <FamilyEmptyState
            icon={<>&#127869;</>}
            title={t('meal-planner.noMealsPlannedYet')}
            hint={t('meal-planner.planFromPhoneHint')}
            fontSize={px(s, EMPTY_STATE_PX)}
          />
        </div>
      ) : (
        <div
          ref={stackRef}
          data-testid="fmp-stack"
          // The fit loop measures this element and needs to know which factor
          // the layout it is reading belongs to. See useFitScale.
          {...{ [FIT_FACTOR_ATTR]: String(fit), [FIT_SETTLED_ATTR]: String(fitSettled) }}
          style={{
            flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column',
            // The fit loop reads scrollHeight against this box, so the box must
            // be the content area and the content must be allowed to exceed it
            // while measuring.
            overflow: 'hidden',
            // Above the photo backdrop, which is positioned in the root.
            position: 'relative',
          }}
        >
          {view === 'week' && <WeekView {...viewProps} plan={shownWeek.plan} weekDates={shownWeek.weekDates} weekMeals={weekMeals} look={look} />}
          {/* The whole plan: late in the evening Today shows tomorrow, which
              can be in next week. */}
          {view === 'today' && <TodayView {...viewProps} plan={fullPlan} />}
          {view === 'menu-board' && <MenuBoardView {...viewProps} />}
          {view === 'next-meal' && <NextMealView {...viewProps} next={next} />}
          {/* Like Next meal, the whole plan: late in the evening it is tomorrow's. */}
          {view === 'recipe' && <RecipeView {...viewProps} plan={fullPlan} />}
          {view === 'grocery' && <GroceryView {...viewProps} grocery={grocery} tappable={interactive} accent={accent} theme={theme} />}
          {view === 'recipes' && <RecipeBookView {...viewProps} book={book} />}
        </div>
      )}
      </MealRecipeScope>
      </MealVotesScope>
    </div>
  );
}
