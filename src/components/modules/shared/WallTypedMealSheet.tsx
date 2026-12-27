'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Check } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { DEFAULT_ACCENT_COLOR, resolveMealWithEntry, toISODate } from '@/lib/meal-constants';
import { mainDishMark, wallPlanWeeks, type WallPlanChange } from '@/lib/meal-plan-wall';
import { resolveFullscreenAccent } from '@/lib/fullscreen-themes';
import { oneLineText } from '@/lib/text-length';
import { TYPED_MEAL_MAX_LENGTH } from '@/lib/typed-meals';
import { mixSafe } from '@/lib/color-mix-safe';
import { BookIcon } from './recipe-book/RecipeBookParts';
import { FMP_WALL_VARS, useMealOverlayTheme, useMealRecipeContext, type MealRecipeContextValue, type MealServingRef } from './MealRecipeContext';
import { keepWords, keptWords } from './keptWords';
import { useWallOverlayScale } from './useWallOverlayScale';
import { useWallTyping } from './useWallTyping';
import { WallOverlay } from './WallOverlay';
import { WallTypingSheet } from './WallTypingSheet';
import { wallPressProps } from './wallPress';
import {
  capitalised, outcomeKey, refusalKeys, useFailureWords, useTapGuard, useWallMenuSend, useWallMenuStatus, useWallMenuWords,
  WALL_MENU_IDLE_MS, WallMenuStatusLine,
} from './wallMenu';

const HEADER_FONT = "var(--font-dm-serif), 'DM Serif Display', Georgia, serif";

/** Where words typed for the menu wait while they are not on it (`keepWords`). */
const KEEP_KEY = 'meal:typed';

/** The words went on the menu: the next "Type a meal" starts empty. */
export function forgetTypedWords(): void {
  keepWords(KEEP_KEY, '');
}

/**
 * "Type a meal": the wall's typing sheet over the recipe picker, for a meal
 * without a recipe. Its key hands the words over and the sheet closes; what
 * happened is said in the picker underneath. Words that did not get onto the
 * menu, or were left in the box, are there again when it next opens.
 */
export function WallTypeMealSheet({ when, onPut, onClose }: { when: string; onPut: (text: string) => void; onClose: () => void }) {
  const t = useTranslate('modules');
  const { P } = useWallOverlayScale();
  const { theme } = useMealOverlayTheme();
  const [startWith] = useState(() => keptWords(KEEP_KEY));
  const typing = useWallTyping({ maxLength: TYPED_MEAL_MAX_LENGTH, capitalize: true, initial: startWith });
  const words = useRef(startWith);
  useEffect(() => { words.current = typing.text; }, [typing.text]);
  useEffect(() => () => keepWords(KEEP_KEY, words.current), []);
  const heading = t('meal-planner.typed.heading');
  return (
    <WallTypingSheet
      label={heading}
      testId="typed-meal-sheet"
      kicker={when}
      title={heading}
      theme={theme}
      accent={resolveFullscreenAccent('', theme, DEFAULT_ACCENT_COLOR)}
      typing={typing}
      placeholder={t('meal-planner.typed.placeholder')}
      actionLabel={t('meal-planner.menu.put')}
      onAction={() => { const text = oneLineText(typing.text); if (text) onPut(text); }}
      onClose={onClose}
    >
      <div style={{ fontSize: P(26), lineHeight: 1.4, color: 'var(--wt-text-2)' }}>{t('meal-planner.typed.hint')}</div>
    </WallTypingSheet>
  );
}

/**
 * What a tap on a typed meal opens. It has no recipe to show, so the sheet
 * goes straight to the menu: have something else, take it off, or keep it.
 * The meal can go from under the sheet (it was just taken off here), so its
 * day and meal of the day are held by the module, not by the row that was
 * tapped (`MealRecipeScope`).
 */
export default function WallTypedMealSheet({ at, onClose }: { at: MealServingRef; onClose: () => void }) {
  const ctx = useMealRecipeContext();
  return ctx ? <TypedSheet ctx={ctx} at={at} onClose={onClose} /> : null;
}

