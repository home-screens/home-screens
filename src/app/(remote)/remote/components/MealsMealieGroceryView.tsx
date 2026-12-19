'use client';

import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ChevronRight, ExternalLink, ShoppingCart } from 'lucide-react';
import type { PlannedMeal, SavedMeal } from '@/types/config';
import { editorFetch } from '@/lib/editor-fetch';
import { weekRecipesToShop } from '@/lib/mealie-week-shop';
import type { WeekMeal } from '@/lib/meal-week-meals';
import { shortNameList } from '@/lib/grocery-utils';
import {
  mealieShoppingAddedWords,
  mealieShoppingErrorWords,
  mealieShoppingNoticeWords,
  mealieShoppingStaleKey,
  shoppingShareText,
  type MealieShoppingFailure,
  type ShoppingItem,
} from '@/lib/shopping-list';
import { useLocale, useTranslate, formatList } from '@/i18n';
import { useMealieLink } from '@/components/meals/useMealieLink';
import { useMealieShoppingList } from '@/components/meals/useMealieShoppingList';
import { useShoppingAddBox } from '@/components/meals/useShoppingAddBox';
import { useCopyTime } from '@/components/meals/useCopyTime';
import { mealieProblemDescription, mealieProblemWords, mealieSaveFailedWords, useHomeCopyClock } from './MealsMealieStatus';
import { RetryButton } from './RetryButton';
import EmptyState from './EmptyState';
import TickRow from './TickRow';
import SquareAddButton, { SQUARE_ADD_SIZE } from './SquareAddButton';
import MealieWeekShopSheet from './MealieWeekShopSheet';
import { openOutside } from './meals-shared';
import { shareOrCopyText } from './share-text';
import { REMOTE_ACCENT, REMOTE_ACCENT_INK, REMOTE_ON_ACCENT, chipCountStyle, toggleChipStyle } from './remote-styles';

/** Warning words: the theme's amber ink, deeper in the light theme so it reads on near-white. */
const WARN_INK = 'var(--hs-warning-ink)';
/** A text button inside a status line (Undo). */
const lineButton: CSSProperties = {
  flex: 'none', minHeight: 44, padding: '0 12px', marginLeft: 'auto', border: 'none', background: 'none',
  color: WARN_INK, fontWeight: 700, fontSize: 13, cursor: 'pointer', fontFamily: 'inherit',
};

/**
 * The Grocery tab while the plan lives in Mealie: the family's Mealie
 * shopping list, grouped by the labels they set up there, tickable, with a
 * box to add to it. Ticks and new items land in Mealie. A Mealie list is not
 * tied to a week, so the tab shows no week arrows.
 *
 * Mealie does not build the list from the plan, so a row under the box offers
 * this week's planned recipes: a review sheet, then their ingredients go on
 * the list shown.
 */
