'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import clsx from 'clsx';
import {
  DndContext,
  closestCenter,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
} from '@dnd-kit/sortable';
import { ChevronDown, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEditorStore } from '@/stores/editor-store';
import { getActiveScreens } from '@/lib/editor-multi-display';
import { isRotationOff } from '@/lib/resolve-screen-duration';
import { useConfirmStore } from '@/stores/confirm-store';
import { useTranslate } from '@/i18n';
import { useTabRename } from '@/hooks/useTabRename';
import { useTabScroll } from '@/hooks/useTabScroll';
import { dragEndIndices, useSortableSensors } from '@/hooks/useDndSensors';
import { useLayoutFileImport } from '@/hooks/useLayoutFileImport';
import { useOutsidePointerDown } from '@/hooks/useOutsidePointerDown';
import { useEscapeKey } from '@/hooks/useEscapeKey';
import { buildScreenDeleteConfirm } from '@/lib/delete-confirmations';
import DeletedScreenToast from './DeletedScreenToast';
import { openerNames as namesOfOpeners, openersOf, screenHasOpener } from '@/lib/on-demand-screen';
import { isScreensaverScreen, screensaverOfDisplay } from '@/lib/screensaver-screen';
import { resolveModuleLabel } from '@/lib/module-registry';
import type { LayoutExport } from '@/types/layout-export';
import LayoutExportModal from './LayoutExportModal';
import LayoutImportModal from './LayoutImportModal';
import TemplateFlow from './TemplateFlow';
import ScreenTab from './ScreenTab';
import ScreenSearch from './ScreenSearch';


/* ─── Main component ────────────────────────── */

