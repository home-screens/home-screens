'use client';

import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import type { TodoConfig, TodoCompletedPlacement, ModuleStyle } from '@/types/config';
import type { TodoList, TodoListItem } from '@/types/todos';
import type { FamilyMember } from '@/types/family';
import ModuleWrapper from './ModuleWrapper';
import { ModuleEmptyState, ModuleNotUpdatingState } from './ModuleStates';
import { useFitCount } from './shared/useFitCount';
import { MoreLine as SharedMoreLine } from './shared/MoreLine';
import { TEXT_OPACITY, DIVIDER, ink, hasAccentColor } from '@/lib/constants';
import { UNDO_WINDOW_MS } from '@/lib/undo-window';
import { TapCheckbox, TAP_CHECKBOX_ACCENT } from './shared/TapCheckbox';
import { wallRowPress } from './shared/wallPress';
import { usePressedKey } from './shared/usePressedKey';
import { WallScroller } from './shared/WallScroller';
import { useScrolledFromTop } from './shared/useScrolledFromTop';
import { smallWallScrollLook } from './shared/wallScrollLook';
import { wallScrollOn } from '@/lib/wall-scroll-views';
import { useScaledFontSize } from '@/hooks/useScaledFontSize';
import { useTranslate, useFormattingLocale, type TranslateFn } from '@/i18n';
import { classifyDue, formatDueLabel, localISODate } from '@/lib/todo-due-labels';
import { useFetchData } from '@/hooks/useFetchData';
import { useTZClock } from '@/hooks/useTZClock';
import { useOptimisticMutation } from '@/hooks/useOptimisticMutation';
import { displayFetch } from '@/lib/display-fetch';
import { todoListsUrl, familyUrl, FETCH_KEY_REGISTRY } from '@/lib/fetch-keys';
import { sendTodoWrite, updateItemRequest, TODO_LISTS_TTL_MS, type TodoListsPayload } from '@/lib/todo-client';
import { getUniqueInitials, memberInitials } from '@/lib/family-avatar';
import { MemberBadge } from './shared/MemberBadge';
import { parseIsoDate } from '@/lib/iso-date';
import { todoCardAdds } from '@/lib/todo-wall';
import { WallAddRow } from './shared/WallAddRow';
import { WallAddSheet, type WallAddResult } from './shared/WallAddSheet';
import { addToTodoListFromWall } from './shared/wallListAdd';
import { ModuleTitleRow, TITLE_ROW_RIGHT_EM } from './shared/ModuleTitleRow';

import { mixSafe } from '@/lib/color-mix-safe';
/** Members change about never; one poll a minute keeps initials current. */
const MEMBERS_TTL_MS = FETCH_KEY_REGISTRY['family']?.ttlMs ?? 60_000;
/** Initials shown per item before the "+N" bubble (the five-plus-members rule). */
const MAX_INITIALS = 2;
/** Width of the ring that separates overlapping initial bubbles, in px. */
const RING_PX = 2;
/** The all-done green: a filled ring and its label, the same on every card. */
const ALL_DONE_GREEN = '#22c55e';
/** Overdue chips take the warning amber from the phone surface. */
const OVERDUE_AMBER = '#f59e0b';

/** How many open items the focus and progress views name before "and N more". */
const FOCUS_ITEMS = 3;

/** How long a row the wall just added (or found already there) glows on the card behind the add sheet. */
const FRESH_MS = 2_500;
/** The glow on a row the wall found already on the list: the warning amber, not the accent of something new. */
const ALREADY_AMBER = '#facc15';

/** localStorage flag: the "tap a box" hint has been shown on this display. */
const TAP_HINT_SEEN_KEY = 'hs:todo-tap-hint-seen';
const TAP_HINT_SHOW_MS = 4_000;
const TAP_HINT_FADE_MS = 1_200;

type FamilyPayload = { members: FamilyMember[] };

const NO_MEMBERS: ReadonlyMap<string, FamilyMember> = new Map();

/**
 * One-time hint for a tappable list: shown on the first interactive render
 * of this display, fades after a few seconds, and never comes back (a flag
 * in localStorage, so a Chromium restart doesn't replay it). Dismissed early
 * by the first tap. Storage can be unavailable (private mode, blocked site
 * data); every access is guarded and the hint simply stays off.
 */
function useTapHint(enabled: boolean): { phase: 'hidden' | 'shown' | 'fading'; dismiss: () => void } {
  const [phase, setPhase] = useState<'hidden' | 'shown' | 'fading'>('hidden');
  useEffect(() => {
    if (!enabled) return;
    try {
      if (localStorage.getItem(TAP_HINT_SEEN_KEY)) return;
      localStorage.setItem(TAP_HINT_SEEN_KEY, '1');
    } catch {
      return;
    }
    setPhase('shown');
    const fade = setTimeout(() => setPhase('fading'), TAP_HINT_SHOW_MS);
    const hide = setTimeout(() => setPhase('hidden'), TAP_HINT_SHOW_MS + TAP_HINT_FADE_MS);
    return () => { clearTimeout(fade); clearTimeout(hide); };
  }, [enabled]);
  const dismiss = useCallback(() => setPhase('hidden'), []);
  return { phase, dismiss };
}

interface TodoModuleProps {
  config: TodoConfig;
  style: ModuleStyle;
  /** Instance address, threaded by ScreenRenderer. Present only on the display. */
  displayId?: string;
  screenId?: string;
  moduleId?: string;
  /** The display's IANA timezone (Settings), applied to every module by buildModuleProps. */
  timezone?: string;
}

// ─── Pure helpers ───

/**
 * Order items for the wall: done items sink, stay put, or leave. `held` keeps
 * rows just ticked or unticked on the wall where they were (item id to the
 * done-ness they are placed by), so the row under a finger does not change
 * between two quick taps.
 */
export function arrangeItems(
  items: TodoListItem[],
  placement: TodoCompletedPlacement | undefined,
  held: Readonly<Record<string, boolean>> = {},
): TodoListItem[] {
  const placedDone = (it: TodoListItem) => (Object.prototype.hasOwnProperty.call(held, it.id) ? held[it.id] : it.completed);
  if (placement === 'hidden') return items.filter((it) => !placedDone(it));
  if (placement === 'inline') return items;
  // `bottom` (the default): open first, then done, each group in store order.
  return [...items.filter((it) => !placedDone(it)), ...items.filter((it) => placedDone(it))];
}

