'use client';

import { useMemo, type ReactNode } from 'react';
import type { MealPlannerConfig, ModuleStyle } from '@/types/config';
import { DEFAULT_ACCENT_COLOR, fromISODate, planHasDrawnMeal, toISODate, weekPlannedSlots } from '@/lib/meal-constants';
import { mealLookAhead } from '@/lib/look-ahead';
import { formatDayRange, useFormattingLocale, useTranslate } from '@/i18n';
import ModuleWrapper from '../ModuleWrapper';
import FamilyEmptyState from '../FamilyEmptyState';
import { ModuleLoadingState } from '../ModuleStates';
import { WeekView } from './WeekView';
import { TodayView } from './TodayView';
import { NextMealView } from './NextMealView';
import { CompactView } from './CompactView';
import { ListView } from './ListView';
import { GroceryView } from './GroceryView';
import { RecipesView } from './RecipesView';
import { mealieTitleKey, mealieWords } from '../shared/mealie-problem';
import { MealRecipeContext } from '../shared/MealRecipeContext';
import { wallPlanDayOpen } from '@/lib/meal-plan-wall';
import { MealRecipeScope } from '../shared/MealRecipeScope';
import { useMealWeek, useWallMeals } from '../shared/useWallMeals';
import { WallRateDinnerButton } from '../shared/MealRatingWall';
import { MealVotesScope } from '@/components/meals/meal-votes';
import { useLookAhead } from '../shared/useLookAhead';
import { LookAheadBar, useLookAheadWords } from '../shared/LookAhead';
import { useWallRecipeBook } from '../shared/recipe-book/useWallRecipeBook';
import { recipeBookSource } from '@/lib/meal-recipe-book';
import { weekMealsFor } from '@/lib/meal-week-meals';
import { WeekMealsLine } from '../shared/WeekMealsLine';
import { useLineGivesWay } from './useLineGivesWay';

interface MealPlannerModuleProps {
  config: MealPlannerConfig;
  style: ModuleStyle;
  timezone?: string;
  /** The display's full-screen theme, which a recipe card is drawn in. */
  fullscreenTheme?: string;
  screenId?: string;
  moduleId?: string;
}