function TypedSheet({ ctx, at, onClose }: { ctx: MealRecipeContextValue; at: MealServingRef; onClose: () => void }) {
  const t = useTranslate('modules');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const { P, w, h } = useWallOverlayScale();
  const { theme, panelStyle } = useMealOverlayTheme();
  const send = useWallMenuSend();
  const failureWords = useFailureWords();
  const guard = useTapGuard();
  const { status, canUndo, show } = useWallMenuStatus();
  const [busy, setBusy] = useState(false);
  const { date, slot } = at;
  const todayISO = toISODate(ctx.now);
  const thisWeek = useMemo(() => wallPlanWeeks(todayISO, ctx.settings.weekStartDay)[0], [todayISO, ctx.settings.weekStartDay]);
  const words = useWallMenuWords(thisWeek);
  const day = words.day(date);
  const when = words.when(date, slot);
  const entry = ctx.plan.find((p) => p.date === date && p.slot === slot);
  const { name, courses } = resolveMealWithEntry(date, slot, ctx.plan, ctx.savedMeals);
  // Only a main dish is taken off here; with it gone (or changed for a recipe on another screen) the sheet offers the rest.
  const typed = entry && mainDishMark(entry).startsWith('t:') ? entry.customText!.trim() : null;

  const run = async (body: WallPlanChange | { undo: string }) => {
    setBusy(true);
    const sent = await send(body);
    setBusy(false);
    if (sent.state === 'cancelled') return;
    guard.hush();
    if (sent.state === 'failed') {
      show('undo' in body
        ? { tone: 'error', title: t('meal-planner.menu.problem.undoFailed'), detail: failureWords(sent.problem), undo: body.undo }
        : { tone: 'error', title: t('meal-planner.typed.offFailed'), detail: failureWords(sent.problem) });
    } else if (sent.state === 'refused') {
      const keys = refusalKeys('undo' in body ? 'moved' : sent.reason);
      show({ tone: keys.tone, title: t(keys.title, { day }) });
    } else if ('undo' in body) {
      show({ tone: 'ok', title: t('meal-planner.menu.undone') });
    } else {
      show({
        tone: 'ok',
        title: capitalised(t(outcomeKey(sent.wall.outcome), { meal: body.text ?? '', when }), locale),
        ...(sent.wall.undo ? { undo: sent.wall.undo } : {}),
      });
    }
  };

  const tap = (act: () => void) => () => { if (!busy && !guard.quiet()) act(); };
  const danger = theme.isDark ? '#f87171' : '#b91c1c';
  const button: CSSProperties = {
    display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: P(4), width: '100%', minHeight: Math.max(44, P(112)), marginTop: P(16), padding: `${P(16)}px ${P(30)}px`,
    borderRadius: P(22), border: `${Math.max(1, P(2))}px solid var(--fmp-border)`, background: 'var(--fmp-surface)', color: 'var(--fmp-text)',
    font: 'inherit', fontSize: P(31), fontWeight: 700, textAlign: 'left', boxSizing: 'border-box', cursor: 'pointer', opacity: busy ? 0.6 : 1,
  };
  const title = capitalised(when, locale);
  const extras = courses.map((c) => c.name).join(', ');
  return (
    <WallOverlay label={title} testId="typed-meal-menu" onClose={onClose} autoCloseMs={WALL_MENU_IDLE_MS} paused={busy}>
      <div
        className="fmp-root"
        onClick={(e) => e.stopPropagation()}
        style={{
          ...panelStyle, ...FMP_WALL_VARS, position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', boxSizing: 'border-box',
          width: Math.min(w - P(80), P(1000)), maxHeight: h - P(60), padding: `${P(44)}px ${P(44)}px ${P(44)}px`,
          borderRadius: P(44), boxShadow: '0 30px 80px rgba(0,0,0,0.5)', cursor: 'default', lineHeight: 1.3, overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: P(28), marginBottom: P(14) }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div data-testid="typed-meal-title" style={{ fontFamily: HEADER_FONT, fontSize: P(58), lineHeight: 1.1, color: 'var(--fmp-text)' }}>{title}</div>
            <div data-testid="typed-meal-name" style={{ fontSize: P(34), marginTop: P(8), color: 'var(--fmp-text-2)', overflowWrap: 'anywhere' }}>{name ?? t('meal-planner.menu.free')}</div>
            {extras && <div style={{ fontSize: P(26), color: 'var(--fmp-text-2)', overflowWrap: 'anywhere' }}>+ {extras}</div>}
          </div>
          <button
            type="button"
            {...wallPressProps}
            data-testid="typed-meal-close"
            aria-label={tCore('actions.close')}
            onClick={onClose}
            style={{
              width: P(92), height: P(92), borderRadius: '50%', border: 0, padding: 0, flexShrink: 0, cursor: 'pointer',
              background: 'var(--fmp-border-sub)', color: 'var(--fmp-text-2)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
          >
            <BookIcon name="x" size={P(46)} />
          </button>
        </div>
        {status && (
          <WallMenuStatusLine status={status} canUndo={canUndo} busy={busy} P={P} onUndo={tap(() => { if (status.undo) void run({ undo: status.undo }); })} />
        )}
        <button
          type="button"
          {...wallPressProps}
          data-testid="typed-meal-else"
          disabled={busy}
          onClick={tap(() => ctx.changeMeal?.(at))}
          style={{ ...button, background: 'var(--fmp-accent)', borderColor: 'transparent', color: 'var(--fmp-on-accent, #fff)' }}
        >
          {t('meal-planner.typed.else')}
          <span style={{ fontSize: P(24), fontWeight: 500 }}>{t('meal-planner.typed.elseDetail')}</span>
        </button>
        {typed !== null && (
          <button
            type="button"
            {...wallPressProps}
            data-testid="typed-meal-off"
            disabled={busy}
            onClick={tap(() => void run({ action: 'off', date, slot, kind: 'main', text: typed }))}
            style={{ ...button, background: 'transparent', color: danger, borderColor: mixSafe(`color-mix(in srgb, ${danger} 40%, transparent)`) }}
          >
            {t('meal-planner.menu.ask.offYes', { day })}
          </button>
        )}
        <button
          type="button"
          {...wallPressProps}
          data-testid="typed-meal-keep"
          onClick={tap(onClose)}
          style={{ ...button, flexDirection: 'row', alignItems: 'center', gap: P(12), fontWeight: 600, minHeight: Math.max(44, P(96)) }}
        >
          {typed === null && <Check size={P(30)} strokeWidth={2.6} aria-hidden="true" />}
          {typed === null ? tCore('actions.done') : t('meal-planner.menu.ask.offNo')}
        </button>
      </div>
    </WallOverlay>
  );
}
