'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Check, ChevronDown, ChevronUp, ListTodo, Monitor, Plus, Smartphone } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { TODO_LIMITS, type TodoList } from '@/types/todos';
import { isListOnTheWall, type ListsOnTheWall } from '@/lib/todo-wall';
import { MEMBER_COLORS } from '@/components/modules/chore-chart/types';
import { readRememberedJson, rememberJson } from '@/lib/device-memory';
import { getLocalizedDayNames } from '@/lib/meal-constants';
import { useTodoLists } from '../hooks/useTodoLists';
import ListsItemRow from './ListsItemRow';
import ListsItemSheet from './ListsItemSheet';
import { FamilySettingsView } from './SettingsSheet';
import { useFamilyData } from '@/hooks/useFamilyData';
import ListsListSheet from './ListsListSheet';
import ListsNewListSheet from './ListsNewListSheet';
import AddBar, { ADD_BAR_HEIGHT } from './AddBar';
import { HIT_TARGET, SHEET_FIELD, chipCountStyle, selectedPillStyle } from './remote-styles';
import PrimaryButton from './PrimaryButton';
import { aboveTabBar } from './remote-tab-layout';
import { showToast } from '../remote-toast';
import { useHouseholdToday } from '../household-clock';
import AtHomePill from './AtHomePill';
import TabHeader, { GearButton } from './TabHeader';
import { LoadFailed } from './RetryButton';
import EmptyState from './EmptyState';

const DONE_COLLAPSED_KEY = 'hs-remote-todo-done-collapsed';

/** The first swatch no list is using yet, so new lists come out distinct. */
function nextListColor(lists: TodoList[]): string {
  const used = new Set(lists.map((l) => l.color));
  return MEMBER_COLORS.find((c) => !used.has(c)) ?? MEMBER_COLORS[lists.length % MEMBER_COLORS.length];
}

function readCollapsed(): Record<string, boolean> {
  const parsed = readRememberedJson(DONE_COLLAPSED_KEY);
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
}

interface ListsTabProps {
  /** Held by RemoteClient so the choice survives a detour through another tab. */
  selectedListId: string | null;
  onSelectList: (id: string | null) => void;
  /** The lists some wall showed when the page was drawn; each read of the lists says again. */
  listsOnWall?: ListsOnTheWall;
}

/**
 * The /remote Lists tab: shared to-do lists from `data/todos.json`. Chips
 * pick a list, rows toggle on tap, the pencil opens the item sheet, the
 * gear opens the list sheet, and the add bar pinned above the tab bar is
 * the fast path for typing a run of items.
 */
