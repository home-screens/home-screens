'use client';

import { useState, useCallback, useMemo, type CSSProperties, type FormEvent } from 'react';
import { ChevronRight, ShoppingCart } from 'lucide-react';
import type { SavedMeal } from '@/types/config';
import type { TodoList, TodoListItem } from '@/types/todos';
import { groceryExtrasItems } from '@/lib/grocery-wall';
import { useTodoLists } from '../hooks/useTodoLists';
import { GROCERY_CATEGORY_ICONS, groceryListNeedsHeadings, type GroceryList, type TypedMeal } from '@/lib/grocery-utils';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { isoWeekday } from '@/lib/iso-date';
import { groceryShareText } from '@/lib/shopping-list';
import { useFormattingLocale, useTranslate } from '@/i18n';
import type { ShownWeek } from '@/lib/meal-plan-words';
import { shareOrCopyText } from './share-text';
import TickRow from './TickRow';
import EmptyState from './EmptyState';
import PrimaryButton from './PrimaryButton';
import SquareAddButton, { SQUARE_ADD_SIZE } from './SquareAddButton';
import { REMOTE_ACCENT_INK } from './remote-styles';
import { useHouseholdTimezone } from '../household-clock';

interface MealsGroceryViewProps {
  groceryList: GroceryList;
  groceryStats: { total: number; checked: number };
  /** Planned meals with no ingredients yet (`plannedMealsWithoutIngredients`) */
  withoutIngredients: SavedMeal[];
  /** Meals typed straight into the week (`plannedTypedMeals`): they add nothing either. */
  typed: TypedMeal[];
  /** The week has something planned; an empty list with nothing planned offers the plan instead. */
  planned: boolean;
  /** Open a saved meal's form on its ingredients. */
  onAddIngredients: (meal: SavedMeal) => void;
  /** Open the new-meal form for a typed meal. */
  onSaveTyped: (typed: TypedMeal) => void;
  /** Go and plan the week. */
  onPlanWeek: () => void;
  /**
   * Open Meal settings at "Other things to buy". Given only while that would
   * help: this week's list, no list picked yet, and the family has lists.
   */
  onPickExtrasList?: () => void;
  toggleGroceryItem: (itemName: string) => Promise<void>;
  /** The week the list is for: "this week's meals" only while it is this week. */
  week: ShownWeek;
  /**
   * The family's list for the other things to buy, shown last ("Also on
   * Shopping"): its id and the week's first day. Only on this week's list,
   * and only while the plan is kept here.
   */
  extras?: { listId: string; since: string } | null;
  /** Show that list on the Lists tab. */
  onOpenList?: (listId: string) => void;
}

/** One line of the grocery list: a meal's ingredient, or something on the family's other list. */
function GroceryRow({ name, amount, checked, onToggle }: { name: string; amount?: string; checked: boolean; onToggle: () => void }) {
  return (
    <TickRow
      label={name}
      checked={checked}
      onToggle={onToggle}
      trailing={amount ? <span style={{ fontSize: 12, color: 'var(--hs-text-faint)', flexShrink: 0 }}>{amount}</span> : undefined}
    />
  );
}

/** The family's list for the other things to buy, as this week's grocery list shows it. */
interface ExtrasGroup {
  list: TodoList;
  /** What is still on it and what was ticked this week (`groceryExtrasItems`). */
  items: TodoListItem[];
  toggle: (itemId: string) => void;
  /** Put something new on that list; true once it is handled. */
  add: (text: string) => Promise<boolean>;
}

