'use client';

import { useCallback } from 'react';
import { useLocale, useTranslate } from '@/i18n';
import { conditionText, type ConditionWords } from './condition-label';

/** `conditionText` bound to the weather dictionary, for a view that prints the sky in words. */
export function useConditionText(): (entry: ConditionWords | null | undefined) => string {
  const t = useTranslate('weather');
  return useCallback((entry) => conditionText(entry, t), [t]);
}

/**
 * The weather card prints its condition words with every word capitalised
 * ("Partly Cloudy"), which is an English habit: "Delvist Skyet" and "Lluvia
 * Ligera" are wrong in theirs. Other languages keep the sentence case the
 * words arrive in.
 */
export function useConditionCaseClass(): string {
  return useLocale().toLowerCase().startsWith('en') ? 'capitalize' : '';
}
