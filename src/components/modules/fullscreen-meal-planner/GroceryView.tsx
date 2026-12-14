'use client';

import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { pageByHeight } from '@/lib/meal-recipe';
import { wallGroceryFlatRows, type WallGroceryFlatRow } from '@/lib/grocery-wall';
import { formatDayRange, useFormattingLocale, useTranslate } from '@/i18n';
import { fromISODate } from '@/lib/meal-constants';
import { useElementBox } from '@/hooks/useElementBox';
import { useFontsReady } from '@/hooks/useFontsReady';
import type { MealPlannerViewProps } from './meal-planner-utils';
import { px, wallScrollLook } from './meal-planner-utils';
import { TapCheckbox } from '../shared/TapCheckbox';
import { wallRowPressProps } from '../shared/wallPress';
import { useGroceryPaging } from '../shared/useGroceryPaging';
import type { WallGrocery } from '../shared/useWallGrocery';
import { GroceryEmpty, useGroceryHeading } from '../meal-planner/GroceryView';
import { WallScroller } from '../shared/WallScroller';
import { BROWSE_HOLD_ATTR } from '@/components/display/useTapRotationHold';
import { Plus } from 'lucide-react';
import type { FullscreenThemeTokens } from '@/lib/fullscreen-themes';
import { groceryCardAdds } from '@/lib/todo-wall';
import { WallAddSheet } from '../shared/WallAddSheet';
import { addToMealieFromWall, addToTodoListFromWall } from '../shared/wallListAdd';
import { WALL_SHOPPING_TTL_MS } from '../shared/useWallGrocery';
import { wallPressProps } from '../shared/wallPress';

interface FullscreenGroceryViewProps extends MealPlannerViewProps {
  grocery: WallGrocery;
  /** Tick boxes: a real display with taps switched on. */
  tappable: boolean;
  /** The module's accent as a color the tick box can tint (not a CSS variable). */
  accent: string;
  /** The module's full-screen theme, which its add sheet wears too. */
  theme: FullscreenThemeTokens;
}

/** A long list's type steps down to this share of its size before it pages instead. */
const GROCERY_MIN_SCALE = 0.7;

const SECTION_LABEL: CSSProperties = {
  fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.14em', color: 'var(--fmp-text-3)',
};

/**
 * Everything still to get, in two columns (three on a landscape wall), group
 * by group: the family's Mealie labels, or this week's aisles with their
 * icons. A list too long for the screen first steps its type down (to
 * `GROCERY_MIN_SCALE`), then turns pages of whole columns, so it never runs
 * off the bottom and never gets too small to read. On a touch wall the pages
 * stand one under the other instead and a finger scrolls down through them.
 * Rows are measured from a hidden column laid out like a visible one; the
 * module's own fit loop is left out of it (this view never overflows the
 * stack).
 */