/** The list for other things to buy, last on the grocery list ("Also on Shopping"), with a way to its own tab. */
function GroceryExtrasGroup({ group, onOpenList }: { group: ExtrasGroup; onOpenList?: (listId: string) => void }) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const { list, items, toggle, add } = group;
  const done = items.filter((it) => it.completed).length;
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const addLabel = tCore('mealie.grocery.addPlaceholder', { list: list.name });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const words = draft.trim();
    if (!words || adding) return;
    setAdding(true);
    const handled = await add(words);
    setAdding(false);
    if (handled) setDraft('');
  };
  return (
    <div data-grocery-extras style={{ marginBottom: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        {list.color && <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: list.color, flexShrink: 0 }} />}
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--hs-text-faint)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          {t('mealsGrocery.alsoOn', { list: list.name })}
        </span>
        <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'var(--hs-bg-panel)', color: 'var(--hs-text-faint)', fontWeight: 500 }}>
          {done}/{items.length}
        </span>
        {onOpenList && (
          <button
            type="button"
            onClick={() => onOpenList(list.id)}
            className="press-scale-sm"
            style={{ marginLeft: 'auto', minHeight: 44, padding: '0 4px', border: 0, background: 'none', color: 'var(--hs-accent)', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 2 }}
          >
            {t('mealsGrocery.openInLists')}
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        )}
      </div>
      {/* Milk goes on without leaving the grocery list: the same list the Lists tab and the wall show. */}
      <form onSubmit={submit} data-grocery-extras-add style={{ display: 'flex', gap: 8, marginBottom: 6 }}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={addLabel}
          aria-label={addLabel}
          maxLength={200}
          enterKeyHint="done"
          style={{
            flex: 1, minWidth: 0, height: SQUARE_ADD_SIZE, borderRadius: 12, border: '1px solid var(--hs-border)',
            background: 'var(--hs-bg-input)', color: 'var(--hs-text-body)', fontSize: 16, padding: '0 12px',
            fontFamily: 'inherit', outline: 'none',
          }}
        />
        <SquareAddButton disabled={!draft.trim() || adding} idle={!draft.trim()} busy={adding} label={tCore('mealie.grocery.addButton')} />
      </form>
      {items.map((item) => (
        <GroceryRow key={item.id} name={item.text} checked={item.completed} onToggle={() => toggle(item.id)} />
      ))}
    </div>
  );
}

/** How many meals the card lists before the rest fold under "Show more". */
const NEEDS_SHOWN = 4;

const NEEDS_ROW: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 48, padding: '6px 12px',
  border: 0, borderTop: '1px solid var(--hs-border)', background: 'none', color: 'inherit',
  textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer',
};

/** A quiet dashed row that offers one next step: a sentence, and what tapping it does. */
function GroceryOfferRow({ body, action, onClick, style, ...rest }: {
  body: string;
  action: string;
  onClick: () => void;
  style?: CSSProperties;
  'data-grocery-pick-list'?: boolean;
  'data-grocery-plan-week'?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      onClick={onClick}
      className="press-scale-sm"
      style={{
        display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 52, padding: '8px 12px',
        borderRadius: 12, border: '1px dashed var(--hs-border-strong)', background: 'transparent',
        textAlign: 'left', fontFamily: 'inherit', cursor: 'pointer', ...style,
      }}
    >
      <span style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.35, color: 'var(--hs-text-muted)' }}>{body}</span>
      <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 13, fontWeight: 600, color: REMOTE_ACCENT_INK, whiteSpace: 'nowrap' }}>
        {action}
        <ChevronRight size={15} aria-hidden="true" />
      </span>
    </button>
  );
}

/**
 * The planned meals that add nothing to the list, each a row that takes a
 * tap: a saved meal with no ingredients opens its form on them, and a meal
 * typed into the plan offers to be saved as one. `quiet` is the title for a
 * list that is empty because of them.
 */
function GroceryNeedsCard({ withoutIngredients, typed, quiet, onAddIngredients, onSaveTyped }: {
  withoutIngredients: SavedMeal[];
  typed: TypedMeal[];
  quiet: boolean;
  onAddIngredients: (meal: SavedMeal) => void;
  onSaveTyped: (typed: TypedMeal) => void;
}) {
  const t = useTranslate('remote');
  const locale = useFormattingLocale();
  const dayNames = useMemo(() => getLocalizedDayNames(locale, 'full'), [locale]);
  const [open, setOpen] = useState(false);
  const rows = [
    ...withoutIngredients.map((meal) => ({ key: `meal:${meal.id}`, name: meal.name, detail: t('mealsGrocery.needs.noIngredients'), action: t('mealsGrocery.needs.addIngredients'), run: () => onAddIngredients(meal) })),
    ...typed.map((meal) => ({ key: `typed:${meal.text}`, name: meal.text, detail: t('mealsGrocery.needs.typed', { day: dayNames[isoWeekday(meal.date)] }), action: t('mealsGrocery.needs.saveAsMeal'), run: () => onSaveTyped(meal) })),
  ];
  const shown = open || rows.length <= NEEDS_SHOWN ? rows : rows.slice(0, NEEDS_SHOWN - 1);
  return (
    <section data-grocery-needs style={{ margin: '14px 0 18px', border: '1px solid var(--hs-border-strong)', borderRadius: 12, background: 'var(--hs-bg-panel)', overflow: 'hidden' }}>
      <div style={{ padding: '11px 12px 9px' }}>
        <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--hs-text-body)' }}>
          {quiet ? t('mealsGrocery.needs.titleNothing') : t('mealsGrocery.needs.title', { count: rows.length })}
        </p>
        <p style={{ margin: '2px 0 0', fontSize: 12, lineHeight: 1.4, color: 'var(--hs-text-muted)' }}>{t('mealsGrocery.needs.hint')}</p>
      </div>
      {shown.map((row) => (
        <button key={row.key} type="button" data-grocery-need onClick={row.run} className="press-scale-sm" style={NEEDS_ROW}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--hs-text-body)', overflowWrap: 'anywhere' }}>{row.name}</span>
            <span style={{ display: 'block', marginTop: 1, fontSize: 12, lineHeight: 1.35, color: 'var(--hs-text-faint)' }}>{row.detail}</span>
          </span>
          <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 13, fontWeight: 600, color: REMOTE_ACCENT_INK, whiteSpace: 'nowrap' }}>
            {row.action}
            <ChevronRight size={15} aria-hidden="true" />
          </span>
        </button>
      ))}
      {shown.length < rows.length && (
        <button type="button" onClick={() => setOpen(true)} className="press-scale-sm" style={{ ...NEEDS_ROW, justifyContent: 'center', fontSize: 13, fontWeight: 600, color: 'var(--hs-text-muted)' }}>
          {t('mealsGrocery.needs.showMore', { count: rows.length - shown.length })}
        </button>
      )}
    </section>
  );
}