export default function MealsMealieGroceryView({
  baseUrl: planBaseUrl,
  todayISO,
  week,
  onError,
  onErrorResolved,
}: {
  /** This week's plan, its meals with no day chosen, and every dish they name: what "This week's meals" offers. */
  week: { plan: readonly PlannedMeal[]; weekMeals: readonly WeekMeal[]; meals: readonly SavedMeal[] };
  /** Mealie's address from the plan, for Open Mealie before the list has answered. */
  baseUrl: string | undefined;
  todayISO: string;
  /** Shows a write Mealie did not take. */
  onError: (message: string) => void;
  /** A later write went through: the message this tab showed (and only that one) can go. */
  onErrorResolved?: (message: string) => void;
}) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const locale = useLocale();
  const mealieLink = useMealieLink();
  // The last "not saved" this tab raised, so a later save can take it down
  // without touching a message some other part of the Meals tab put up.
  const raised = useRef<string | null>(null);
  const raise = useCallback((message: string) => {
    raised.current = message;
    onError(message);
  }, [onError]);
  const handleError = useCallback((failure: MealieShoppingFailure) => {
    const words = mealieShoppingErrorWords(failure);
    if (!words) return;
    if (words.key === 'saveFailed') {
      const mealieWords = mealieSaveFailedWords(words.reason);
      raise(mealieWords ? t(mealieWords) : tCore('refusals.saveFailed'));
      return;
    }
    if (words.key === 'noConnection') {
      raise(tCore('refusals.hubUnreachable'));
      return;
    }
    const items = failure.items ?? [];
    raise(tCore(`mealie.grocery.${words.key}`, {
      items: shortNameList(items, locale, (count) => tCore('mealie.grocery.moreItems', { count })),
      count: items.length,
    }));
  }, [raise, t, tCore, locale]);
  const handleSaved = useCallback(() => {
    if (!raised.current) return;
    onErrorResolved?.(raised.current);
    raised.current = null;
  }, [onErrorResolved]);
  const shopping = useMealieShoppingList(editorFetch, { onError: handleError, onSaved: handleSaved, planBaseUrl });
  const copyTime = useCopyTime(shopping.stale ? shopping.fetchedAt : null, useHomeCopyClock(todayISO));
  const { draft, setDraft, canAdd, submit } = useShoppingAddBox(shopping);
  const [cartOpen, setCartOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const weekShop = useMemo(
    () => weekRecipesToShop(week.plan, week.weekMeals, week.meals, shopping.list),
    [week.plan, week.weekMeals, week.meals, shopping.list],
  );
  const [shared, setShared] = useState(false);

  const list = shopping.list;
  const busy = shopping.choosing !== null;
  const openMealie = () => {
    if (shopping.mealieUrl) openOutside(mealieLink(shopping.mealieUrl));
  };
  const labelFor = (label: string | null) => label ?? tCore('mealie.grocery.noLabel');
  const forRecipes = (recipes: string[]) => tCore('mealie.grocery.forRecipes', {
    recipes: formatList(recipes, locale),
  });

  const share = async () => {
    if (!list) return;
    const outcome = await shareOrCopyText(shoppingShareText(list, {
      heading: list.name,
      complete: t('mealsGrocery.shareCompleteMessage'),
      labelFor,
    }));
    if (outcome !== 'copied') return;
    setShared(true);
    setTimeout(() => setShared(false), 2000);
  };

  const openButton = (primary: boolean) => shopping.mealieUrl ? (
    <button
      type="button"
      className="press-btn"
      onClick={openMealie}
      style={{
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px 24px',
        minHeight: 44, borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
        ...(primary
          ? { border: 'none', background: REMOTE_ACCENT, color: REMOTE_ON_ACCENT }
          : { border: '1px solid var(--hs-border)', background: 'var(--hs-bg-panel)', color: 'var(--hs-text-body)' }),
      }}
    >
      {tCore('mealie.openMealie')}
      <ExternalLink size={15} strokeWidth={2} aria-hidden />
    </button>
  ) : null;

  if (shopping.state === 'loading') {
    return (
      <div data-testid="mealie-grocery" style={{ padding: '48px 0', textAlign: 'center', fontSize: 14, color: 'var(--hs-text-faint)' }}>
        {tCore('mealie.grocery.loading')}
      </div>
    );
  }

  if (shopping.state === 'failed') {
    const connection = shopping.problem === 'connection';
    const words = mealieProblemWords(shopping.problem === 'connection' ? null : shopping.problem);
    return (
      <div data-testid="mealie-grocery" data-state="failed" style={{ paddingBottom: 80 }}>
        <EmptyState
          icon={ShoppingCart}
          title={connection ? tCore('mealie.connection.title') : tCore(`${words}.title`)}
          body={connection
            ? t('mealie.grocery.connectionDescription')
            : shopping.problem === 'unreachable' ? tCore('mealie.grocery.unreachableDescription') : mealieProblemDescription(shopping.problem === 'connection' ? null : shopping.problem, t, tCore)}
          style={{ padding: '56px 16px 48px' }}
          action={(
            // Trying again is what anyone can do; Open Mealie asks a grown-up to sign in.
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <RetryButton onRetry={shopping.retry} style={{ background: REMOTE_ACCENT, color: REMOTE_ON_ACCENT }} />
              {!connection && openButton(false)}
            </div>
          )}
        />
      </div>
    );
  }

  if (!list) {
    return (
      <div data-testid="mealie-grocery" data-state="no-lists" style={{ paddingBottom: 80 }}>
        <EmptyState
          icon={ShoppingCart}
          title={tCore('mealie.grocery.noListsTitle')}
          body={tCore('mealie.grocery.noListsDescription')}
          style={{ padding: '56px 16px 48px' }}
          action={openButton(true)}
        />
      </div>
    );
  }

  const { total, got } = shopping.counts;
  const { groups, folded } = shopping.view;
  const headings = groups.length > 1;
  const added = shopping.justAdded;
  const notice = shopping.notice;
  const lineWords = ({ key, vars }: { key: string; vars: Record<string, string | number> }) => tCore(`mealie.grocery.${key}`, vars);
  const notOnList = weekShop.recipes.filter((r) => r.onList === 0).length;

  const itemRow = (item: ShoppingItem) => {
    const detail = [item.note, item.recipes.length ? forRecipes(item.recipes) : ''].filter(Boolean).join(' · ');
    return (
      <TickRow
        key={item.id}
        testId="mealie-grocery-item"
        label={item.text}
        detail={detail || undefined}
        checked={item.checked}
        // Still on its way to Mealie: not shown as done yet.
        pending={shopping.pending.has(item.id)}
        onToggle={() => shopping.toggle(item)}
      />
    );
  };

  return (
    <div data-testid="mealie-grocery" data-state="ready" style={{ paddingBottom: 80 }}>
      {shopping.lists.length > 1 && (
        <div
          role="group"
          aria-label={t('mealie.grocery.lists')}
          data-testid="mealie-grocery-lists"
          style={{ display: 'flex', gap: 8, overflowX: 'auto', margin: '0 -16px 8px', padding: '0 16px', scrollbarWidth: 'none' }}
        >
          {shopping.lists.map((l) => {
            const on = (shopping.choosing ?? list.id) === l.id;
            return (
              <button
                key={l.id}
                type="button"
                aria-pressed={on}
                aria-label={t('mealie.grocery.listLeft', { list: l.name, count: l.left })}
                onClick={() => shopping.choose(l.id)}
                className="press-scale-sm"
                style={{ ...toggleChipStyle(on), flex: 'none', gap: 7 }}
              >
                {l.name}
                <span aria-hidden style={chipCountStyle(on)}>{l.left}</span>
              </button>
            );
          })}
        </div>
      )}

      <div role="status" data-testid="mealie-grocery-notice" style={{ display: 'flex', alignItems: 'center', minHeight: notice ? 44 : 4, fontSize: 13, color: 'var(--hs-text-muted)' }}>
        {notice && (
          <>
            <span style={{ minWidth: 0 }}>{lineWords(mealieShoppingNoticeWords(notice))}</span>
            {'undo' in notice && (
              <button type="button" onClick={notice.undo} className="press-scale-sm" style={lineButton}>{tCore('mealie.grocery.undo')}</button>
            )}
          </>
        )}
      </div>

      {/* While a pick is on its way the list below is still the old one: nothing in it takes a tap. */}
      <div aria-busy={busy || undefined} style={{ opacity: busy ? 0.45 : 1, pointerEvents: busy ? 'none' : undefined, transition: 'opacity 0.15s' }}>
        <form onSubmit={submit} style={{ display: 'flex', gap: 8 }} data-testid="mealie-grocery-add">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={tCore('mealie.grocery.addPlaceholder', { list: list.name })}
            aria-label={tCore('mealie.grocery.addPlaceholder', { list: list.name })}
            maxLength={200}
            enterKeyHint="done"
            disabled={busy}
            style={{
              flex: 1, minWidth: 0, height: SQUARE_ADD_SIZE, borderRadius: 12, border: '1px solid var(--hs-border)',
              background: 'var(--hs-bg-input)', color: 'var(--hs-text-body)', fontSize: 16, padding: '0 12px',
              fontFamily: 'inherit', outline: 'none',
            }}
          />
          <SquareAddButton
            disabled={!canAdd}
            idle={!draft.trim()}
            busy={shopping.adding}
            label={tCore('mealie.grocery.addButton')}
          />
        </form>
        <div role="status" data-testid="mealie-grocery-added" style={{ display: 'flex', alignItems: 'center', minHeight: added?.undo ? 44 : 18, margin: '4px 2px 6px', fontSize: 12, color: 'var(--hs-success)' }}>
          {added && (
            <>
              <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {lineWords(mealieShoppingAddedWords(added))}
              </span>
              {added.undo && <button type="button" onClick={added.undo} className="press-scale-sm" style={lineButton}>{tCore('mealie.grocery.undo')}</button>}
            </>
          )}
        </div>

        {weekShop.recipes.length > 0 && (
          <button
            type="button"
            data-testid="mealie-grocery-week"
            onClick={() => setReviewing(true)}
            disabled={busy}
            className="press-scale-sm"
            style={{
              display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 56, padding: '8px 12px', margin: '0 0 12px',
              borderRadius: 12, border: '1px solid var(--hs-border-strong)', background: 'var(--hs-bg-panel)', color: 'inherit',
              textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer',
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--hs-text-body)' }}>{t('mealie.weekShop.rowTitle')}</span>
              <span style={{ display: 'block', marginTop: 1, fontSize: 12, lineHeight: 1.35, color: 'var(--hs-text-faint)' }}>
                {notOnList > 0 ? t('mealie.weekShop.rowSome', { count: notOnList }) : t('mealie.weekShop.rowAll')}
              </span>
            </span>
            <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 13, fontWeight: 600, color: notOnList > 0 ? REMOTE_ACCENT_INK : 'var(--hs-text-muted)', whiteSpace: 'nowrap' }}>
              {t(notOnList > 0 ? 'mealie.weekShop.rowAdd' : 'mealie.weekShop.rowLook')}
              <ChevronRight size={15} aria-hidden="true" />
            </span>
          </button>
        )}

        {total === 0 ? (
          <EmptyState
            icon={ShoppingCart}
            title={tCore('mealie.grocery.emptyTitle', { list: list.name })}
            body={tCore('mealie.grocery.emptyDescription')}
            style={{ padding: '40px 16px' }}
          />
        ) : (
          <>
            <div style={{ margin: '6px 0 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                {/* What is left, like the list chips and the wall; the bar fills as things are checked off. */}
                <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--hs-text-body)' }} data-testid="mealie-grocery-count">
                  {total - got > 0 ? tCore('mealie.grocery.toGet', { count: total - got }) : tCore('mealie.grocery.allGot')}
                </span>
                <button
                  type="button"
                  onClick={share}
                  className="press-btn"
                  style={{
                    padding: '6px 14px', minHeight: 44, fontSize: 13, fontWeight: 600, borderRadius: 8,
                    border: '1px solid var(--hs-border)', background: 'var(--hs-bg-panel)',
                    color: shared ? 'var(--hs-success)' : 'var(--hs-text-muted)', cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {shared ? tCore('status.copied') : t('mealsGrocery.shareButton')}
                </button>
              </div>
              <div style={{ height: 6, background: 'var(--hs-border)', borderRadius: 3, overflow: 'hidden', marginBottom: 6 }}>
                <div style={{ height: '100%', borderRadius: 3, width: `${(got / total) * 100}%`, backgroundColor: 'var(--hs-success)', transition: 'width 0.3s ease' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 11, color: 'var(--hs-text-faint)' }}>
                <span>{t('mealie.grocery.hint')}</span>
                {shopping.mealieUrl && (
                  <button
                    type="button"
                    onClick={openMealie}
                    className="press-scale-sm"
                    aria-label={tCore('mealie.grocery.openListAria', { list: list.name })}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: 44, padding: 0, border: 'none', background: 'none',
                      color: 'var(--hs-text-muted)', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    {tCore('mealie.openMealie')}
                    <ExternalLink size={13} strokeWidth={2} aria-hidden />
                  </button>
                )}
              </div>
              {shopping.stale && (
                <p role="status" data-testid="mealie-grocery-stale" style={{ margin: '6px 0 0', fontSize: 12, color: WARN_INK }}>
                  {copyTime
                    ? tCore(`mealie.grocery.${mealieShoppingStaleKey(shopping.problem)}`, { time: copyTime })
                    : tCore(`${mealieProblemWords(shopping.problem)}.title`)}
                </p>
              )}
            </div>

            {groups.map((group) => (
              <div key={group.label ?? ''} style={{ marginBottom: 20 }}>
                {headings && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                    <span role="heading" aria-level={3} style={{ fontSize: 12, fontWeight: 700, color: 'var(--hs-text-faint)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      {labelFor(group.label)}
                    </span>
                    {/* What is left in this group, like the count above. */}
                    <span
                      aria-label={tCore('mealie.grocery.toGet', { count: group.left })}
                      style={{ marginLeft: 'auto', fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'var(--hs-bg-panel)', color: 'var(--hs-text-faint)', fontWeight: 500 }}
                    >
                      {group.left}
                    </span>
                  </div>
                )}
                {group.items.map(itemRow)}
              </div>
            ))}

            {folded.length > 0 && (
              <>
                <button
                  type="button"
                  data-testid="mealie-grocery-cart"
                  aria-expanded={cartOpen}
                  className="press-scale"
                  onClick={() => setCartOpen((open) => !open)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: 12, minHeight: 48, marginBottom: 8,
                    borderRadius: 10, border: '1px dashed var(--hs-border-strong)', background: 'transparent',
                    color: 'var(--hs-text-muted)', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {tCore('mealie.grocery.inCart', { count: folded.length })}
                  <ChevronRight
                    size={16}
                    strokeWidth={2.2}
                    aria-hidden
                    style={{ marginLeft: 'auto', color: 'var(--hs-text-faint)', transform: cartOpen ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}
                  />
                </button>
                {cartOpen && folded.map(itemRow)}
              </>
            )}
          </>
        )}
      </div>

      {reviewing && (
        <MealieWeekShopSheet
          recipes={weekShop.recipes}
          typed={weekShop.typed}
          listName={list.name}
          onAdd={shopping.addRecipes}
          onClose={() => setReviewing(false)}
        />
      )}
    </div>
  );
}