export default function ListsTab({ selectedListId, onSelectList, listsOnWall }: ListsTabProps) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const api = useTodoLists({ selectedListId, onSelectList, initialOnWall: listsOnWall });
  const { lists, loaded, loadError, selectedList, onWall: wallLists } = api;
  // The shared roster: a save on the Family screen publishes to this hook,
  // so the Who row and the row initials update without a reload.
  const { members } = useFamilyData();
  const membersById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [familyOpen, setFamilyOpen] = useState(false);
  const [listSheetOpen, setListSheetOpen] = useState(false);
  const [newListOpen, setNewListOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(readCollapsed);

  // The household's day, as the wall labels due dates: "Today" saved from a
  // phone in another zone must not land on a day the wall calls yesterday.
  const todayISO = useHouseholdToday();

  const sensors = useSensors(
    // A small distance so a tap on the handle still counts as a tap, and a
    // hold on touch so a finger dragging the page past the handle scrolls.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const openItems = useMemo(() => selectedList?.items.filter((it) => !it.completed) ?? [], [selectedList]);
  const doneItems = useMemo(() => selectedList?.items.filter((it) => it.completed) ?? [], [selectedList]);
  const total = openItems.length + doneItems.length;
  const allDone = total > 0 && openItems.length === 0;
  // Whether some wall shows this list. Unknown, it is taken to be on the wall.
  const onWall = !selectedList || !wallLists || isListOnTheWall(wallLists, selectedList.id);
  const doneCollapsed = selectedList ? collapsed[selectedList.id] === true : false;

  const toggleDoneGroup = useCallback(() => {
    if (!selectedList) return;
    setCollapsed((prev) => {
      const next = { ...prev, [selectedList.id]: !(prev[selectedList.id] === true) };
      rememberJson(DONE_COLLAPSED_KEY, next);
      return next;
    });
  }, [selectedList]);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event;
      if (!selectedList || !over || active.id === over.id) return;
      const openIds = openItems.map((it) => it.id);
      const activeOpen = openIds.includes(String(active.id));
      // Rows only move within their own group: an open item cannot be
      // dragged into Done, that is what the checkbox is for.
      if (activeOpen !== openIds.includes(String(over.id))) return;
      // Move the dragged item inside the stored order and leave everything
      // else where it is. Submitting [open..., done...] instead would
      // reshuffle a wall module that shows items in stored order.
      const all = selectedList.items.map((it) => it.id);
      const from = all.indexOf(String(active.id));
      const to = all.indexOf(String(over.id));
      if (from === -1 || to === -1) return;
      api.reorderItems(selectedList.id, arrayMove(all, from, to));
    },
    [api, selectedList, openItems],
  );

  // What was just typed goes to the end of the list, which is out of sight on
  // a long one: show it arriving.
  const endOfOpen = useRef<HTMLDivElement>(null);
  const justAdded = useRef<string | null>(null);
  useEffect(() => {
    if (justAdded.current === null || openItems[openItems.length - 1]?.text !== justAdded.current) return;
    justAdded.current = null;
    endOfOpen.current?.scrollIntoView({ block: 'nearest' });
  }, [openItems]);

  const editingItem = editingItemId ? selectedList?.items.find((it) => it.id === editingItemId) ?? null : null;

  const openCount = (list: TodoList) => list.items.filter((it) => !it.completed).length;

  const repeatText = (list: TodoList): string | null => {
    if (list.repeat === 'daily') return t('lists.allDone.daily');
    if (list.repeat === 'weekly') return t('lists.allDone.weekly', { day: getLocalizedDayNames(locale)[list.repeatDay ?? 0] });
    return null;
  };

  return (
    <div>
      <TabHeader title={t('lists.title')} />
      <AtHomePill style={{ marginTop: -4, marginBottom: 12 }} />

      {!loaded && loadError ? (
        <LoadFailed testId="todo-load-error" message={t('lists.loadError')} onRetry={api.retry} />
      ) : !loaded ? null : lists.length === 0 ? (
        <FirstListCard onCreate={(name) => api.createList(name, nextListColor(lists))} />
      ) : (
        <>
          <div
            // The chips and the + are drawn 36 tall inside 44-tall buttons, so
            // small fingers get a full-size target without a chunkier row; the
            // negative top margin keeps the chips where they were drawn before.
            style={{ display: 'flex', gap: 8, overflowX: 'auto', marginTop: -4, paddingBottom: 8, scrollbarWidth: 'none' }}
            role="group"
            aria-label={t('lists.chipsLabel')}
          >
            {lists.map((list) => {
              const on = selectedList?.id === list.id;
              return (
                <button
                  key={list.id}
                  type="button"
                  data-testid="todo-list-chip"
                  aria-pressed={on}
                  onClick={() => onSelectList(list.id)}
                  className="press-scale-sm"
                  style={{ ...HIT_TARGET, fontFamily: 'inherit' }}
                >
                  <span
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      height: 36,
                      padding: '0 12px 0 10px',
                      borderRadius: 18,
                      ...selectedPillStyle(on, 'var(--hs-text-body)'),
                      fontSize: 14,
                      fontWeight: 600,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <i aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: list.color ?? 'var(--hs-text-faint)', display: 'block', flex: 'none' }} />
                    {list.name}
                    <span style={chipCountStyle(on)}>{openCount(list)}</span>
                  </span>
                </button>
              );
            })}
            {lists.length < TODO_LIMITS.maxLists && (
              <button
                type="button"
                aria-label={t('lists.newList.title')}
                onClick={() => setNewListOpen(true)}
                className="press-scale-sm"
                style={{ ...HIT_TARGET, width: 44, justifyContent: 'center' }}
              >
                <span
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    border: '1px solid var(--hs-border-strong)',
                    background: 'var(--hs-bg-panel)',
                    color: 'var(--hs-text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Plus size={20} aria-hidden="true" />
                </span>
              </button>
            )}
          </div>

          {selectedList && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                <span
                  data-testid="todo-summary"
                  style={{ fontSize: 14, fontWeight: 600, color: allDone ? 'var(--hs-success)' : 'var(--hs-text-body)' }}
                >
                  {total === 0
                    ? t('lists.summary.empty')
                    : t('lists.summary.progress', { done: doneItems.length, total })}
                </span>
                {/* The negative margin keeps the row the height it had. */}
                <GearButton label={t('lists.settingsButton')} onClick={() => setListSheetOpen(true)} style={{ margin: '-4px 0' }} />
              </div>
              <div style={{ height: 6, background: 'var(--hs-border)', borderRadius: 3, overflow: 'hidden', marginBottom: 14 }} aria-hidden="true">
                <div
                  style={{
                    height: '100%',
                    borderRadius: 3,
                    width: total > 0 ? `${(doneItems.length / total) * 100}%` : '0%',
                    background: 'var(--hs-success)',
                    transition: 'width 0.3s ease',
                  }}
                />
              </div>
              <div
                data-testid="list-on-wall"
                style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '-6px 0 14px', fontSize: 13, color: 'var(--hs-text-muted)' }}
              >
                {onWall
                  ? <Monitor size={14} style={{ color: 'var(--hs-success)', flex: 'none' }} aria-hidden="true" />
                  : <Smartphone size={14} style={{ flex: 'none' }} aria-hidden="true" />}
                {onWall ? t('lists.onWall') : t('lists.onlyOnPhones')}
              </div>

              {total === 0 && (
                <EmptyState
                  icon={ListTodo}
                  title={t('lists.empty.title')}
                  body={onWall ? t('lists.empty.body') : t('lists.empty.bodyNotOnWall')}
                />
              )}

              {allDone && (
                <div data-testid="todo-all-done" style={{ textAlign: 'center', padding: '22px 0 8px' }}>
                  <div
                    aria-hidden="true"
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: '50%',
                      background: 'var(--hs-success)',
                      color: 'var(--hs-on-success)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 10px',
                    }}
                  >
                    <Check size={32} strokeWidth={3} />
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--hs-text-primary)' }}>{t('lists.allDone.title')}</div>
                  {repeatText(selectedList) && (
                    <div style={{ fontSize: 13, color: 'var(--hs-text-faint)', marginTop: 4 }}>{repeatText(selectedList)}</div>
                  )}
                </div>
              )}

              <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
                <SortableContext items={openItems.map((it) => it.id)} strategy={verticalListSortingStrategy}>
                  {openItems.map((item) => (
                    <ListsItemRow
                      key={item.id}
                      item={item}
                      todayISO={todayISO}
                      members={membersById}
                      onToggle={() => api.toggleItem(selectedList.id, item.id)}
                      onEdit={() => setEditingItemId(item.id)}
                    />
                  ))}
                </SortableContext>
                <div ref={endOfOpen} style={{ scrollMarginBottom: aboveTabBar(ADD_BAR_HEIGHT + 8) }} />

                {doneItems.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={toggleDoneGroup}
                      aria-expanded={!doneCollapsed}
                      data-testid="todo-done-group"
                      style={{
                        width: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minHeight: 44,
                        fontSize: 12,
                        fontWeight: 700,
                        color: 'var(--hs-text-faint)',
                        textTransform: 'uppercase',
                        letterSpacing: '0.06em',
                        margin: '6px 0 2px',
                        background: 'none',
                        border: 'none',
                        padding: 0,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      <span style={{ flex: 1, textAlign: 'left' }}>{t('lists.doneGroup', { count: doneItems.length })}</span>
                      {doneCollapsed ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                    </button>
                    {!doneCollapsed && (
                      <SortableContext items={doneItems.map((it) => it.id)} strategy={verticalListSortingStrategy}>
                        {doneItems.map((item) => (
                          <ListsItemRow
                            key={item.id}
                            item={item}
                            todayISO={todayISO}
                            members={membersById}
                            onToggle={() => api.toggleItem(selectedList.id, item.id)}
                            onEdit={() => setEditingItemId(item.id)}
                          />
                        ))}
                      </SortableContext>
                    )}
                  </>
                )}
              </DndContext>

              {/* Room for the add bar pinned above the tab bar. */}
              <div style={{ height: ADD_BAR_HEIGHT }} />

              <AddBar
                placeholder={t('lists.addBar.placeholder', { list: selectedList.name })}
                buttonLabel={t('lists.addBar.submit')}
                maxLength={TODO_LIMITS.maxItemTextLength}
                onAdd={(text) => {
                  justAdded.current = text;
                  return api.addItem(selectedList.id, text);
                }}
                inputTestId="todo-add-input"
              />
            </>
          )}
        </>
      )}

      {editingItem && selectedList && (
        <ListsItemSheet
          key={editingItem.id}
          item={editingItem}
          todayISO={todayISO}
          members={members}
          onAddPeople={() => setFamilyOpen(true)}
          onSave={(patch) => {
            api.updateItem(selectedList.id, editingItem.id, patch);
            setEditingItemId(null);
          }}
          onDelete={() => {
            // One small item goes at once, with Undo on the toast (the rule beside ConfirmSheet).
            const listId = selectedList.id;
            const item = editingItem;
            const index = selectedList.items.indexOf(item);
            api.deleteItem(listId, item.id);
            setEditingItemId(null);
            showToast(tCore('lists.deleted', { item: item.text }), 'info', {
              label: tCore('lists.undo'),
              onPress: () => api.restoreItem(listId, item, index),
            });
          }}
          onClose={() => setEditingItemId(null)}
        />
      )}
      {/* Over the item sheet, so the sheet is still there on the way back. */}
      {familyOpen && <FamilySettingsView onBack={() => setFamilyOpen(false)} />}

      {listSheetOpen && selectedList && (
        <ListsListSheet
          key={selectedList.id}
          list={selectedList}
          onSave={(patch) => api.updateList(selectedList.id, patch)}
          onAction={(action) => api.listAction(selectedList.id, action)}
          onDelete={() => api.deleteList(selectedList.id)}
          onClose={() => setListSheetOpen(false)}
        />
      )}

      {newListOpen && (
        <ListsNewListSheet defaultColor={nextListColor(lists)} onCreate={api.createList} onClose={() => setNewListOpen(false)} />
      )}
    </div>
  );
}