const KEEP_SELECTION = () => {};

/**
 * The week's grocery list on the phone. With a list picked for the other
 * things to buy, that list is read through the Lists tab's own hook (a tick
 * shows at once and the hub's answer settles it) and joins the list: its own
 * group at the end with a box to add to it, the count at the top and what
 * Share sends. Without one, nothing reads the to-do lists at all.
 */
export default function MealsGroceryView(props: MealsGroceryViewProps) {
  return props.extras ? <GroceryWithExtras {...props} extras={props.extras} /> : <GroceryBody {...props} group={null} />;
}

function GroceryWithExtras(props: MealsGroceryViewProps & { extras: { listId: string; since: string } }) {
  const { listId, since } = props.extras;
  const { lists, toggleItem, addItem } = useTodoLists({ selectedListId: listId, onSelectList: KEEP_SELECTION });
  const list = lists.find((l) => l.id === listId) ?? null;
  const timezone = useHouseholdTimezone();
  const items = useMemo(() => (list ? groceryExtrasItems(list, since, timezone) : []), [list, since, timezone]);
  // Drawn even with nothing on it: the box is how the first thing gets there.
  const group = list ? { list, items, toggle: (itemId: string) => toggleItem(listId, itemId), add: (text: string) => addItem(listId, text) } : null;
  return <GroceryBody {...props} group={group} />;
}

