'use client';

import { useState, useMemo, type Dispatch, type SetStateAction } from 'react';
import type { SavedMeal, PlannedMeal } from '@/types/config';
import type { LibraryFilter } from '@/lib/meal-constants';
import { filterLibraryMeals } from '@/lib/meal-dish-rules';
import {
  upsertSavedMeal,
  removeSavedMeal,
  toggleSavedMealFavorite,
  plannedEntriesOfMeal,
  planTypedAsMeal,
  restorePlanEntries,
  restoreSavedMeal,
} from '@/lib/meal-plan-actions';
import { formatPlannedDays } from '@/lib/meal-plan-words';
import type { MealEdit } from '@/lib/meal-client';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { useMealForm } from './useMealForm';
import type { MealsConfirmAction } from '../components/meals-shared';
import { buildDeleteConfirm, sheetQuestion } from '@/lib/delete-confirmations';

interface MealsLibraryParams {
  savedMeals: SavedMeal[];
  setSavedMeals: Dispatch<SetStateAction<SavedMeal[]>>;
  plan: PlannedMeal[];
  setPlan: Dispatch<SetStateAction<PlannedMeal[]>>;
  saveData: (edit: MealEdit) => Promise<boolean>;
  saving: boolean;
  setSaving: Dispatch<SetStateAction<boolean>>;
  setSaveError: Dispatch<SetStateAction<string | null>>;
  setConfirmAction: Dispatch<SetStateAction<MealsConfirmAction | null>>;
  /** A short message at the bottom of the tab, with Undo when there is something to take back. */
  showNotice: (message: string, undo?: () => void) => void;
  /** The household's day, `YYYY-MM-DD`: a delete names the days from here on that the meal is planned on. */
  todayISO: string;
}

/**
 * The saved-meal library: search/tag filtering plus the add/edit/delete form
 * flow. Owns the form state (`useMealForm`) since nothing outside the library
 * view touches it.
 */
export function useMealsLibrary({
  savedMeals,
  setSavedMeals,
  plan,
  setPlan,
  saveData,
  saving,
  setSaving,
  setSaveError,
  setConfirmAction,
  showNotice,
  todayISO,
}: MealsLibraryParams) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();

  const form = useMealForm();

  const [searchQuery, setSearchQuery] = useState('');
  const [filterTag, setFilterTag] = useState<LibraryFilter>('all');

  // A meal typed into the plan that the form is saving as a real one: its
  // words and the days to put the saved meal on in their place.
  const [typedMeal, setTypedMeal] = useState<{ text: string; dates: string[] } | null>(null);

  const openNewMealForm = () => {
    setTypedMeal(null);
    form.openNew(() => setSaveError(null));
  };

  const openEditMealForm = (meal: SavedMeal) => {
    setTypedMeal(null);
    form.openEdit(meal, () => setSaveError(null));
  };

  /** Open a saved meal on an empty ingredient row: from the grocery list, to say what it needs. */
  const openMealIngredients = (meal: SavedMeal) => {
    setTypedMeal(null);
    form.openEdit(meal, () => setSaveError(null), { at: 'ingredients' });
  };

  /** Open the new-meal form for a meal typed into the plan on `dates`; saving puts the saved meal there instead. */
  const openTypedMealForm = (text: string, dates: string[]) => {
    setTypedMeal({ text, dates });
    form.openNew(() => setSaveError(null), { at: 'ingredients', name: text });
  };

  const saveMealForm = async () => {
    // No meal without a name (`buildSavedMeal`); the form's Save is off until there is one.
    const meal = form.buildMealData();
    if (!meal || saving) return;
    setSaving(true);
    setSaveError(null);

    // Not optimistic: the form stays open until the hub has the meal, and
    // `saveData` adopts the saved library on success.
    const typed = form.editingMeal === 'new' ? typedMeal : null;
    const ok = await saveData((c) => {
      const savedMeals = upsertSavedMeal(c.savedMeals, meal);
      return typed ? { savedMeals, plan: planTypedAsMeal(c.plan, typed.dates, typed.text, meal.id) } : { savedMeals };
    });
    setSaving(false);
    if (ok) {
      form.setEditingMeal(null);
      setTypedMeal(null);
    }
  };

  const deleteMeal = () => {
    if (form.editingMeal === 'new' || form.editingMeal === null) return;
    const mealToDelete = form.editingMeal;
    // The meals it is in, for the question (which days lose it) and for Undo.
    const entries = plannedEntriesOfMeal(plan, mealToDelete.id);
    const days = formatPlannedDays(entries.map((p) => p.date), todayISO, locale, (count) => t('mealsTab.confirm.deleteMeal.moreDays', { count }));
    setConfirmAction({
      ...sheetQuestion(buildDeleteConfirm({
        verb: 'delete',
        name: mealToDelete.name,
        consequence: days
          ? t('mealsTab.confirm.deleteMeal.descriptionPlanned', { days })
          : t('mealsTab.confirm.deleteMeal.description'),
      }, tCore)),
      onConfirm: async () => {
        const next = removeSavedMeal(savedMeals, plan, mealToDelete.id);
        setSavedMeals(next.savedMeals);
        setPlan(next.plan);
        form.setEditingMeal(null);
        setConfirmAction(null);
        // Undo puts the meal back in the library and on every day it was
        // planned, over whatever has been planned there since.
        showNotice(t('mealsTab.notice.deleted', { name: mealToDelete.name }), () => {
          setSavedMeals((m) => upsertSavedMeal(m, mealToDelete));
          setPlan((p) => restorePlanEntries(p, entries));
          void saveData((c) => restoreSavedMeal(c.savedMeals, c.plan, mealToDelete, entries));
        });
        // Both halves: deleting a meal also prunes the plan entries for it.
        await saveData((c) => removeSavedMeal(c.savedMeals, c.plan, mealToDelete.id));
      },
    });
  };

  const toggleFavorite = async (mealId: string) => {
    setSavedMeals(toggleSavedMealFavorite(savedMeals, mealId));
    await saveData((c) => ({ savedMeals: toggleSavedMealFavorite(c.savedMeals, mealId) }));
  };

  const filteredMeals = useMemo(
    () => filterLibraryMeals(savedMeals, searchQuery, filterTag),
    [savedMeals, searchQuery, filterTag],
  );

  return {
    form,
    searchQuery,
    setSearchQuery,
    filterTag,
    setFilterTag,
    filteredMeals,
    openNewMealForm,
    openEditMealForm,
    openMealIngredients,
    openTypedMealForm,
    /** The typed meal a new-meal form is saving, while that form is open. */
    typedMeal: form.editingMeal === 'new' ? typedMeal : null,
    saveMealForm,
    deleteMeal,
    toggleFavorite,
  };
}