type DueTone = 'overdue' | 'today' | 'neutral';

/**
 * The chip for a due date, from the helper the phone uses so the two agree:
 * Overdue (never for a done item), Today, Tomorrow, the short weekday inside
 * the coming week, else a short date.
 */
export function describeDue(
  dueDate: string,
  now: Date,
  t: TranslateFn,
  locale: string,
  completed = false,
): { label: string; tone: DueTone } | null {
  if (!parseIsoDate(dueDate)) return null;
  const todayISO = localISODate(now);
  const kind = classifyDue(dueDate, todayISO, completed);
  const label = formatDueLabel(
    dueDate,
    todayISO,
    locale,
    { today: t('todo.due.today'), tomorrow: t('todo.due.tomorrow'), overdue: t('todo.due.overdue') },
    completed,
  );
  return { label, tone: kind === 'overdue' ? 'overdue' : kind === 'today' ? 'today' : 'neutral' };
}

function countDone(items: TodoListItem[]): { done: number; total: number } {
  let done = 0;
  for (const it of items) if (it.completed) done++;
  return { done, total: items.length };
}

// ─── Small presentational pieces ───

/** The static check glyph: an em-sized box so it follows the fitted type. */
function CheckIcon({ done, color, size = '1.2em' }: { done: boolean; color: string; size?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 18 18" className="shrink-0" aria-hidden="true">
      {done ? (
        <>
          <rect x="1" y="1" width="16" height="16" rx="4" fill={color} />
          {/* White for contrast on the accent-filled box: chip ink, not card ink. */}
          <path d="M5.5 9.5L7.5 11.5L12.5 6.5" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      ) : (
        <rect x="1" y="1" width="16" height="16" rx="4" fill="none" stroke={ink(0.35)} strokeWidth="1.5" />
      )}
    </svg>
  );
}

/** Filled green check ring plus "All done", replacing a count wherever one sits. */
function AllDoneBadge({ label, size = 1 }: { label: string; size?: number }) {
  return (
    <span
      data-testid="todo-all-done"
      className="inline-flex items-center font-semibold whitespace-nowrap"
      style={{ gap: '0.32em', fontSize: `${0.8 * size}em`, color: ALL_DONE_GREEN }}
    >
      <span
        className="inline-flex items-center justify-center rounded-full shrink-0"
        style={{ width: '1.1em', height: '1.1em', backgroundColor: ALL_DONE_GREEN }}
        aria-hidden="true"
      >
        <svg width="0.7em" height="0.7em" viewBox="0 0 24 24" fill="none">
          {/* White on the green fill: chip ink, not card ink. */}
          <path d="M5 12.5L10 17.5L19 7" stroke="#fff" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      {label}
    </span>
  );
}

function DueChip({ label, tone, accentColor }: { label: string; tone: DueTone; accentColor: string }) {
  const tint = tone === 'overdue' ? OVERDUE_AMBER : tone === 'today' ? accentColor : undefined;
  return (
    <span
      data-testid="todo-due"
      data-tone={tone}
      className="shrink-0 rounded-full font-bold whitespace-nowrap"
      style={{
        fontSize: '0.5em',
        padding: '0.32em 0.72em',
        // Neutral chips are the card's ink; tinted ones mix the tint with it
        // so they stay legible on a light card too.
        color: tint ? mixSafe(`color-mix(in srgb, ${tint} 70%, ${ink(1)})`) : ink(0.7),
        backgroundColor: tint ? mixSafe(`color-mix(in srgb, ${tint} 22%, transparent)`) : ink(0.1),
      }}
    >
      {label}
    </span>
  );
}

/** Up to two initials in member colours, then a "+N" bubble. */
function Assignees({ ids, members }: { ids: string[]; members: ReadonlyMap<string, FamilyMember> }) {
  // The bubbles have no names beside them, so two people never share a letter.
  const initials = useMemo(() => getUniqueInitials([...members.values()]), [members]);
  const known = ids.map((id) => members.get(id)).filter((m): m is FamilyMember => !!m);
  if (known.length === 0) return null;
  const shown = known.slice(0, MAX_INITIALS);
  const extra = known.length - shown.length;
  const bubble = 'inline-flex items-center justify-center rounded-full shrink-0 font-extrabold';
  const bubbleStyle = { width: '1.12em', height: '1.12em', fontSize: '0.48em', marginLeft: '-0.24em' } as const;
  const ring = `0 0 0 ${RING_PX}px ${ink(0.15)}`;
  return (
    // The ring around each bubble is drawn OUTSIDE its box, and the last
    // bubble sits flush against the row's edge, where the list's own
    // `overflow: hidden` (which keeps part-rows from showing) would slice it
    // flat. `RING_PX` of padding gives the ring its room back.
    <span
      data-testid="todo-assignees"
      className="inline-flex shrink-0"
      style={{ paddingLeft: '0.24em', paddingRight: RING_PX }}
    >
      {shown.map((m) => (
        <MemberBadge
          key={m.id}
          title={m.name}
          initials={initials.get(m.id) ?? memberInitials(m.name)}
          color={m.color}
          fontSize={bubbleStyle.fontSize}
          size={bubbleStyle.width}
          style={{ marginLeft: bubbleStyle.marginLeft, fontWeight: 800, boxShadow: ring }}
        />
      ))}
      {extra > 0 && (
        <span className={bubble} style={{ ...bubbleStyle, backgroundColor: ink(0.15), color: ink(0.7) }}>
          +{extra}
        </span>
      )}
    </span>
  );
}