export default function ScreenTabs() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const { config, selectedDisplayId, selectedScreenId, selectScreen, addScreen, removeScreen, duplicateScreen, reorderScreens, updateScreen } = useEditorStore();
  // The screen this display rests on while dimmed gets a mark on its tab.
  const screensaver = config ? screensaverOfDisplay(config, selectedDisplayId) : undefined;
  const displayRules = (selectedDisplayId ? config?.displays?.find((d) => d.id === selectedDisplayId)?.rules : undefined) ?? config?.rules;
  // The screen just deleted, for the toast that offers Undo.
  const [deleted, setDeleted] = useState<{ name: string; history: readonly unknown[] } | null>(null);
  const clearDeleted = useCallback(() => setDeleted(null), []);
  // The modules elsewhere whose open button opens a screen, for its delete confirm.
  const openers = (screenId: string) => ({
    names: namesOfOpeners(screens, screenId, (type) => resolveModuleLabel(type, t), t),
    count: openersOf(screens, screenId).length,
  });
  // Screen operations target the currently-selected display's screens.
  // In single-display mode this resolves to the global screen pool.
  const screens = config ? getActiveScreens(config, selectedDisplayId) : [];
  const { editingId, editValue, setEditValue, beginEditing, commitRename, cancelEditing } =
    useTabRename(screens, updateScreen);

  // Dropdown & context menu state
  const [addMenuPos, setAddMenuPos] = useState<{ top: number; right: number } | null>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<{ screenId: string; x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  // Modal state
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportScreenId, setExportScreenId] = useState<string | null>(null);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [importLayout, setImportLayout] = useState<LayoutExport | null>(null);
  const { inputRef: layoutInputRef, openFilePicker, handleFileChange } =
    useLayoutFileImport(setImportLayout);

  const screenSignature = screens.map((screen) => `${screen.id}:${screen.name}`).join('|');
  const { scrollContainerRef, canScrollLeft, canScrollRight, scrollTabs } = useTabScroll({
    screenSignature,
    selectedScreenId,
    editingId,
  });

  // DnD sensors: 8px distance constraint prevents drag from interfering with click/scroll
  const sensors = useSortableSensors(8);

  // Close dropdowns on any press outside them (capture phase, so a sibling
  // popover's own click handling can never leave a menu stranded open).
  const closeMenus = useCallback(() => {
    setAddMenuPos(null);
    setContextMenu(null);
  }, []);
  useOutsidePointerDown(addMenuPos !== null || contextMenu !== null, [addBtnRef, addMenuRef, contextMenuRef], closeMenus);
  useEscapeKey(closeMenus, addMenuPos !== null || contextMenu !== null);

  // A context menu belongs to a screen on the display it was opened for;
  // switching displays (screen search, the display switcher) invalidates it.
  useEffect(() => {
    closeMenus();
  }, [selectedDisplayId, closeMenus]);

  const handleContextMenu = useCallback((e: React.MouseEvent, screenId: string) => {
    e.preventDefault();
    setContextMenu({ screenId, x: e.clientX, y: e.clientY });
  }, [setContextMenu]);

  if (!config) return null;
  const rotationOff = isRotationOff(config.settings, selectedDisplayId ? config.displays?.find((d) => d.id === selectedDisplayId) : undefined);

  const handleExportScreen = (screenId: string) => {
    setExportScreenId(screenId);
    setShowExportModal(true);
    setContextMenu(null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const move = dragEndIndices(event, screens.map((s) => s.id));
    if (move) reorderScreens(move.from, move.to);
  };

  const handleMoveScreen = (screenId: string, direction: 'left' | 'right') => {
    const fromIndex = screens.findIndex((s) => s.id === screenId);
    if (fromIndex === -1) return;
    const toIndex = direction === 'left' ? fromIndex - 1 : fromIndex + 1;
    if (toIndex < 0 || toIndex >= screens.length) return;
    reorderScreens(fromIndex, toIndex);
    setContextMenu(null);
  };

  const contextScreenIndex = contextMenu
    ? screens.findIndex((s) => s.id === contextMenu.screenId)
    : -1;

  return (
    <>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={screens.map((s) => s.id)} strategy={horizontalListSortingStrategy}>
              <div
                ref={scrollContainerRef}
                className="scrollbar-none flex min-w-0 items-center gap-1 overflow-x-auto overflow-y-hidden px-9"
              >
                {screens.map((screen) => (
                  <ScreenTab
                    key={screen.id}
                    screen={screen}
                    isSelected={screen.id === selectedScreenId}
                    rotationOff={rotationOff}
                    isEditing={editingId === screen.id}
                    editValue={editValue}
                    orphaned={!screenHasOpener(screens, displayRules, screen.id)}
                    isScreensaver={isScreensaverScreen(screensaver, screen.id)}
                    onSelect={() => selectScreen(screen.id)}
                    onStartEditing={() => beginEditing(screen.id, screen.name)}
                    onEditChange={setEditValue}
                    onCommitRename={() => commitRename(screen.id)}
                    onCancelEditing={cancelEditing}
                    onDelete={async (e) => {
                      e.stopPropagation();
                      if (await useConfirmStore.getState().confirm(
                        buildScreenDeleteConfirm(screen, t, tCore, openers(screen.id)),
                      )) {
                        removeScreen(screen.id);
                        setDeleted({ name: screen.name, history: useEditorStore.getState()._past });
                      }
                    }}
                    onContextMenu={(e) => handleContextMenu(e, screen.id)}
                    canDelete={screens.length > 1}
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
          <div
            className={clsx(
              'pointer-events-none absolute inset-y-0 left-0 w-12 bg-gradient-to-r from-hs-panel via-hs-panel/95 to-transparent transition-opacity',
              canScrollLeft ? 'opacity-100' : 'opacity-0',
            )}
          />
          <button
            type="button"
            onClick={() => scrollTabs('left')}
            disabled={!canScrollLeft}
            aria-label={t('screenTabs.scrollLeftAriaLabel')}
            title={t('screenTabs.scrollLeftTitle')}
            className={clsx(
              'absolute left-1 top-1/2 -translate-y-1/2 rounded-full border border-hs-border-strong/80 bg-hs-body/90 p-1 text-hs-text-secondary shadow-sm transition-all',
              canScrollLeft ? 'opacity-100 hover:border-hs-border-strong hover:text-hs-text-primary' : 'pointer-events-none opacity-0',
            )}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div
            className={clsx(
              'pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-hs-panel via-hs-panel/95 to-transparent transition-opacity',
              canScrollRight ? 'opacity-100' : 'opacity-0',
            )}
          />
          <button
            type="button"
            onClick={() => scrollTabs('right')}
            disabled={!canScrollRight}
            aria-label={t('screenTabs.scrollRightAriaLabel')}
            title={t('screenTabs.scrollRightTitle')}
            className={clsx(
              'absolute right-1 top-1/2 -translate-y-1/2 rounded-full border border-hs-border-strong/80 bg-hs-body/90 p-1 text-hs-text-secondary shadow-sm transition-all',
              canScrollRight ? 'opacity-100 hover:border-hs-border-strong hover:text-hs-text-primary' : 'pointer-events-none opacity-0',
            )}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Add screen dropdown */}
        <div className="shrink-0">
          <button
            ref={addBtnRef}
            aria-label={t('screenTabs.addScreenAriaLabel')}
            className="flex items-center gap-0.5 rounded-md bg-hs-card px-2 py-1 text-xs font-medium text-hs-text-body transition-colors hover:bg-hs-hover"
            onClick={() => {
              if (addMenuPos) {
                setAddMenuPos(null);
              } else {
                const rect = addBtnRef.current?.getBoundingClientRect();
                if (rect) {
                  setAddMenuPos({ top: rect.bottom + 4, right: window.innerWidth - rect.right });
                }
              }
            }}
          >
            <Plus className="w-3.5 h-3.5" aria-hidden />
            <ChevronDown className="w-3 h-3" />
          </button>
        </div>
        <ScreenSearch />
      </div>

      {/* Add screen dropdown: fixed position to escape overflow-hidden parents */}
      {addMenuPos && (
        <div
          ref={addMenuRef}
          role="menu"
          className="fixed z-50 w-44 rounded-lg border border-hs-border-strong bg-hs-panel py-1 shadow-xl"
          style={{ top: addMenuPos.top, right: addMenuPos.right }}
        >
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              addScreen(t('screenTabs.newScreenName', { number: screens.length + 1 }));
              setAddMenuPos(null);
            }}
          >
            {t('screenTabs.addMenu.blank')}
          </button>
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              setShowTemplatePicker(true);
              setAddMenuPos(null);
            }}
          >
            {t('screenTabs.addMenu.fromTemplate')}
          </button>
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              openFilePicker();
              setAddMenuPos(null);
            }}
          >
            {t('screenTabs.addMenu.fromFile')}
          </button>
        </div>
      )}

      {/* Right-click / "…" context menu. Rename first: it is what the pencil
          this menu replaced looked like it would do. */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          role="menu"
          className="fixed z-50 w-44 rounded-lg border border-hs-border-strong bg-hs-panel py-1 shadow-xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              beginEditing(contextMenu.screenId, screens.find((s) => s.id === contextMenu.screenId)?.name ?? '');
              setContextMenu(null);
            }}
          >
            {t('screenTabs.contextMenu.rename')}
          </button>
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              duplicateScreen(
                contextMenu.screenId,
                t('screenTabs.copyName', { name: screens.find((s) => s.id === contextMenu.screenId)?.name ?? '' }),
              );
              setContextMenu(null);
            }}
          >
            {t('screenTabs.contextMenu.duplicate')}
          </button>
          <div className="my-1 border-t border-hs-border-strong/60" />
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card disabled:text-hs-text-faint disabled:cursor-default"
            disabled={contextScreenIndex <= 0}
            onClick={() => handleMoveScreen(contextMenu.screenId, 'left')}
          >
            {t('screenTabs.contextMenu.moveLeft')}
          </button>
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card disabled:text-hs-text-faint disabled:cursor-default"
            disabled={contextScreenIndex >= screens.length - 1}
            onClick={() => handleMoveScreen(contextMenu.screenId, 'right')}
          >
            {t('screenTabs.contextMenu.moveRight')}
          </button>
          <div className="my-1 border-t border-hs-border-strong/60" />
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => handleExportScreen(contextMenu.screenId)}
          >
            {t('screenTabs.contextMenu.exportThisScreen')}
          </button>
          <button
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              const screen = screens.find((s) => s.id === contextMenu.screenId);
              if (screen) {
                updateScreen(contextMenu.screenId, {
                  enabled: screen.enabled === false ? undefined : false,
                });
              }
              setContextMenu(null);
            }}
          >
            {screens.find((s) => s.id === contextMenu.screenId)?.enabled === false
              ? t('screenTabs.contextMenu.enable')
              : t('screenTabs.contextMenu.disable')}
          </button>
          <button
            data-testid="screen-menu-lock"
            className="w-full px-3 py-1.5 text-left text-sm text-hs-text-body hover:bg-hs-card"
            onClick={() => {
              const screen = screens.find((s) => s.id === contextMenu.screenId);
              if (screen) {
                updateScreen(contextMenu.screenId, { layoutLocked: screen.layoutLocked ? undefined : true });
              }
              setContextMenu(null);
            }}
          >
            {screens.find((s) => s.id === contextMenu.screenId)?.layoutLocked
              ? t('canvas.lock.unlockLayout')
              : t('canvas.lock.lockLayout')}
          </button>
          {screens.length > 1 && (
            <>
              <div className="my-1 border-t border-hs-border-strong/60" />
              <button
                className="w-full px-3 py-1.5 text-left text-sm text-hs-danger hover:bg-hs-card"
                onClick={async () => {
                  const screen = screens.find((s) => s.id === contextMenu.screenId);
                  setContextMenu(null);
                  if (!screen) return;
                  if (await useConfirmStore.getState().confirm({
                    ...buildScreenDeleteConfirm(screen, t, tCore, openers(screen.id)),
                    // The menu item is gone when the dialog closes: back to the selected tab.
                    returnFocus: document.querySelector('[data-active="true"]'),
                  })) {
                    removeScreen(contextMenu.screenId);
                    setDeleted({ name: screen.name, history: useEditorStore.getState()._past });
                  }
                }}
              >
                {t('screenTabs.contextMenu.delete')}
              </button>
            </>
          )}
        </div>
      )}

      {/* Hidden file input backing "From file…" */}
      <input
        ref={layoutInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Modals */}
      {showExportModal && (
        <LayoutExportModal
          preSelectedScreenId={exportScreenId ?? undefined}
          onClose={() => {
            setShowExportModal(false);
            setExportScreenId(null);
          }}
        />
      )}
      {importLayout && (
        <LayoutImportModal
          layout={importLayout}
          onClose={() => setImportLayout(null)}
        />
      )}
      {/* The screen being looked at is replaced if it is still empty, so
          "add a screen from a template" on a blank screen does not leave the
          blank one in rotation. */}
      <TemplateFlow
        open={showTemplatePicker}
        onClose={() => setShowTemplatePicker(false)}
        replaceEmptyScreenId={selectedScreenId ?? undefined}
      />
      {deleted !== null && <DeletedScreenToast name={deleted.name} history={deleted.history} onDone={clearDeleted} />}
    </>
  );
}