/** Shown instead of the chips when the store is empty. */
function FirstListCard({ onCreate }: { onCreate: (name: string) => Promise<boolean> }) {
  const t = useTranslate('remote');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const clean = name.trim();
    if (!clean || busy) return;
    setBusy(true);
    const ok = await onCreate(clean);
    setBusy(false);
    if (ok) setName('');
  };

  return (
    <form
      data-testid="todo-first-list"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      style={{
        background: 'var(--hs-bg-panel)',
        border: '1px solid var(--hs-border)',
        borderRadius: 16,
        padding: 16,
        marginTop: 8,
      }}
    >
      <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--hs-text-primary)', marginBottom: 12 }}>
        {t('lists.firstList.title')}
      </div>
      <input
        type="text"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={TODO_LIMITS.maxListNameLength}
        placeholder={t('lists.firstList.placeholder')}
        aria-label={t('lists.listSheet.nameLabel')}
        style={SHEET_FIELD}
      />
      <PrimaryButton type="submit" disabled={!name.trim()} busy={busy}>
        {t('lists.newList.submit')}
      </PrimaryButton>
      <div style={{ fontSize: 12, color: 'var(--hs-text-faint)', marginTop: 10, lineHeight: 1.45 }}>
        {t('lists.firstList.body')}
      </div>
    </form>
  );
}