/** Title row: the list name and either the count or the all-done badge. */
function Header({ title, showTitle, done, total, right, t }: {
  title: string;
  showTitle: boolean;
  done: number;
  total: number;
  /** Replaces the count (the focus view's "N left"). */
  right?: ReactNode;
  t: TranslateFn;
}) {
  const allDone = total > 0 && done === total;
  return (
    <ModuleTitleRow
      title={showTitle ? title : undefined}
      // The badge keeps its own size inside the row's smaller right-hand slot.
      right={allDone ? <AllDoneBadge label={t('todo.allDone')} size={1 / TITLE_ROW_RIGHT_EM} /> : right ?? `${done}/${total}`}
    />
  );
}

/** "Starts fresh every day / week", shown under an all-done list that resets. */
function RepeatLine({ list, t, className = 'mt-auto' }: { list: TodoList; t: TranslateFn; className?: string }) {
  if (list.repeat !== 'daily' && list.repeat !== 'weekly') return null;
  return (
    <div data-testid="todo-repeat" className={className} style={{ fontSize: '0.6em', color: ink(0.45), paddingTop: '0.4em' }}>
      {list.repeat === 'daily' ? t('todo.startsFreshDaily') : t('todo.startsFreshWeekly')}
    </div>
  );
}

// ─── Fitting rows to the box ───
//
// A wall module has no scrollbar, so a list taller than its card would clip
// whichever row fell on the edge in half. The rows that do not fit are
// dropped and an "and N more" line takes the last slot (useFitCount, shared
// with the notes views). Where a finger may scroll the list ("Tap on the
// wall" on), every wall still shows that at rest, with the rest of the rows
// under the line for a swipe to reach: a wall with no touchscreen showed a
// row cut in half and nothing counting the hidden ones.

/** The rows of a to-do `<ul>`, for useFitCount. */
const ROW_SELECTOR = ':scope > li';
/** The same rows measured from the scrolling box around the lists. */
const SCROLL_ROW_SELECTOR = ':scope > ul > li';

function rowsKeyOf(items: TodoListItem[]): string {
  return items.map((it) => `${it.id}:${it.completed ? 1 : 0}:${it.text.length}`).join('|');
}

/** "and N more" under a list that did not fit. */
function MoreLine({ n, t }: { n: number; t: TranslateFn }) {
  return <SharedMoreLine n={n} label={t('todo.andMore', { n })} testId="todo-more" style={{ fontSize: '0.7em', paddingTop: '0.3em' }} />;
}

// ─── Rows ───

/** A row the wall just added, or found already there, glowing for a moment on the card. */
type Fresh = { id: string; tone: 'new' | 'already' };

/** The glow for one row: the accent for something new, amber for something already there, fading out. */
function freshGlow(fresh: Fresh | null, itemId: string, accentColor: string): React.CSSProperties {
  const on = fresh?.id === itemId;
  const tint = fresh?.tone === 'already' ? ALREADY_AMBER : accentColor;
  return {
    backgroundImage: on ? mixSafe(`linear-gradient(90deg, color-mix(in srgb, ${tint} 32%, transparent), transparent 85%)`) : undefined,
    transition: 'background-image 600ms ease',
  };
}

interface RowContext {
  accentColor: string;
  showDueDates: boolean;
  showAssignees: boolean;
  members: ReadonlyMap<string, FamilyMember>;
  now: Date;
  locale: string;
  t: TranslateFn;
  fresh: Fresh | null;
  /** Rows ticked or unticked here a moment ago, kept in place (`arrangeItems`). */
  held: Readonly<Record<string, boolean>>;
}

/** Row contents: the box, the text, then any due chip and initials. */
function RowBody({ item, ctx, tappable, pressed, boxSize }: {
  item: TodoListItem;
  ctx: RowContext;
  tappable: boolean;
  pressed: boolean;
  /** Tap checkbox size in px; the static glyph is em-sized. */
  boxSize?: number;
}) {
  const due = ctx.showDueDates && item.dueDate ? describeDue(item.dueDate, ctx.now, ctx.t, ctx.locale, item.completed) : null;
  return (
    <>
      {tappable ? (
        <TapCheckbox checked={item.completed} pressed={pressed} color={ctx.accentColor} size={boxSize} />
      ) : (
        <CheckIcon done={item.completed} color={ctx.accentColor} />
      )}
      <span
        className="line-clamp-2 flex-1 min-w-0"
        style={{
          lineHeight: 1.2,
          textDecorationLine: item.completed ? 'line-through' : 'none',
          textDecorationColor: item.completed ? ctx.accentColor : undefined,
        }}
      >
        {item.text}
      </span>
      {due && <DueChip label={due.label} tone={due.tone} accentColor={ctx.accentColor} />}
      {ctx.showAssignees && item.assigneeIds && item.assigneeIds.length > 0 && (
        <Assignees ids={item.assigneeIds} members={ctx.members} />
      )}
    </>
  );
}

/** One list row: a tap target when the wall can check it off, a plain row otherwise. */
function Row({ item, listId, ctx, tappable, pressed, onToggle, last, dense }: {
  item: TodoListItem;
  listId: string;
  ctx: RowContext;
  tappable: boolean;
  pressed: boolean;
  onToggle: (listId: string, item: TodoListItem) => void;
  last: boolean;
  /** Board columns: tighter rows and a smaller tap box. */
  dense?: boolean;
}) {
  const borderBottom = last || dense ? 'none' : `1px solid ${DIVIDER.default}`;
  const opacity = item.completed ? TEXT_OPACITY.dim : TEXT_OPACITY.primary;
  if (tappable) {
    return (
      <li data-item-id={item.id} style={{ borderBottom, ...freshGlow(ctx.fresh, item.id, ctx.accentColor) }}>
        <button
          type="button"
          data-testid="todo-item"
          onClick={() => onToggle(listId, item)}
          aria-pressed={item.completed}
          data-pressed={pressed ? '' : undefined}
          {...wallRowPress('flex items-center w-full text-left cursor-pointer select-none transition-colors rounded-lg')}
          style={{
            gap: dense ? '0.4em' : '0.56em',
            padding: dense ? '0.24em 0' : '0.4em 0',
            minHeight: dense ? 44 : 48,
            opacity,
            touchAction: 'pan-y',
            // The pressed row tints while its tap is in flight.
            backgroundColor: pressed ? ink(0.06) : undefined,
            margin: pressed ? '0 -0.5em' : undefined,
            paddingLeft: pressed ? '0.5em' : undefined,
            paddingRight: pressed ? '0.5em' : undefined,
            width: pressed ? 'calc(100% + 1em)' : undefined,
          }}
        >
          <RowBody item={item} ctx={ctx} tappable pressed={pressed} boxSize={dense ? 28 : undefined} />
        </button>
      </li>
    );
  }
  return (
    <li
      data-testid="todo-item"
      data-item-id={item.id}
      className="flex items-center"
      style={{
        gap: dense ? '0.4em' : '0.56em',
        padding: dense ? '0.32em 0' : '0.48em 0',
        minHeight: dense ? undefined : '2.08em',
        borderBottom,
        opacity,
        ...freshGlow(ctx.fresh, item.id, ctx.accentColor),
      }}
    >
      <RowBody item={item} ctx={ctx} tappable={false} pressed={false} />
    </li>
  );
}