export default function GroceryView({ grocery, tappable, accent, theme, config, s, headerFont, bodyFont, showTitle, landscape, pad }: FullscreenGroceryViewProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const heading = useGroceryHeading();
  const fontsReady = useFontsReady();
  const { rows: list, listName, week } = grocery;
  const cols = landscape ? 3 : 2;

  const rows = wallGroceryFlatRows(list.groups, heading);

  // ── Fit: step the type down, then page ──
  // The list area mounts only once there is a list (after "loading" or an
  // empty list); the callback ref measures it when it does.
  const [areaRef, box] = useElementBox('padding');
  const measureRef = useRef<HTMLDivElement>(null);
  const contentKey = rows.map((r) => `${r.item.id}|${r.item.text}|${r.item.note ?? ''}|${r.item.amount ?? ''}|${r.heading ?? ''}`).join('\u0001');
  const fitKey = `${contentKey}|${box.width}x${box.height}|${s}|${cols}|${fontsReady}|${tappable}`;
  const [fit, setFit] = useState<{ key: string; scale: number; pages: number[][][] | null }>({ key: '', scale: 1, pages: null });
  const scale = fit.key === fitKey ? fit.scale : 1;
  const pages = fit.key === fitKey ? fit.pages : null;

  useLayoutEffect(() => {
    const el = measureRef.current;
    if (!el || !box.height || rows.length === 0) return;
    if (fit.key === fitKey && fit.pages) return;
    if (fit.key !== fitKey) {
      setFit({ key: fitKey, scale: 1, pages: null });
      return;
    }
    const heights = Array.from(el.children).map((c) => (c as HTMLElement).offsetHeight);
    const columns = pageByHeight(heights, box.height, box.height, 0);
    if (columns.length <= cols || fit.scale <= GROCERY_MIN_SCALE) {
      const grouped: number[][][] = [];
      for (let i = 0; i < columns.length; i += cols) grouped.push(columns.slice(i, i + cols));
      setFit({ key: fitKey, scale: fit.scale, pages: grouped });
      return;
    }
    // Too long for one page: aim straight at the size that would fit, then
    // creep down, since wrapping changes as the type shrinks.
    const total = heights.reduce((a, b) => a + b, 0);
    const aim = Math.min(fit.scale - 0.05, ((box.height * cols) / total) * fit.scale * 0.98);
    setFit({ key: fitKey, scale: Math.max(GROCERY_MIN_SCALE, Math.round(aim * 100) / 100), pages: null });
  }, [fit, fitKey, box, rows.length, cols]);

  const pageCount = pages?.length ?? 1;
  // A touch wall scrolls through the pages rather than turning them.
  const scroll = tappable;
  const { index, noteTick } = useGroceryPaging(scroll ? 1 : pageCount);

  const P = (n: number) => px(s, n);
  const R = (n: number) => px(s, n) * scale;

  // An Add button by the list's name, on a touch wall with adding on and
  // somewhere to add to: the small card's Add row, laid out for a full screen.
  const target = tappable && groceryCardAdds(config) ? grocery.addTo : null;
  const [adding, setAdding] = useState(false);
  const addButton = target && (
    <button
      type="button"
      {...wallPressProps}
      data-testid="fmp-grocery-add"
      onClick={() => setAdding(true)}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: P(14), flexShrink: 0, minHeight: P(88), padding: `0 ${P(36)}px`,
        borderRadius: 999, border: 0, background: 'var(--fmp-accent)', color: 'var(--fmp-on-accent, #fff)',
        font: 'inherit', fontSize: P(30), fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
      }}
    >
      <Plus style={{ width: P(34), height: P(34) }} strokeWidth={3} aria-hidden="true" />
      {t('wallAdd.rowLabel', { list: target.name })}
    </button>
  );
  const sheet = target && adding && (
    <WallAddSheet
      listName={target.name}
      aside={t('meal-planner.grocery.toGet', { count: target.kind === 'todo' ? target.left : list.left })}
      source={target.kind === 'mealie' ? 'Mealie' : undefined}
      accent={accent}
      theme={theme}
      failedText={target.kind === 'mealie' ? t('wallAdd.mealieFailed') : undefined}
      onAdd={async (text) => target.kind === 'mealie'
        ? addToMealieFromWall(target.listId, text, WALL_SHOPPING_TTL_MS)
        : addToTodoListFromWall(target.listId, text, t('wallAdd.failed'))}
      keepKey={`${target.kind}:${target.listId}`}
      onClose={() => setAdding(false)}
    />
  );

  if (grocery.state !== 'ready' || rows.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: P(36), height: '100%', padding: pad, fontFamily: bodyFont, color: 'var(--fmp-text)' }}>
        {/* Sized to its words, not the screen: at full height it pushed Add down under the screen dots. */}
        <div style={{ minHeight: 0, width: '100%' }}>
          <GroceryEmpty grocery={grocery} fontSize={P(40)} canAdd={grocery.state === 'ready' && Boolean(addButton)} />
        </div>
        {/* Nothing left to get, and the wall can add the first thing. */}
        {grocery.state === 'ready' && addButton}
        {sheet}
      </div>
    );
  }

  const title = listName ?? t('meal-planner.grocery.thisWeek');
  const sub = [
    ...(week && !listName ? [formatDayRange(fromISODate(week.start), fromISODate(week.end), locale)] : []),
    t('meal-planner.grocery.toGet', { count: list.left }),
    ...(list.got > 0 ? [t('meal-planner.grocery.got', { count: list.got })] : []),
  ].join(' · ');

  const rowView = (r: WallGroceryFlatRow, measuring: boolean) => {
    const { item } = r;
    const words = (
      <>
        <span style={{ color: 'var(--fmp-text)', textDecoration: item.checked ? 'line-through' : undefined, minWidth: 0 }}>
          {item.text}
          {item.note && <span style={{ color: 'var(--fmp-text-3)', fontSize: '0.85em' }}> &middot; {item.note}</span>}
        </span>
        {item.amount && <span style={{ color: 'var(--fmp-text-3)', marginLeft: 'auto', paddingLeft: R(12), whiteSpace: 'nowrap' }}>{item.amount}</span>}
      </>
    );
    const line: CSSProperties = {
      display: 'flex', alignItems: 'center', gap: R(18), minHeight: R(54), width: '100%',
      borderBottom: '1px solid var(--fmp-border-sub)', fontSize: R(27), lineHeight: 1.2, opacity: item.checked ? 0.45 : 1,
    };
    const head = r.heading && (
      <div style={{ display: 'flex', alignItems: 'center', gap: R(12), margin: `${R(20)}px 0 ${R(6)}px` }}>
        {r.icon && (
          <svg viewBox="0 0 24 24" fill="none" stroke="var(--fmp-accent)" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ width: R(30), height: R(30), flexShrink: 0 }} aria-hidden="true">
            <path d={r.icon} />
          </svg>
        )}
        <span style={{ ...SECTION_LABEL, fontSize: R(22) }}>{r.heading}</span>
        {/* What is still to get in the group, like the count above: an item ticked here and still drawn is got. */}
        <span style={{ fontSize: R(22), color: 'var(--fmp-text-3)', marginLeft: 'auto' }}>{r.left}</span>
      </div>
    );
    const body = !tappable || measuring
      ? (
        <div data-testid={measuring ? undefined : 'fmp-grocery-item'} style={line}>
          {tappable && <TapCheckbox checked={item.checked} color={accent} size={Math.round(R(38))} />}
          {words}
        </div>
      )
      : (
        <button
          type="button"
          {...wallRowPressProps}
          data-testid="fmp-grocery-item"
          role="checkbox"
          aria-checked={item.checked}
          aria-label={t('meal-planner.grocery.tickAria', { item: item.text })}
          onClick={() => { noteTick(); grocery.tick(item); }}
          // `font` first: a shorthand after the row's size would reset it.
          style={{ font: 'inherit', background: 'none', border: 0, padding: 0, color: 'inherit', textAlign: 'left', cursor: 'pointer', touchAction: 'pan-y', ...line }}
        >
          <TapCheckbox checked={item.checked} pressed={grocery.pressed === item.id} color={accent} size={Math.round(R(38))} />
          {words}
        </button>
      );
    return <div key={item.id}>{head}{body}</div>;
  };

  const page = pages?.[Math.min(index, pageCount - 1)] ?? null;

  return (
    <div
      data-testid="fmp-grocery"
      data-grocery-pages={pageCount}
      {...(tappable ? BROWSE_HOLD_ATTR : {})}
      style={{
        display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden',
        padding: `${P(56)}px ${P(56)}px ${P(52)}px`, fontFamily: bodyFont,
        // The tick boxes draw in the module's ink; on a light theme that has to be the theme's text, not white.
        '--module-ink': 'var(--fmp-text)',
      } as CSSProperties}
    >
      <div style={{ marginBottom: P(14), flexShrink: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: P(20) }}>
        <div style={{ minWidth: 0 }}>
          {showTitle && <div style={{ fontFamily: headerFont, fontSize: P(64), lineHeight: 1, color: 'var(--fmp-text)' }}>{title}</div>}
          <div data-testid="fmp-grocery-counts" style={{ fontSize: P(27), color: 'var(--fmp-text-3)', marginTop: showTitle ? P(12) : 0 }}>{sub}</div>
        </div>
        {pageCount > 1 && !scroll && (
          <span data-testid="fmp-grocery-page" style={{ fontSize: P(27), color: 'var(--fmp-text-3)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {t('meal-planner.grocery.page', { page: index + 1, pages: pageCount })}
          </span>
        )}
        {addButton}
      </div>
      <div ref={areaRef} style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}>
        {scroll ? (
          <WallScroller
            enabled
            backLabel={t('wallScroll.backToTop')}
            {...wallScrollLook(s)}
            frameStyle={{ height: '100%' }}
            testId="fmp-grocery-scroll"
          >
            {/* Every page, one under the other: at rest the first is where it always was. */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: R(24), visibility: pages ? undefined : 'hidden' }}>
              {(pages ?? []).map((pg, p) => (
                <div key={p} style={{ display: 'flex', gap: P(44) }}>
                  {Array.from({ length: cols }, (_, c) => (
                    <div key={c} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                      {(pg[c] ?? []).map((i) => rowView(rows[i], false))}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </WallScroller>
        ) : (
          <div style={{ display: 'flex', gap: P(44), height: '100%', visibility: page ? undefined : 'hidden' }}>
            {Array.from({ length: cols }, (_, c) => (
              <div key={c} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                {(page?.[c] ?? []).map((i) => rowView(rows[i], false))}
              </div>
            ))}
          </div>
        )}
        {/* One column of every row, for the heights the pages are cut from. */}
        <div
          ref={measureRef}
          aria-hidden="true"
          inert
          style={{
            position: 'absolute', top: 0, left: 0, width: `calc((100% - ${P(44) * (cols - 1)}px) / ${cols})`,
            visibility: 'hidden', pointerEvents: 'none', display: 'flex', flexDirection: 'column',
          }}
        >
          {rows.map((r) => rowView(r, true))}
        </div>
      </div>
      {sheet}
    </div>
  );
}
