'use client';

import { useMemo, useState } from 'react';
import { Check, Minus, Plus } from 'lucide-react';
import type { TypedMeal } from '@/lib/grocery-utils';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { isoWeekday } from '@/lib/iso-date';
import { stepShopTimes, weekShopStart, type ShopRecipe, type WeekShopRecipe } from '@/lib/mealie-week-shop';
import { formatList, useFormattingLocale, useTranslate } from '@/i18n';
import IconButton from './IconButton';
import PrimaryButton from './PrimaryButton';
import TallSheet from './TallSheet';
import { CARD, SECTION_HEADING } from './remote-styles';

/**
 * The review before a week's meals go on the Mealie list: every recipe the
 * week plans with its days, ticked when it is not on the list yet, and how
 * many batches. A recipe already on the list waits in its own group,
 * unticked; ticking it adds one more batch. Meals typed in are named, since
 * Mealie has no recipe to add for them.
 */
export default function MealieWeekShopSheet({ recipes, typed, listName, onAdd, onClose }: {
  recipes: WeekShopRecipe[];
  typed: TypedMeal[];
  listName: string;
  /** Resolves true once the list took them; the sheet then closes. */
  onAdd: (picked: ShopRecipe[]) => Promise<boolean>;
  onClose: () => void;
}) {
  const t = useTranslate('remote');
  const tModules = useTranslate('modules');
  const locale = useFormattingLocale();
  const dayNames = useMemo(() => getLocalizedDayNames(locale, 'full'), [locale]);
  // What was ticked when the sheet opened stays the rule for this visit: a
  // read of the list while it is open must not move a row under the finger.
  const [rows] = useState(() => recipes);
  const [picks, setPicks] = useState(() => weekShopStart(recipes));
  const [busy, setBusy] = useState(false);

  const fresh = rows.filter((r) => r.onList === 0);
  const already = rows.filter((r) => r.onList > 0);
  const picked: ShopRecipe[] = rows.filter((r) => picks.get(r.mealId)?.on).map((r) => ({ mealId: r.mealId, times: picks.get(r.mealId)!.times }));

  const change = (mealId: string, next: Partial<{ on: boolean; times: number }>) => {
    setPicks((current) => {
      const was = current.get(mealId);
      return was ? new Map(current).set(mealId, { ...was, ...next }) : current;
    });
  };
  const add = async () => {
    if (busy || picked.length === 0) return;
    setBusy(true);
    const done = await onAdd(picked);
    setBusy(false);
    if (done) onClose();
  };

  const row = (recipe: WeekShopRecipe) => {
    const pick = picks.get(recipe.mealId) ?? { on: false, times: 1 };
    const days = recipe.dates.length
      ? formatList(recipe.dates.map((d) => dayNames[isoWeekday(d)]), locale)
      : tModules('meal-planner.anyDayThisWeek');
    return (
      <div key={recipe.mealId} data-testid="week-shop-recipe" style={{ ...CARD, display: 'flex', alignItems: 'center', gap: 4, padding: '4px 6px 4px 0', marginBottom: 4, borderRadius: 10, opacity: pick.on ? 1 : 0.7 }}>
        <button
          type="button"
          role="checkbox"
          aria-checked={pick.on}
          onClick={() => change(recipe.mealId, { on: !pick.on })}
          className="press-scale-sm"
          style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, minHeight: 48, padding: '6px 4px 6px 12px', border: 0, background: 'none', color: 'inherit', textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer' }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 22, height: 22, borderRadius: 6, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: pick.on ? 'none' : '2px solid var(--hs-text-faint)', background: pick.on ? 'var(--hs-success)' : 'transparent', color: 'var(--hs-on-success)',
            }}
          >
            {pick.on && <Check size={15} strokeWidth={3} />}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 500, lineHeight: 1.3, color: 'var(--hs-text-body)', overflowWrap: 'anywhere' }}>{recipe.name}</span>
            <span style={{ display: 'block', marginTop: 2, fontSize: 12, color: 'var(--hs-text-faint)' }}>{days}</span>
          </span>
        </button>
        {/* How many batches: twice in the week starts at 2. */}
        <div role="group" aria-label={t('mealie.weekShop.timesFor', { meal: recipe.name })} style={{ flex: 'none', display: 'flex', alignItems: 'center', visibility: pick.on ? 'visible' : 'hidden' }}>
          <IconButton label={t('mealie.weekShop.fewer', { meal: recipe.name })} disabled={pick.times <= 1} onClick={() => change(recipe.mealId, { times: stepShopTimes(pick.times, -1) })}>
            <Minus size={16} aria-hidden="true" />
          </IconButton>
          <span aria-live="polite" style={{ minWidth: 24, textAlign: 'center', fontSize: 14, fontWeight: 600, color: 'var(--hs-text-body)', fontVariantNumeric: 'tabular-nums' }}>
            {new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(pick.times)}
          </span>
          <IconButton label={t('mealie.weekShop.more', { meal: recipe.name })} onClick={() => change(recipe.mealId, { times: stepShopTimes(pick.times, 1) })}>
            <Plus size={16} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    );
  };

  return (
    <TallSheet label={t('mealie.weekShop.sheetTitle')} title={t('mealie.weekShop.sheetTitle')} onClose={onClose} testId="week-shop-sheet">
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '14px 16px 16px' }}>
        <p style={{ margin: '0 2px 12px', fontSize: 13, lineHeight: 1.45, color: 'var(--hs-text-muted)' }}>
          {t('mealie.weekShop.intro', { list: listName })}
        </p>
        {fresh.map(row)}
        {already.length > 0 && (
          <>
            <h4 style={{ ...SECTION_HEADING, marginTop: fresh.length ? 18 : 0 }}>{t('mealie.weekShop.already', { list: listName })}</h4>
            {already.map(row)}
          </>
        )}
        {typed.length > 0 && (
          <>
            <h4 style={{ ...SECTION_HEADING, marginTop: 18 }}>{t('mealie.weekShop.nothingToAdd')}</h4>
            <p data-testid="week-shop-typed" style={{ margin: '0 2px', fontSize: 13, lineHeight: 1.45, color: 'var(--hs-text-muted)' }}>
              {t('mealie.weekShop.typed', { count: typed.length, meals: formatList(typed.map((m) => m.text), locale) })}
            </p>
          </>
        )}
      </div>
      <div style={{ padding: '12px 16px', paddingBottom: 'max(24px, env(safe-area-inset-bottom))', borderTop: '1px solid var(--hs-border)' }}>
        <PrimaryButton onClick={() => void add()} busy={busy} disabled={picked.length === 0} style={{ marginTop: 0 }}>
          {picked.length === 0 ? t('mealie.weekShop.addNone') : t('mealie.weekShop.add', { count: picked.length, list: listName })}
        </PrimaryButton>
      </div>
    </TallSheet>
  );
}