// ─── Module ───

export default function TodoModule({ config, style, screenId, moduleId, timezone }: TodoModuleProps) {
  const t = useTranslate('modules');
  const locale = useFormattingLocale();
  const { containerRef, scaledFontSize } = useScaledFontSize(style, 0.06);
  // The card's own element too, to find a row the add sheet just added.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const attachRoot = useCallback((el: HTMLDivElement | null) => {
    rootRef.current = el;
    containerRef(el);
  }, [containerRef]);
  // A black accent (the pre-v2 default) reads as a hole on a dark card once a
  // box is filled; the shared tap-checkbox blue stands in for it.
  const accentColor = hasAccentColor(config.accentColor) ? config.accentColor : TAP_CHECKBOX_ACCENT;
  const view = config.view ?? 'list';
  const placement = config.completedPlacement ?? 'bottom';
  const showDueDates = config.showDueDates !== false;
  const showAssignees = config.showAssignees !== false;

  // Interactive only when opted in AND the renderer threaded the instance
  // address. The editor preview (no screenId/moduleId) stays static. Only the
  // views that draw a checkbox take taps.
  const interactive = !!config.interactive && !!screenId && !!moduleId;
  const tappable = interactive && (view === 'list' || view === 'board');
  // On that same touch wall a finger scrolls the List and Compact views past
  // the rows that fit, instead of the card leaving them out and counting them.
  const scroll = wallScrollOn(!!config.interactive, screenId, moduleId) && (view === 'list' || view === 'compact');
  // An Add row under the list (each column, on the board) opens the add
  // sheet: the same rule the hub holds the wall to (`todoCardAdds`).
  const adds = interactive && todoCardAdds(config);
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Fresh | null>(null);

  const [fetched, fetchError] = useFetchData<TodoListsPayload>(todoListsUrl(), TODO_LISTS_TTL_MS);
  const serverLists = useMemo(() => fetched?.lists ?? [], [fetched]);

  // Optimistic completion overrides (itemId to completed), applied over the
  // polled lists and cleared by the next poll outside the post-write window.
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  // Shared optimistic-mutation runner. Its `pending` set holds ids with a
  // request in flight; polls keep their optimistic value so a response that
  // predates the tap can't flash the old value back.
  const { run: runToggle, pending: pendingRef } = useOptimisticMutation();
  const [pressedId, press] = usePressedKey();
  // After a successful write we hold local state for one poll interval. The
  // lists GET is a plain read, not serialized with the write, so a poll that
  // read the file before our write landed can resolve after the request
  // settles (past the pending guard) and revert the item. Silencing polls for
  // the TTL lets the next fresh poll catch up.
  const overrideUntilRef = useRef<number>(0);

  useEffect(() => {
    if (!fetched) return;
    const reconcile = () => setOverrides((prev) => {
      const next: Record<string, boolean> = {};
      for (const id of pendingRef.current) {
        if (id in prev) next[id] = prev[id];
      }
      // Same keys and values: keep the object so the poll doesn't re-render.
      const prevKeys = Object.keys(prev);
      if (prevKeys.length === Object.keys(next).length && prevKeys.every((k) => next[k] === prev[k])) return prev;
      return next;
    });
    const wait = overrideUntilRef.current - Date.now();
    if (wait <= 0) {
      reconcile();
      return;
    }
    // Inside the window, reconcile when it closes rather than on the next
    // poll: a poll that brings nothing new hands back the same lists and does
    // not run this again, so a change another screen made inside the window
    // would otherwise stay hidden behind the override.
    const timer = setTimeout(reconcile, wait);
    return () => clearTimeout(timer);
    // pendingRef is a stable ref from useOptimisticMutation; listed to satisfy
    // exhaustive-deps without changing when this effect runs.
  }, [fetched, pendingRef]);

  const lists = useMemo<TodoList[]>(() => {
    if (Object.keys(overrides).length === 0) return serverLists;
    return serverLists.map((list) => ({
      ...list,
      items: list.items.map((it) => (it.id in overrides ? { ...it, completed: overrides[it.id] } : it)),
    }));
  }, [serverLists, overrides]);

  const list = useMemo(
    () => (config.listId ? lists.find((l) => l.id === config.listId) ?? null : null),
    [lists, config.listId],
  );

  // The roster is fetched only while some visible item names someone, so a
  // household that never assigns anything never makes the request. Several
  // cards cost one: useFetchData shares a request per URL.
  const visibleLists = view === 'board' ? lists : list ? [list] : [];
  // Shown once per wall, and only where there is a box to tap: an empty card
  // must not use it up for the card beside it, or for this one once it fills.
  const tapHint = useTapHint(tappable && visibleLists.some((l) => l.items.length > 0));
  const needsMembers = showAssignees
    && visibleLists.some((l) => l.items.some((it) => it.assigneeIds && it.assigneeIds.length > 0));
  const [membersData] = useFetchData<FamilyPayload>(needsMembers ? familyUrl() : '', MEMBERS_TTL_MS);
  const members = useMemo<ReadonlyMap<string, FamilyMember>>(
    () => (membersData?.members ? new Map(membersData.members.map((m) => [m.id, m])) : NO_MEMBERS),
    [membersData],
  );

  // A ticked row would sink at once, and a second tap a moment later would
  // land on the row that moved up into its place. Rows ticked or unticked on
  // this card keep their places until the card has been left alone for as
  // long as an Undo is on offer, then all settle together.
  const [held, setHeld] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (Object.keys(held).length === 0) return;
    const timer = setTimeout(() => setHeld({}), UNDO_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [held]);

  const toggle = useCallback(
    (listId: string, item: TodoListItem) => {
      tapHint.dismiss();
      const before = item.completed;
      const next = !before;
      setHeld((prev) => (item.id in prev ? { ...prev } : { ...prev, [item.id]: before }));
      void press(item.id, () => runToggle(item.id, {
        apply: () => setOverrides((prev) => ({ ...prev, [item.id]: next })),
        request: async () => {
          // `sendTodoWrite` primes the shared cache with the lists the write
          // answers with, so sibling todo cards and the next poll see
          // post-write state. Holding local state for one TTL on top of that
          // stops a stale in-flight poll reverting this confirmed flip.
          const { lists } = await sendTodoWrite(
            displayFetch,
            updateItemRequest(listId, item.id, { completed: next }),
            'Failed to update the item',
          );
          const serverItem = lists.find((l) => l.id === listId)?.items.find((it) => it.id === item.id);
          if (serverItem) {
            setOverrides((prev) => ({ ...prev, [item.id]: serverItem.completed }));
          }
          overrideUntilRef.current = Date.now() + TODO_LISTS_TTL_MS;
        },
        // Surgical revert: only this item goes back to what it showed before
        // the tap (the double-tap guard blocks a second flip in between).
        rollback: () => setOverrides((prev) => ({ ...prev, [item.id]: before })),
      }));
    },
    [runToggle, press, tapHint],
  );

  /**
   * One Add from the sheet (`addToTodoListFromWall`). The card scrolls to the
   * row the add landed on and it glows for a moment behind the sheet.
   */
  const addTo = useCallback(async (listId: string, text: string): Promise<WallAddResult> => {
    const { itemId, ...result } = await addToTodoListFromWall(listId, text, t('wallAdd.failed'));
    if (itemId) {
      // A tick held on this card a moment ago must not hide the item being put back.
      setOverrides((prev) => {
        if (!(itemId in prev)) return prev;
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      setFresh({ id: itemId, tone: result.outcome === 'already' ? 'already' : 'new' });
    }
    return result;
  }, [t]);

  // The glowing row comes into view inside a card that scrolls (once the
  // answered lists have drawn it), then the glow fades.
  useEffect(() => {
    if (!fresh) return;
    const rows = rootRef.current?.querySelectorAll<HTMLElement>('[data-item-id]') ?? [];
    const row = Array.from(rows).find((el) => el.dataset.itemId === fresh.id);
    const box = row?.closest<HTMLElement>('[data-wall-scroll="on"]');
    if (!row || !box) return;
    const r = row.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    // The screen may be drawn scaled; scrollTop is in the box's own pixels.
    const scale = b.height > 0 ? box.clientHeight / b.height : 1;
    if (r.bottom > b.bottom) box.scrollTop += (r.bottom - b.bottom) * scale;
    else if (r.top < b.top) box.scrollTop -= (b.top - r.top) * scale;
  }, [fresh, lists]);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setFresh(null), FRESH_MS);
    return () => clearTimeout(timer);
  }, [fresh]);

  // "Today" for the due chips is the household's day, not the Pi's: the
  // shipped image keeps the OS on UTC, so an item due today would read
  // Overdue from early evening onwards otherwise. A ticking clock, because an
  // unchanged poll no longer re-renders the card: "Due today" turns into
  // "Overdue" at midnight without anyone touching the list.
  const now = useTZClock(timezone);
  const ctx: RowContext = { accentColor, showDueDates, showAssignees, members, now, locale, t, fresh, held };

  // First fetch still in flight: a plain card, never a crash.
  if (!fetched && !fetchError) {
    return (
      <ModuleWrapper style={style}>
        <div ref={containerRef} className="h-full" />
      </ModuleWrapper>
    );
  }
  // The first read failed: say so. "Pick a list in the editor" would send
  // someone to fix a setting that is fine.
  if (!fetched) return <ModuleNotUpdatingState style={style} error={fetchError} />;

  const sheetList = addingTo ? lists.find((l) => l.id === addingTo) ?? null : null;
  // The list as this card names it: its heading override, if it has one (a
  // board column always shows the list's own name). A card with its heading
  // hidden says just "Add", and its sheet keeps the name it shows elsewhere.
  const shownName = (target: TodoList) => (view === 'board' ? target.name : config.title?.trim() || target.name);
  const namesList = view !== 'board' && config.showTitle !== false;
  // The list was removed while the sheet was open: it closes rather than adding to nothing.
  const sheet = adds && sheetList && (
    <WallAddSheet
      listName={shownName(sheetList)}
      aside={t('todo.nLeft', { n: sheetList.items.filter((it) => !it.completed).length })}
      accent={accentColor}
      onAdd={(text) => addTo(sheetList.id, text)}
      keepKey={`todo:${sheetList.id}`}
      onClose={() => setAddingTo(null)}
    />
  );
  const addRow = (target: TodoList, size: 'regular' | 'small' = 'regular') => adds && (
    <WallAddRow
      label={namesList ? t('wallAdd.rowLabel', { list: shownName(target) }) : t('wallAdd.rowShort')}
      accent={view === 'board' ? target.color || accentColor : accentColor}
      size={size}
      testId={`todo-add-${target.id}`}
      onPress={() => { tapHint.dismiss(); setAddingTo(target.id); }}
    />
  );

  const shell = (body: ReactNode) => (
    <ModuleWrapper style={style}>
      <div
        ref={attachRoot}
        data-testid="todo-module"
        data-view={view}
        className="flex flex-col h-full relative"
        style={{ fontSize: `${scaledFontSize}px` }}
      >
        {body}
        {tappable && tapHint.phase !== 'hidden' && (
          <div
            data-testid="todo-tap-hint"
            role="status"
            className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full font-semibold pointer-events-none"
            style={{
              // Above the Add row, which it would otherwise cover for its first seconds.
              bottom: adds ? '2.8em' : '0.4em',
              fontSize: '0.8em',
              padding: '0.45em 1.1em',
              // A light pill with its own dark text, readable on any card: chip ink.
              color: '#111',
              backgroundColor: 'rgba(255,255,255,0.92)',
              boxShadow: '0 8px 24px rgba(0,0,0,0.4)',
              opacity: tapHint.phase === 'fading' ? 0 : 1,
              transition: `opacity ${TAP_HINT_FADE_MS}ms ease`,
            }}
          >
            {t('todo.tapHint')}
          </div>
        )}
        {sheet}
      </div>
    </ModuleWrapper>
  );

  if (view === 'board') {
    if (lists.length === 0) {
      return <ModuleEmptyState style={style} type="todo" message={t('todo.noListsYet')} />;
    }
    return shell(
      <BoardView
        lists={lists}
        placement={placement}
        ctx={ctx}
        tappable={tappable}
        pressedId={pressedId}
        onToggle={toggle}
        fontPx={scaledFontSize}
        addRow={adds ? (l) => addRow(l, 'small') : undefined}
      />,
    );
  }

  if (!list) {
    return <ModuleEmptyState style={style} type="todo" message={t('todo.pickAList')} />;
  }
  if (list.items.length === 0) {
    if (!adds) return <ModuleEmptyState style={style} type="todo" message={t('todo.noTasksYet')} />;
    // A wall that can add says so, rather than sending everyone to the phone.
    return shell(
      <>
        <Header title={config.title?.trim() || list.name} showTitle={config.showTitle !== false} done={0} total={0} right={<></>} t={t} />
        <div data-testid="todo-empty-add" className="flex flex-col flex-1 min-h-0 items-center justify-center text-center" style={{ gap: '0.3em' }}>
          <div className="font-semibold" style={{ fontSize: '1em' }}>{t('wallAdd.emptyTitle', { list: shownName(list) })}</div>
          <div style={{ fontSize: '0.72em', color: ink(0.55) }}>{t('wallAdd.emptyHint')}</div>
        </div>
        {addRow(list)}
      </>,
    );
  }

  const viewProps: ViewProps = {
    list,
    title: config.title?.trim() || list.name,
    showTitle: config.showTitle !== false,
    placement,
    accentColor,
    t,
  };

  if (view === 'focus') return shell(<FocusView {...viewProps} />);
  if (view === 'progress') return shell(<ProgressView {...viewProps} />);
  if (view === 'compact') return shell(<CompactView {...viewProps} fontPx={scaledFontSize} scroll={scroll} fresh={fresh} addRow={addRow(list, 'small')} />);
  return shell(
    <ListView {...viewProps} ctx={ctx} tappable={tappable} pressedId={pressedId} onToggle={toggle} fontPx={scaledFontSize} scroll={scroll} addRow={addRow(list)} />,
  );
}

