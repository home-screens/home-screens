'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Heart, History, Pencil, Plus, Tag } from 'lucide-react';
import type { SavedMeal } from '@/types/config';
import { getLocalizedDayNames, getMealSlotLabelKey } from '@/lib/meal-constants';
import type { MealPickTarget } from '@/lib/meal-courses';
import { pickerEnterChoice, pickerMealGroups, searchSavedMeals } from '@/lib/meal-dish-rules';
import { editorFetch } from '@/lib/editor-fetch';
import { TYPED_MEAL_STARTER_KEYS, typedMealChoices, type TypedMealMemory } from '@/lib/typed-meals';
import { useMealieRecipeBrowser, type RecipeShortcutChoice } from '@/components/meals/useMealieRecipeBrowser';
import SearchInput from '@/components/ui/SearchInput';
import { useTranslate, useFormattingLocale } from '@/i18n';
import { useReturnFocus } from '@/hooks/useReturnFocus';
import ModalFrame from '@/components/ui/ModalFrame';
import { useDishTime } from './dish-time';
import DishPicture from './DishPicture';
import { mealieRequestFailedWords } from './mealie-problem-words';
import { isoWeekday } from '@/lib/iso-date';

interface MealPickerPopoverProps {
  /** The meal and what is being chosen for it: the main dish, a course to add, or a course to swap. */
  target: MealPickTarget;
  /** `mealie`: search Mealie's recipes live. `local`: the family's saved meals. */
  source: 'local' | 'mealie';
  /** The family's saved meals (not used in Mealie mode). */
  meals: SavedMeal[];
  onPickMeal: (meal: SavedMeal) => void;
  /** Typed text instead of a meal: a note in Mealie, a typed meal here. */
  onPickText: (text: string) => void;
  /** Meals typed before, offered again for a main dish. */
  typedMeals?: TypedMealMemory;
  onClose: () => void;
}

type Row = { type: 'text' } | { type: 'meal'; meal: SavedMeal };

/** Loading placeholder rows, so the list keeps its height while Mealie answers. */
const PLACEHOLDER_ROWS = 4;

