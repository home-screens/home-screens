'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ShoppingCart } from 'lucide-react';
import { editorFetch } from '@/lib/editor-fetch';
import { loadMealieShopping, sendMealieRecipesToList } from '@/lib/meal-client';
import type { MealieShoppingAnswer } from '@/lib/mealie-shopping';
import type { ShopRecipe } from '@/lib/mealie-week-shop';
import { UNDO_WINDOW_MS } from '@/lib/undo-window';
import { useTranslate } from '@/i18n';
import { showToast } from '../remote-toast';
import { GHOST_BUTTON, REMOTE_ACCENT_INK } from './remote-styles';

const LINE: CSSProperties = { display: 'flex', alignItems: 'center', minHeight: 44, fontSize: 13 };
const LINE_BUTTON: CSSProperties = {
  flex: 'none', minHeight: 44, padding: '0 12px', marginLeft: 'auto', border: 'none', background: 'none',
  color: REMOTE_ACCENT_INK, fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
};

/**
 * "Add ingredients to Groceries" in the phone's meal sheet, while the plan is
 * kept in Mealie: one meal's recipes onto the list the family shops from, as
 * the wall offers after planning one. It reads that list once to name it and
 * to know whether the main dish is on it already; then the button gives way
 * to a line saying so, with "Add again", so a second tap never doubles the
 * list by accident. Right after an add the line offers Undo.
 *
 * Draws nothing until the list has answered, or when Mealie has no list.
 */
export default function MealShopButton({ recipes, style }: {
  /** The meal's dishes that are Mealie recipes, the main dish first (`mealShopRecipes`). */
  recipes: ShopRecipe[];
  style?: CSSProperties;
}) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const [answer, setAnswer] = useState<MealieShoppingAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  /** Just added here: the batches Undo takes back, until the window closes. */
  const [added, setAdded] = useState<ShopRecipe[] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    loadMealieShopping(editorFetch).then(
      (next) => { if (live.current) setAnswer(next); },
      () => { /* No list to name: the button is not offered. */ },
    );
    return () => {
      live.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const send = useCallback(async (undo: boolean, batch: ShopRecipe[]) => {
    if (busy || batch.length === 0) return;
    setBusy(true);
    if (timer.current) clearTimeout(timer.current);
    try {
      const next = await sendMealieRecipesToList(editorFetch, batch, { undo });
      if (!live.current) return;
      setAnswer(next);
      setAdded(undo ? null : batch);
      if (!undo) timer.current = setTimeout(() => setAdded(null), UNDO_WINDOW_MS);
    } catch {
      if (live.current) showToast(tCore('refusals.saveFailed'), 'error');
    } finally {
      if (live.current) setBusy(false);
    }
  }, [busy, tCore]);

  const list = answer?.list;
  if (!list || recipes.length === 0) return null;
  const onList = (list.recipeBatches ?? []).some((r) => r.mealId === recipes[0].mealId);

  if (added) {
    return (
      <div role="status" data-testid="meal-shop-added" style={{ ...LINE, color: 'var(--hs-success)', ...style }}>
        <span style={{ minWidth: 0 }}>{t('mealSheet.shop.added', { list: list.name })}</span>
        <button type="button" disabled={busy} onClick={() => void send(true, added)} className="press-scale-sm" style={LINE_BUTTON}>{tCore('mealie.grocery.undo')}</button>
      </div>
    );
  }
  if (onList) {
    return (
      <div data-testid="meal-shop-on-list" style={{ ...LINE, color: 'var(--hs-text-muted)', ...style }}>
        <span style={{ minWidth: 0 }}>{t('mealSheet.shop.onList', { list: list.name })}</span>
        <button type="button" disabled={busy} onClick={() => void send(false, recipes)} className="press-scale-sm" style={LINE_BUTTON}>{t('mealSheet.shop.addAgain')}</button>
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid="meal-shop-add"
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={() => void send(false, recipes)}
      className="press-scale"
      style={{ ...GHOST_BUTTON, width: '100%', minHeight: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: busy ? 0.6 : 1, ...style }}
    >
      <ShoppingCart size={17} strokeWidth={2} aria-hidden="true" />
      {t('mealSheet.shop.add', { list: list.name })}
    </button>
  );
}