// ─── Views ───

interface ViewProps {
  list: TodoList;
  title: string;
  showTitle: boolean;
  placement: TodoCompletedPlacement;
  accentColor: string;
  t: TranslateFn;
}

interface TappableViewProps extends ViewProps {
  ctx: RowContext;
  tappable: boolean;
  pressedId: string | null;
  onToggle: (listId: string, item: TodoListItem) => void;
}

interface FittedListProps {
  /** Module font size in px; the room kept for "and N more" is measured from it. */
  fontPx: number;
  /** Taps on: "and N more" at rest, and a finger scrolls on to the rest; the list goes back to the top by itself. */
  scroll: boolean;
  /** The Add row (`WallAddRow`), at the card's foot under the rows; nothing when the wall can't add. */
  addRow?: ReactNode;
}

/** The Add row at the foot of a card, under the rows and any "starts fresh" line. */
function AddRowSlot({ addRow, below }: { addRow: ReactNode; below: boolean }) {
  if (!addRow) return null;
  // Under the "starts fresh" line, which already sits at the foot; otherwise pushed there itself.
  return <div className={below ? 'shrink-0' : 'mt-auto shrink-0'}>{addRow}</div>;
}

/**
 * The rows that fit and their "and N more" line, and where taps are on, the
 * rest below that line for a swipe to reach. `fitRef` is what useFitCount
 * measures: the list itself, or the scrolling box around the lists.
 */