export default function MealPickerPopover({
  target,
  source,
  meals,
  onPickMeal,
  onPickText,
  typedMeals,
  onClose,
}: MealPickerPopoverProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const tModules = useTranslate('modules');
  const formattingLocale = useFormattingLocale();
  const dishTime = useDishTime();
  const dayNamesFull = useMemo(() => getLocalizedDayNames(formattingLocale, 'full'), [formattingLocale]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const onMealie = source === 'mealie';

  // Mealie's recipes, with the shortcuts before anything is typed; "Add a
  // side" opens on the household's own Side category when it has one.
  const browser = useMealieRecipeBrowser(editorFetch, {
    courseKind: target.pick === 'main' ? null : target.kind,
    enabled: onMealie,
  });
  const { query: search, setQuery: setSearch, shortcut, courseCategory, cookbooks, search: mealie } = browser;
  const query = search.trim();

  // The family's own meals: the main dish leads with the meals tagged for
  // this meal of the day, a course with the meals saved as its kind, each
  // under its own heading, then everything else.
  const localGroups = useMemo(() => {
    if (onMealie) return null;
    return pickerMealGroups(searchSavedMeals(meals, query), target);
  }, [onMealie, meals, query, target]);

  const mealRows: SavedMeal[] = useMemo(
    () => (onMealie ? mealie.items : [...(localGroups?.matching ?? []), ...(localGroups?.others ?? [])]),
    [onMealie, mealie.items, localGroups],
  );
  // Typing it in is not offered while Mealie is not answering: the note
  // could not be saved there.
  const offerText = !!query && !(onMealie && mealie.error);
  const rows: Row[] = useMemo(
    () => [...(offerText ? [{ type: 'text' as const }] : []), ...mealRows.map((meal) => ({ type: 'meal' as const, meal }))],
    [offerText, mealRows],
  );
  const textOffset = offerText ? 1 : 0;

  // The highlighted row for the arrow keys and Enter: the meal the words
  // name when there is one (typing "pancakes" means Pancakes, not Blueberry
  // Pancakes above it), otherwise the first meal, otherwise "Type it
  // instead".
  const [active, setActive] = useState(-1);
  const firstMealId = mealRows[0]?.id;
  const enterChoice = pickerEnterChoice(onMealie ? mealie.items : meals, query);
  const namedId = enterChoice && 'meal' in enterChoice ? enterChoice.meal.id : undefined;
  const namedRow = namedId ? mealRows.findIndex((m) => m.id === namedId) : -1;
  const shown = shortcut.kind === 'category' || shortcut.kind === 'cookbook' ? `${shortcut.kind}:${shortcut.slug}` : shortcut.kind;
  useEffect(() => {
    setActive(namedRow >= 0 ? namedRow + textOffset : firstMealId ? textOffset : query ? 0 : -1);
  }, [namedRow, firstMealId, textOffset, query, shown]);

  // Typing goes to the search at once; once a meal is picked (or the picker
  // is closed), the keyboard is back on the cell or button that opened it.
  useReturnFocus();
  useEffect(() => { inputRef.current?.focus(); }, []);

  // Escape closes the picker only, not the window or the meal popover under
  // it (capture phase, so it fires before their handlers).
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const pick = useCallback((row: Row | undefined) => {
    if (!row) return;
    if (row.type === 'text') onPickText(query);
    else onPickMeal(row.meal);
  }, [onPickMeal, onPickText, query]);

  useEffect(() => {
    if (active < 0) return;
    listRef.current?.querySelector(`[data-row="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  function onInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(rows.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(rows[active]);
    }
  }

  function onListScroll(e: React.UIEvent<HTMLDivElement>) {
    if (!onMealie || !mealie.hasMore) return;
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 120) mealie.loadMore();
  }

  /** Pick a shortcut chip, and go back to typing. */
  function choose(choice: RecipeShortcutChoice) {
    browser.choose(choice);
    inputRef.current?.focus();
  }

  const slotLabel = tModules(getMealSlotLabelKey(target.slot));
  const dayName = dayNamesFull[isoWeekday(target.date)] ?? '';
  const title = target.pick === 'main'
    ? t('mealPlannerModal.picker.title')
    : target.pick === 'add'
      ? t(`mealPlannerModal.picker.titleAdd.${target.kind}`)
      : t(`mealPlannerModal.picker.titleSwap.${target.kind}`);

  // Before anything is typed, the meals the family plans without a recipe.
  // Taking one off the list is the phone's job.
  const typedChoices = target.pick === 'main' && !query && !(onMealie && mealie.error)
    ? typedMealChoices(typedMeals, TYPED_MEAL_STARTER_KEYS.map((key) => tModules(key)))
    : [];

  const loadingFirstPage = onMealie && (mealie.loading || !browser.ready);
  const nothingFound = query && !loadingFirstPage && !mealie.error && mealRows.length === 0;

  let countLine: string | null = null;
  if (onMealie) {
    if (loadingFirstPage) countLine = tCore('mealie.search.looking');
    else if (mealie.error) countLine = null;
    else if (shortcut.kind === 'search') countLine = t('mealPlannerModal.picker.recipesInMealie', { count: mealie.total });
    else if (shortcut.kind === 'cookbook' || shortcut.kind === 'category') {
      countLine = tCore('mealie.search.categoryCount', { count: mealie.total, category: shortcut.name ?? '' });
    } else if (shortcut.kind === 'favorites') countLine = t('mealPlannerModal.picker.favoritesAtoZ', { count: mealie.total });
    else countLine = t('mealPlannerModal.picker.recentlyMadeFirst');
  }
  const failed = mealieRequestFailedWords(mealie.problem, t('mealPlannerModal.picker.mealieError'), t, tCore);

  const rowClass = (i: number) =>
    `flex items-center gap-3 w-full px-2 py-[7px] rounded-md text-left transition ${active === i ? 'bg-hs-card' : ''}`;

  function mealRow(meal: SavedMeal, i: number) {
    const time = dishTime(meal);
    const kind = onMealie ? meal.tags?.[0] : undefined;
    return (
      <button
        key={meal.id}
        type="button"
        data-row={i}
        onClick={() => onPickMeal(meal)}
        onMouseEnter={() => setActive(i)}
        className={rowClass(i)}
      >
        <DishPicture meal={meal} size={32} />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-hs-text-body truncate leading-[18px]">{meal.name}</span>
          {kind && <span className="block text-[11px] text-hs-text-faint truncate leading-[15px]">{kind}</span>}
        </span>
        {time && <span className="text-xs text-hs-text-faint shrink-0">{time}</span>}
      </button>
    );
  }

  return (
    <ModalFrame
      label={title}
      onClose={onClose}
      backdropClassName="bg-black/50"
      className="bg-hs-panel border border-hs-border-strong rounded-xl w-[400px] max-h-[540px] flex flex-col shadow-2xl"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-hs-border-strong">
        <div className="text-sm font-bold text-hs-text-body">{title}</div>
        <div className="text-xs text-hs-text-faint">
          {dayName} &middot; {slotLabel}
        </div>
      </div>

      {/* Search */}
      <div className="px-3 py-2 border-b border-hs-border-strong/50">
        <SearchInput
          ref={inputRef}
          tier="modal"
          value={search}
          onChange={setSearch}
          onKeyDown={onInputKeyDown}
          placeholder={onMealie ? tCore('mealie.search.placeholder') : t('mealPlannerModal.picker.searchPlaceholder')}
          clearLabel={t('mealPlannerModal.picker.clearSearch')}
          onClear={() => inputRef.current?.focus()}
        />
        {onMealie && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {(['favorites', 'recent'] as const).map((f) => {
              const on = shortcut.kind === f;
              const Icon = f === 'favorites' ? Heart : History;
              return (
                <button
                  key={f}
                  type="button"
                  aria-pressed={on}
                  onClick={() => choose(f)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-full text-[11.5px] border transition ${
                    on
                      ? 'border-hs-meal-ring text-hs-meal bg-hs-meal-soft'
                      : 'border-hs-border-strong text-hs-text-faint hover:text-hs-text-muted'
                  }`}
                >
                  <Icon className="w-3 h-3" aria-hidden />
                  {f === 'favorites' ? tCore('mealie.search.favorites') : tCore('mealie.search.recent')}
                </button>
              );
            })}
            {courseCategory && (
              <button
                type="button"
                aria-pressed={shortcut.kind === 'category'}
                onClick={() => choose({ category: courseCategory.slug })}
                className={`inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-full text-[11.5px] border transition ${
                  shortcut.kind === 'category'
                    ? 'border-hs-meal-ring text-hs-meal bg-hs-meal-soft'
                    : 'border-hs-border-strong text-hs-text-faint hover:text-hs-text-muted'
                }`}
              >
                <Tag className="w-3 h-3" aria-hidden />
                {courseCategory.name}
              </button>
            )}
            {cookbooks.map((c) => {
              const on = shortcut.kind === 'cookbook' && shortcut.slug === c.slug;
              return (
                <button
                  key={c.slug}
                  type="button"
                  aria-pressed={on}
                  onClick={() => choose({ cookbook: c.slug })}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-[3px] rounded-full text-[11.5px] border transition ${
                    on
                      ? 'border-hs-meal-ring text-hs-meal bg-hs-meal-soft'
                      : 'border-hs-border-strong text-hs-text-faint hover:text-hs-text-muted'
                  }`}
                >
                  <BookOpen className="w-3 h-3" aria-hidden />
                  {c.name}
                </button>
              );
            })}
          </div>
        )}
        {typedChoices.length > 0 && (
          <div role="group" aria-label={tModules('meal-planner.typed.label')} data-testid="typed-meal-chips" className="mt-2">
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-hs-text-faint">{tModules('meal-planner.typed.label')}</div>
            {/* Two lines at most, so a long list never pushes the recipes out. */}
            <div className="flex flex-wrap gap-1.5 max-h-[56px] overflow-hidden">
              {typedChoices.map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => onPickText(text)}
                  className="inline-flex items-center gap-1 max-w-full px-2 h-[25px] rounded-md text-[11.5px] border border-hs-border-strong text-hs-text-body hover:bg-hs-card transition"
                >
                  <Plus className="w-3 h-3 shrink-0 text-hs-text-faint" aria-hidden />
                  <span className="truncate">{text}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* List */}
      <div ref={listRef} className="flex-1 overflow-y-auto p-2" onScroll={onListScroll}>
        {onMealie && (countLine || rows.length > 0) && (
          <div className="flex justify-between px-2 pt-0.5 pb-1 text-[11px] text-hs-text-faint">
            <span>{countLine}</span>
            {rows.length > 0 && <span>{t('mealPlannerModal.picker.keysHint')}</span>}
          </div>
        )}

        {offerText && (
          <button
            type="button"
            data-row={0}
            onClick={() => onPickText(query)}
            onMouseEnter={() => setActive(0)}
            className={`${rowClass(0)} border border-dashed mb-1.5 ${
              nothingFound ? 'border-hs-meal-ring bg-hs-meal-soft' : 'border-hs-border-strong'
            }`}
          >
            <span className="w-8 h-8 rounded-md border border-dashed border-hs-border-strong text-hs-text-faint flex items-center justify-center shrink-0">
              <Pencil className="w-3.5 h-3.5" aria-hidden />
            </span>
            <span className="flex-1 min-w-0">
              <span className="block text-sm font-medium text-hs-text-body truncate leading-[18px]">
                {t('mealPlannerModal.picker.typeInstead', { text: query })}
              </span>
              <span className="block text-[11px] text-hs-text-faint leading-[15px]">
                {onMealie ? tCore('mealie.search.typeInsteadNote') : t('mealPlannerModal.picker.typeInsteadLocal')}
              </span>
            </span>
          </button>
        )}

        {nothingFound && (
          <div className="px-3 py-5 text-center">
            <p className="text-sm font-semibold text-hs-text-body">
              {onMealie
                ? t('mealPlannerModal.picker.noRecipesCalled', { text: query })
                : t('mealPlannerModal.picker.noMealsFound')}
            </p>
            {onMealie && (
              <p className="mt-1 text-xs text-hs-text-faint leading-relaxed">{tCore('mealie.search.noneDescription')}</p>
            )}
          </div>
        )}

        {onMealie && loadingFirstPage && (
          <div aria-hidden>
            {Array.from({ length: PLACEHOLDER_ROWS }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-2 py-[7px]">
                <span className="w-8 h-8 rounded-md bg-hs-card shrink-0" />
                <span className="flex-1 space-y-1.5">
                  <span className="block h-3 w-2/3 rounded bg-hs-card" />
                  <span className="block h-2.5 w-1/3 rounded bg-hs-card/70" />
                </span>
              </div>
            ))}
          </div>
        )}

        {onMealie && mealie.error && !loadingFirstPage && (
          <div className="px-3 py-5 text-center">
            <p className="text-sm font-semibold text-hs-text-body">{failed.title}</p>
            {failed.fix && <p className="mt-1 text-xs text-hs-text-faint leading-relaxed">{failed.fix}</p>}
            <button
              type="button"
              onClick={mealie.retry}
              className="mt-2 px-3 py-1 text-xs font-medium rounded-md border border-hs-border-strong text-hs-text-muted hover:text-hs-text-body hover:bg-hs-card"
            >
              {t('mealPlannerModal.picker.tryAgain')}
            </button>
          </div>
        )}

        {onMealie && !loadingFirstPage && !mealie.error && !query && mealRows.length === 0 && (
          <div className="px-3 py-5 text-center text-xs text-hs-text-faint leading-relaxed">
            {shortcut.kind === 'cookbook' || shortcut.kind === 'category'
              ? t('mealPlannerModal.picker.noneInCategory', { category: shortcut.name ?? '' })
              : shortcut.kind === 'favorites' ? t('mealPlannerModal.picker.noFavorites') : t('mealPlannerModal.picker.noRecentlyMade')}
          </div>
        )}

        {onMealie && !loadingFirstPage && mealRows.map((meal, i) => mealRow(meal, i + textOffset))}

        {!onMealie && localGroups && (
          <>
            {localGroups.matching.length > 0 && (
              <div className="px-2 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-hs-text-faint">
                {target.pick === 'main' ? slotLabel : t(`mealPlannerModal.picker.groupHeading.${target.kind}`)}
              </div>
            )}
            {localGroups.matching.map((meal, i) => mealRow(meal, i + textOffset))}
            {localGroups.matching.length > 0 && localGroups.others.length > 0 && (
              <div className="px-2 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-hs-text-faint">
                {t('mealPlannerModal.picker.everythingElse')}
              </div>
            )}
            {localGroups.others.map((meal, i) => mealRow(meal, i + textOffset + localGroups.matching.length))}
            {!query && meals.length === 0 && (
              <div className="flex items-center justify-center py-8 text-xs text-hs-text-faint">
                {t('mealPlannerModal.picker.noMealsFound')}
              </div>
            )}
          </>
        )}
      </div>
    </ModalFrame>
  );
}