function GroceryBody({
  groceryList,
  groceryStats: mealStats,
  withoutIngredients,
  typed,
  planned,
  onAddIngredients,
  onSaveTyped,
  onPlanWeek,
  onPickExtrasList,
  toggleGroceryItem,
  week,
  onOpenList,
  group,
}: MealsGroceryViewProps & { group: ExtrasGroup | null }) {
  const t = useTranslate('remote');
  const showHeadings = groceryListNeedsHeadings(groceryList);
  // Grocery category labels live in `core.meal.grocery.categoryLabels.*`
  // so /remote doesn't have to lazy-fetch the 113KB editor.json. Core is
  // already loaded by the remote layout.
  const tCore = useTranslate('core');

  // The other-things list counts and shares with the meals' ingredients, as on the wall.
  const groceryStats = group
    ? { total: mealStats.total + group.items.length, checked: mealStats.checked + group.items.filter((it) => it.completed).length }
    : mealStats;

  const buildShareText = useCallback((): string => groceryShareText(
    [
      ...[...groceryList].map(([catKey, { items }]) => ({
        // `t()` returns the raw key path on miss (and emits a once-per-key dev
        // warning), which is the right developer feedback for any future
        // GroceryCategory enum value added without a matching translation.
        label: tCore(`meal.grocery.categoryLabels.${catKey}`),
        items: items.filter((i) => !i.checked).map((i) => ({ text: i.name, detail: i.amount })),
      })),
      ...(group ? [{ label: group.list.name, items: group.items.filter((it) => !it.completed).map((it) => ({ text: it.text })) }] : []),
    ],
    { heading: t('mealsGrocery.shareHeading'), complete: t('mealsGrocery.shareCompleteMessage') },
  ), [groceryList, group, t, tCore]);

  const [shareLabel, setShareLabel] = useState<'idle' | 'copied'>('idle');

  const handleShare = useCallback(async () => {
    const outcome = await shareOrCopyText(buildShareText());
    if (outcome !== 'copied') return;
    setShareLabel('copied');
    setTimeout(() => setShareLabel('idle'), 2000);
  }, [buildShareText]);

  const needs = withoutIngredients.length + typed.length > 0;

  const itemsCountKey = groceryStats.total === 1
    ? 'mealsGrocery.itemsCountSingular'
    : 'mealsGrocery.itemsCountPlural';

  return (
    <div style={{ paddingBottom: 80 }}>
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--hs-text-body)' }}>
            {t(itemsCountKey, { checked: groceryStats.checked, total: groceryStats.total })}
          </span>
          <button
            type="button"
            onClick={handleShare}
            className="press-btn"
            style={{
              padding: '6px 14px',
              minHeight: 44,
              fontSize: 13,
              fontWeight: 600,
              borderRadius: 8,
              border: '1px solid var(--hs-border)',
              background: 'var(--hs-bg-panel)',
              color: shareLabel === 'copied' ? 'var(--hs-success)' : 'var(--hs-text-muted)',
              cursor: 'pointer',
              fontFamily: 'inherit',
              transition: 'color 0.15s',
            }}
          >
            {shareLabel === 'copied'
              ? tCore('status.copied')
              : t('mealsGrocery.shareButton')}
          </button>
        </div>
        <div style={{ height: 6, background: 'var(--hs-border)', borderRadius: 3, overflow: 'hidden', marginBottom: 6 }}>
          <div
            style={{
              height: '100%',
              borderRadius: 3,
              width: groceryStats.total > 0 ? `${(groceryStats.checked / groceryStats.total) * 100}%` : '0%',
              backgroundColor: 'var(--hs-success)',
              transition: 'width 0.3s ease',
            }}
          />
        </div>
        <div style={{ fontSize: 11, color: 'var(--hs-text-faint)' }}>
          {week.thisWeek ? t('mealsGrocery.autoGeneratedHint') : t('mealsGrocery.autoGeneratedHintDates', { range: week.range })}
        </div>
      </div>

      {groceryStats.total === 0 && (
        <EmptyState
          icon={ShoppingCart}
          title={t('mealsGrocery.empty.title')}
          body={t('mealsGrocery.empty.description')}
          style={{ paddingTop: 32 }}
          action={planned ? undefined : (
            <PrimaryButton compact onClick={onPlanWeek}>
              {t(week.thisWeek ? 'mealsGrocery.empty.planThisWeek' : 'mealsGrocery.empty.planWeek')}
            </PrimaryButton>
          )}
        />
      )}

      {needs && (
        <GroceryNeedsCard
          withoutIngredients={withoutIngredients}
          typed={typed}
          quiet={groceryStats.total === 0}
          onAddIngredients={onAddIngredients}
          onSaveTyped={onSaveTyped}
        />
      )}

      {Array.from(groceryList.entries()).map(([catKey, { items }]) => {
        const catChecked = items.filter((i) => i.checked).length;
        const categoryLabel = tCore(`meal.grocery.categoryLabels.${catKey}`);
        return (
        <div key={catKey} style={{ marginBottom: 20 }}>
          {showHeadings && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            {GROCERY_CATEGORY_ICONS[catKey] && (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--hs-text-faint)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d={GROCERY_CATEGORY_ICONS[catKey]} />
              </svg>
            )}
            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--hs-text-faint)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
              {categoryLabel}
            </span>
            <span
              style={{
                fontSize: 10,
                padding: '1px 6px',
                borderRadius: 8,
                background: 'var(--hs-bg-panel)',
                color: 'var(--hs-text-faint)',
                fontWeight: 500,
                marginLeft: 'auto',
              }}
            >
              {catChecked}/{items.length}
            </span>
          </div>
          )}

          {items.map((item) => (
            <GroceryRow key={item.name} name={item.name} amount={item.amount} checked={item.checked} onToggle={() => toggleGroceryItem(item.name)} />
          ))}
        </div>
        );
      })}

      {/* Only the other things to buy are showing: the meals half still has nothing, so say so. */}
      {!planned && groceryStats.total > 0 && (
        <GroceryOfferRow
          data-grocery-plan-week
          body={week.thisWeek ? t('mealsTab.weekView.empty.title') : t('mealsTab.weekView.empty.titleDates', { range: week.range })}
          action={t(week.thisWeek ? 'mealsGrocery.empty.planThisWeek' : 'mealsGrocery.empty.planWeek')}
          onClick={onPlanWeek}
          style={{ margin: '14px 0 18px' }}
        />
      )}

      {group && <GroceryExtrasGroup group={group} onOpenList={onOpenList} />}

      {onPickExtrasList && (
        <GroceryOfferRow data-grocery-pick-list body={t('mealsGrocery.pickList.body')} action={t('mealsGrocery.pickList.action')} onClick={onPickExtrasList} style={{ marginTop: 18 }} />
      )}
    </div>
  );
}