function Rows({ fitRef, scroll, accentColor, t, testId, children, rest, more }: {
  fitRef: React.RefObject<HTMLElement | null>;
  scroll: boolean;
  accentColor: string;
  t: TranslateFn;
  testId: string;
  /** The rows that fit. */
  children: ReactNode;
  /** The rows after them, which only a scrolling list draws. */
  rest: ReactNode;
  more: number;
}) {
  const look = useMemo(() => smallWallScrollLook(accentColor), [accentColor]);
  // The rest shows once a finger moves the list, never in the room under the line at rest.
  const moved = useScrolledFromTop(fitRef, scroll);
  if (!scroll) {
    return (
      <>
        <ul ref={fitRef as React.RefObject<HTMLUListElement | null>} className="relative flex flex-col min-h-0 overflow-hidden">{children}</ul>
        <MoreLine n={more} t={t} />
      </>
    );
  }
  return (
    <WallScroller enabled boxRef={fitRef as React.RefObject<HTMLDivElement | null>} backLabel={t('wallScroll.backToTop')} {...look} testId={testId}>
      <ul className="relative flex flex-col">{children}</ul>
      {more > 0 && <MoreLine n={more} t={t} />}
      {more > 0 && <ul data-rest="" className="relative flex flex-col" style={{ visibility: moved ? 'visible' : 'hidden' }}>{rest}</ul>}
    </WallScroller>
  );
}