export default function MealPlannerModule({ config, style, timezone, fullscreenTheme, screenId, moduleId }: MealPlannerModuleProps) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const view = config.view ?? 'week';
  const { cardRef, viewRef, lineRef } = useLineGivesWay();
  const {
    data, error, todayISO, nowMinutes, settings, timeFormat, savedMeals, fullPlan,
    mealie, grocery, interactive, recipeTapMode, recipeContext, familyRatings, wallPlan, weekMeals,
  } = useWallMeals({ moduleType: 'meal-planner', view, timezone, theme: fullscreenTheme, config, screenId, moduleId });
  // The Week and List views step a week at a time on a touch wall (the
  // arrows show where taps are on, as the finger scrolling does). They draw
  // the week stepped to; `todayISO` still marks the real day.
  const look = useLookAhead({ step: mealLookAhead(view, mealie.state !== 'local'), enabled: interactive, today: fromISODate(todayISO) });
  const ownHeading = useLookAheadWords(look);
  const { weekDates, plan } = useMealWeek(fullPlan, toISODate(look.anchor), settings.weekStartDay);
  const book = useWallRecipeBook({
    source: recipeBookSource(data?.mealieConnected ?? false),
    savedMeals,
    enabled: view === 'recipes' && data !== null,
  });

  // Meals Mealie holds for a week with no day chosen: the Week and List
  // views list the ones for the week they show, the rest the ones today is
  // inside. A line of their own, never a day's meal.
  const weekView = view === 'week' || view === 'list';
  const weekLine = useMemo(
    () => weekMealsFor(weekMeals, weekView ? { start: weekDates[0], end: weekDates[6] } : { start: todayISO, end: todayISO }, savedMeals, settings.enabledSlots),
    [weekMeals, weekView, weekDates, todayISO, savedMeals, settings.enabledSlots],
  );
  const weekLineThisWeek = !weekView || weekDates.includes(todayISO);

  // A plan counts by what it draws (`weekPlannedSlots`), as the full-screen
  // Week counts it: an entry for a meal that is switched off (Mealie plans
  // lunch whether or not the wall shows it) is not a meal. Next meal and
  // Compact look past this week, so they ask the whole plan.
  const hasMeals = view === 'next-meal' || view === 'compact'
    ? planHasDrawnMeal(fullPlan, settings.enabledSlots, savedMeals)
    : weekPlannedSlots(weekDates, settings.enabledSlots, plan, savedMeals).filled > 0;
  // A week with only such meals is not an empty one.
  const hasAnyMeals = hasMeals || weekLine.length > 0;

  // Until the first answer the plan is unknown, not empty: "No meals planned
  // yet" flashed on every load of a slow Pi.
  if (data === null) {
    return <ModuleLoadingState style={style} message={t('meal-planner.loading')} error={error} />;
  }

  // The grocery list is not the plan: it has its own empty and out-of-reach states.
  if (view === 'grocery') {
    return (
      <ModuleWrapper style={style}>
        {/* Keyed: a touch wall scrolls the list and one without pages it, each measured from its own mount. */}
        <GroceryView key={String(interactive)} config={config} grocery={grocery} tappable={interactive} />
      </ModuleWrapper>
    );
  }

  // The recipe book is not the plan either: it answers for itself.
  if (view === 'recipes') {
    return (
      <ModuleWrapper style={style}>
        <MealRecipeContext.Provider value={recipeContext}>
          <MealVotesScope votes={familyRatings}>
            <RecipesView config={config} book={book} fontSize={style.fontSize} interactive={interactive} />
          </MealVotesScope>
        </MealRecipeContext.Provider>
      </ModuleWrapper>
    );
  }

  // Mealie never answered and there is no copy: say so rather than "nothing
  // planned", which would be wrong, since the plan is in Mealie.
  if (mealie.state === 'unreachable') {
    return (
      <ModuleWrapper style={style}>
        <FamilyEmptyState
          icon={<>&#127869;</>}
          title={tCore(mealieTitleKey(mealieWords(mealie.problem)))}
          hint={t(`meal-planner.${mealieWords(mealie.problem)}Hint`)}
        />
      </ModuleWrapper>
    );
  }

  // With the arrows on, the Week and List views get a heading row naming the
  // week shown, its dates and the arrows. It heads the empty state too, so a
  // week with nothing planned can still step to one that has meals.
  // A card title that repeats the planner's own heading ("This week") would
  // print twice; the heading is the title then. Only while the heading is
  // drawn: with Tap on the Wall off there is no look-ahead bar, and the card
  // title is the only place the week is named.
  const cardStyle = look.on && style.title && ownHeading && style.title.trim().toLowerCase() === ownHeading.toLowerCase()
    ? { ...style, title: undefined }
    : style;

  const withArrows = (body: ReactNode) => {
    if (!look.on) return body;
    const dates = formatDayRange(fromISODate(weekDates[0]), fromISODate(weekDates[6]), locale, { year: false });
    const shortDates = formatDayRange(fromISODate(weekDates[0]), fromISODate(weekDates[6]), locale, { month: 'short', year: false });
    return (
      <div className="h-full flex flex-col" {...look.rootProps}>
        <LookAheadBar look={look} dates={dates} shortDates={shortDates} accent={config.accentColor || DEFAULT_ACCENT_COLOR} />
        <div className="flex-1 min-h-0">{body}</div>
      </div>
    );
  };

  // On the Week and List views the line heads the week it belongs to, under the arrows.
  const withWeekLine = (body: ReactNode) => {
    if (weekLine.length === 0) return body;
    return (
      <div className="h-full flex flex-col">
        <WeekMealsLine meals={weekLine} thisWeek={weekLineThisWeek} recipeTapMode={recipeTapMode} style={{ paddingBottom: '0.5em' }} />
        <div className="flex-1 min-h-0">{body}</div>
      </div>
    );
  };

  // Rate dinner means the last dinner the family sat down to, which on the
  // first morning of a week nobody has planned yet is last week's: the button
  // stays under the empty state too, as the full-screen Week keeps it.
  const rateDinner = interactive && config.showFamilyRatings !== false
    && <div style={{ flexShrink: 0, display: 'flex', justifyContent: 'flex-end', paddingTop: '0.4em' }}><WallRateDinnerButton size="0.65em" /></div>;

  // Where the wall may plan, a week with nothing on it still draws its days,
  // each with a plus: the empty state would leave a finger nothing to tap.
  const plansThisWeek = wallPlan && (view === 'week' || view === 'list')
    && weekDates.some((date) => wallPlanDayOpen(date, todayISO, settings.weekStartDay));
  if (!hasAnyMeals && !plansThisWeek) {
    // Another week with nothing planned is just that, not a wall waiting
    // to be set up: no "plan from a phone" hint with the hub's address.
    const empty = (
      <FamilyEmptyState
        icon={<>&#127869;</>}
        title={t(look.away ? 'meal-planner.nothingPlannedThatWeek' : 'meal-planner.noMealsPlannedYet')}
        hint={look.away ? undefined : t('meal-planner.planFromPhoneHint')}
      />
    );
    return (
      <ModuleWrapper style={cardStyle}>
        {/* The same scope at the same place as below: taking the last planned meal off must not
            take the sheet that did it, and its Undo, along. */}
        <MealVotesScope votes={familyRatings}>
          <MealRecipeScope value={recipeContext}>
            {rateDinner ? (
              <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                <div style={{ flex: 1, minHeight: 0 }}>{withArrows(empty)}</div>
                {rateDinner}
              </div>
            ) : withArrows(empty)}
          </MealRecipeScope>
        </MealVotesScope>
      </ModuleWrapper>
    );
  }

  return (
    <ModuleWrapper style={cardStyle}>
      <MealVotesScope votes={familyRatings}>
      <MealRecipeScope value={recipeContext}>
      <div ref={cardRef} style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div ref={viewRef} style={{ flex: 1, minHeight: 0 }}>
      {view === 'week' && withArrows(withWeekLine(<WeekView config={config} settings={settings} timeFormat={timeFormat} plan={plan} savedMeals={savedMeals} weekDates={weekDates} todayISO={todayISO} recipeTapMode={recipeTapMode} fontSize={style.fontSize} interactive={interactive} />))}
      {/* The whole plan: late in the evening Today shows tomorrow, which can be in next week. */}
      {view === 'today' && <TodayView config={config} settings={settings} timeFormat={timeFormat} plan={fullPlan} savedMeals={savedMeals} todayISO={todayISO} nowMinutes={nowMinutes} recipeTapMode={recipeTapMode} />}
      {view === 'next-meal' && <NextMealView config={config} settings={settings} timeFormat={timeFormat} plan={fullPlan} savedMeals={savedMeals} todayISO={todayISO} nowMinutes={nowMinutes} recipeTapMode={recipeTapMode} />}
      {view === 'compact' && <CompactView config={config} settings={settings} timeFormat={timeFormat} plan={fullPlan} savedMeals={savedMeals} todayISO={todayISO} recipeTapMode={recipeTapMode} />}
      {view === 'list' && withArrows(withWeekLine(<ListView config={config} settings={settings} timeFormat={timeFormat} plan={plan} savedMeals={savedMeals} weekDates={weekDates} todayISO={todayISO} recipeTapMode={recipeTapMode} interactive={interactive} fontSize={style.fontSize} />))}
      </div>
      {!weekView && <div ref={lineRef} style={{ flexShrink: 0 }}><WeekMealsLine meals={weekLine} thisWeek recipeTapMode={recipeTapMode} style={{ paddingTop: '0.5em' }} /></div>}
      {rateDinner}
      </div>
      </MealRecipeScope>
      </MealVotesScope>
    </ModuleWrapper>
  );
}