function ListView({ list, title, showTitle, placement, accentColor, ctx, tappable, pressedId, onToggle, fontPx, scroll, addRow }: TappableViewProps & FittedListProps) {
  const { done, total } = countDone(list.items);
  const items = arrangeItems(list.items, placement, ctx.held);
  const allDone = total > 0 && done === total;
  const fitRef = useRef<HTMLElement>(null);
  const visible = useFitCount(fitRef, rowsKeyOf(items), fontPx * 1.3, { itemSelector: scroll ? SCROLL_ROW_SELECTOR : ROW_SELECTOR });
  const shown = visible === null ? items : items.slice(0, visible);
  const more = items.length - shown.length;
  const row = (item: TodoListItem, last: boolean) => (
    <Row key={item.id} item={item} listId={list.id} ctx={ctx} tappable={tappable} pressed={pressedId === item.id} onToggle={onToggle} last={last} />
  );
  return (
    <>
      <Header title={title} showTitle={showTitle} done={done} total={total} t={ctx.t} />
      <Rows
        fitRef={fitRef}
        scroll={scroll}
        accentColor={accentColor}
        t={ctx.t}
        testId="todo-list-scroll"
        more={more}
        rest={items.slice(shown.length).map((item, i, rest) => row(item, i === rest.length - 1))}
      >
        {shown.map((item, i) => row(item, i === shown.length - 1))}
      </Rows>
      {allDone && <RepeatLine list={list} t={ctx.t} />}
      <AddRowSlot addRow={addRow} below={allDone && list.repeat !== 'never'} />
    </>
  );
}

function FocusView({ list, title, showTitle, placement, accentColor, t }: ViewProps) {
  const { done, total } = countDone(list.items);
  const allDone = total > 0 && done === total;
  const open = list.items.filter((it) => !it.completed);
  // The next three open items; once everything is done the finished items
  // stand in (struck through) so the card never goes blank, unless hidden.
  const pool = open.length > 0 ? open : arrangeItems(list.items, placement);
  const shown = pool.slice(0, FOCUS_ITEMS);
  const more = pool.length - shown.length;
  const sizes = ['1.55em', '1.15em', '1.15em'];
  const weights = [700, 600, 600];
  const opacities = [1, 0.85, 0.6];
  const pct = total > 0 ? (done / total) * 100 : 0;
  return (
    <>
      <Header
        title={title}
        showTitle={showTitle}
        done={done}
        total={total}
        right={t('todo.nLeft', { n: open.length })}
        t={t}
      />
      {!allDone && (
        <div className="font-bold uppercase" style={{ fontSize: '0.6em', letterSpacing: '0.12em', color: ink(0.5), marginBottom: '0.32em' }}>
          {t('common.upNext')}
        </div>
      )}
      <div className="flex flex-col min-h-0 overflow-hidden">
        {shown.map((item, i) => (
          <div
            key={item.id}
            data-testid="todo-item"
            className="line-clamp-2"
            style={{
              fontSize: sizes[i],
              fontWeight: weights[i],
              opacity: item.completed ? TEXT_OPACITY.dim : opacities[i],
              lineHeight: 1.15,
              letterSpacing: '-0.02em',
              marginBottom: '0.36em',
              textDecorationLine: item.completed ? 'line-through' : 'none',
              textDecorationColor: item.completed ? accentColor : undefined,
            }}
          >
            {item.text}
          </div>
        ))}
      </div>
      <div className="mt-auto flex flex-col" style={{ gap: '0.4em', paddingTop: '0.4em' }}>
        {more > 0 && (
          <div style={{ fontSize: '0.7em', color: ink(0.5) }}>{t('todo.andMore', { n: more })}</div>
        )}
        {allDone && <RepeatLine list={list} t={t} className="" />}
        <div
          style={{ height: '0.24em', borderRadius: '0.12em', backgroundColor: ink(0.14), overflow: 'hidden' }}
          aria-hidden="true"
        >
          <div style={{ height: '100%', width: `${pct}%`, backgroundColor: allDone ? ALL_DONE_GREEN : accentColor, transition: 'width 300ms ease' }} />
        </div>
      </div>
    </>
  );
}

function ProgressView({ list, title, showTitle, placement, accentColor, t }: ViewProps) {
  const { done, total } = countDone(list.items);
  const allDone = total > 0 && done === total;
  // The open items by name; once everything is done the finished ones stand
  // in (struck through) so the card never goes blank, unless hidden.
  const open = list.items.filter((it) => !it.completed);
  const pool = open.length > 0 ? open : arrangeItems(list.items, placement);
  const named = pool.slice(0, FOCUS_ITEMS);
  const more = pool.length - named.length;
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const frac = total > 0 ? done / total : 0;
  return (
    <div className="flex flex-col items-center text-center h-full">
      {/* The ring and its captions read as one centred block: packed to the
          top they leave the whole lower half of a tall card empty. The
          repeat line stays under them, at the bottom of the card. */}
      <div className="flex flex-1 min-h-0 w-full flex-col items-center justify-center">
      <div className="relative shrink-0" style={{ width: '7.6em', height: '7.6em', marginBottom: '0.48em' }}>
        <svg viewBox="0 0 100 100" className="w-full h-full" style={{ transform: 'rotate(-90deg)' }} aria-hidden="true">
          <circle cx="50" cy="50" r={radius} stroke={ink(0.14)} strokeWidth="10" fill="none" />
          <circle
            cx="50"
            cy="50"
            r={radius}
            stroke={allDone ? ALL_DONE_GREEN : accentColor}
            strokeWidth="10"
            fill="none"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - frac)}
            style={{ transition: 'stroke-dashoffset 300ms ease' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="tabular-nums" style={{ fontSize: '2em', fontWeight: 800, lineHeight: 1, letterSpacing: '-0.03em' }}>
            {done}
            <span style={{ fontSize: '0.5em', opacity: 0.5, margin: '0 0.12em', fontWeight: 400 }}>{t('todo.of')}</span>
            {total}
          </span>
          {allDone ? (
            <span style={{ marginTop: '0.24em' }}><AllDoneBadge label={t('todo.allDone')} size={0.75} /></span>
          ) : (
            <span style={{ fontSize: '0.6em', color: ink(0.55), marginTop: '0.24em' }}>{t('todo.done')}</span>
          )}
        </div>
      </div>
      {showTitle && (
        <div className="font-semibold truncate max-w-full" style={{ fontSize: '1.1em' }}>{title}</div>
      )}
      {named.length > 0 && (
        <div style={{ fontSize: '0.68em', color: ink(0.6), marginTop: '0.32em', lineHeight: 1.5 }}>
          <span className="line-clamp-2">
            {named.map((it, i) => (
              <span
                key={it.id}
                data-testid="todo-item"
                style={{ textDecorationLine: it.completed ? 'line-through' : 'none', textDecorationColor: it.completed ? accentColor : undefined }}
              >
                {it.text}{i < named.length - 1 ? ', ' : ''}
              </span>
            ))}
          </span>
          {more > 0 && <div>{t('todo.andMore', { n: more })}</div>}
        </div>
      )}
      </div>
      {allDone && <RepeatLine list={list} t={t} className="" />}
    </div>
  );
}

function CompactView({ list, title, showTitle, placement, accentColor, t, fontPx, scroll, addRow, fresh = null }: ViewProps & FittedListProps & { fresh?: Fresh | null }) {
  const { done, total } = countDone(list.items);
  const allDone = total > 0 && done === total;
  const items = arrangeItems(list.items, placement);
  const fitRef = useRef<HTMLElement>(null);
  const visible = useFitCount(fitRef, rowsKeyOf(items), fontPx * 1.1, { itemSelector: scroll ? SCROLL_ROW_SELECTOR : ROW_SELECTOR });
  const shown = visible === null ? items : items.slice(0, visible);
  const more = items.length - shown.length;
  const row = (item: TodoListItem) => (
      <li
        key={item.id}
        data-testid="todo-item"
        data-item-id={item.id}
        className="flex items-center"
        style={{ gap: '0.4em', padding: '0.28em 0', fontSize: '0.85em', opacity: item.completed ? TEXT_OPACITY.secondary : TEXT_OPACITY.primary, ...freshGlow(fresh, item.id, accentColor) }}
      >
        <span
          className="rounded-full shrink-0"
          style={{ width: '0.32em', height: '0.32em', backgroundColor: item.completed ? ink(0.35) : accentColor }}
          aria-hidden="true"
        />
        <span
          className="truncate"
          style={{ lineHeight: 1.2, textDecorationLine: item.completed ? 'line-through' : 'none', textDecorationColor: item.completed ? accentColor : undefined }}
        >
          {item.text}
        </span>
      </li>
  );
  return (
    <>
      <Header title={title} showTitle={showTitle} done={done} total={total} t={t} />
      <Rows fitRef={fitRef} scroll={scroll} accentColor={accentColor} t={t} testId="todo-compact-scroll" more={more} rest={items.slice(shown.length).map(row)}>
        {shown.map(row)}
      </Rows>
      {allDone && <RepeatLine list={list} t={t} />}
      <AddRowSlot addRow={addRow} below={allDone && list.repeat !== 'never'} />
    </>
  );
}

/**
 * One list of the board. Its rows are fitted to the column like the List
 * view's: a tall board shows every item there is room for, and a short one
 * drops the rows that would be cut in half and counts them.
 */
function BoardColumn({ list, placement, ctx, tappable, pressedId, onToggle, fontPx, addRow }: {
  list: TodoList;
  placement: TodoCompletedPlacement;
  ctx: RowContext;
  tappable: boolean;
  pressedId: string | null;
  onToggle: (listId: string, item: TodoListItem) => void;
  fontPx: number;
  /** The column's Add row, at its foot so every column's lines up. */
  addRow?: (list: TodoList) => ReactNode;
}) {
  const { done, total } = countDone(list.items);
  const allDone = total > 0 && done === total;
  const items = arrangeItems(list.items, placement, ctx.held);
  const ulRef = useRef<HTMLUListElement>(null);
  // Room for the column's own "and N more": 0.62em type and its 0.24em gap.
  const visible = useFitCount(ulRef, `${rowsKeyOf(items)}#${tappable}`, fontPx * 1.1, { itemSelector: ROW_SELECTOR });
  const shown = visible === null ? items : items.slice(0, visible);
  const more = items.length - shown.length;
  return (
    <div data-testid="todo-board-column" className="flex flex-col flex-1 min-w-0 min-h-0">
      <div
        className="flex items-center shrink-0"
        style={{ gap: '0.4em', marginBottom: '0.4em', paddingBottom: '0.4em', borderBottom: `2px solid ${ink(0.14)}` }}
      >
        <span
          className="rounded-full shrink-0"
          style={{ width: '0.48em', height: '0.48em', backgroundColor: list.color || ctx.accentColor }}
          aria-hidden="true"
        />
        <span className="font-bold truncate flex-1" style={{ fontSize: '0.95em' }}>{list.name}</span>
        {allDone ? (
          <AllDoneBadge label={ctx.t('todo.allDone')} size={0.78} />
        ) : (
          <span className="tabular-nums shrink-0" style={{ fontSize: '0.62em', color: ink(0.55) }}>
            {ctx.t('todo.nLeft', { n: total - done })}
          </span>
        )}
      </div>
      <ul ref={ulRef} className="flex flex-col min-h-0 overflow-hidden" style={{ fontSize: '0.82em' }}>
        {shown.map((item, i) => (
          <Row
            key={item.id}
            item={item}
            listId={list.id}
            ctx={ctx}
            tappable={tappable}
            pressed={pressedId === item.id}
            onToggle={onToggle}
            last={i === shown.length - 1}
            dense
          />
        ))}
      </ul>
      {more > 0 && (
        <div className="shrink-0" data-testid="todo-board-more" style={{ fontSize: '0.62em', color: ink(0.45), marginTop: '0.24em' }}>{ctx.t('todo.andMore', { n: more })}</div>
      )}
      <AddRowSlot addRow={addRow?.(list)} below={false} />
    </div>
  );
}

function BoardView({ lists, ...column }: {
  lists: TodoList[];
  placement: TodoCompletedPlacement;
  ctx: RowContext;
  tappable: boolean;
  pressedId: string | null;
  onToggle: (listId: string, item: TodoListItem) => void;
  fontPx: number;
  addRow?: (list: TodoList) => ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0" style={{ gap: '0.96em' }}>
      {lists.map((list) => <BoardColumn key={list.id} list={list} {...column} />)}
    </div>
  );
}
