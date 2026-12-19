'use client';

import { useEffect, useCallback, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import ConfigLoadError from '@/components/editor/ConfigLoadError';
import { useEditorStore } from '@/stores/editor-store';
import { getActiveScreens, getActiveDimensions } from '@/lib/editor-multi-display';
import { usePluginStore } from '@/stores/plugin-store';
import { useUndoRedoShortcuts } from '@/hooks/useUndoRedoShortcuts';
import { useCanvasKeyboardShortcuts } from '@/hooks/useCanvasKeyboardShortcuts';
import { resolveDragPosition } from '@/lib/alignment-guides';
import { DEFAULT_DISPLAY_WIDTH, DEFAULT_DISPLAY_HEIGHT, MIN_EDITOR_WIDTH, snapToGrid } from '@/lib/constants';
import { addedModuleSize, getModuleDefinition, resolveModuleLabel } from '@/lib/module-registry';
import { resolveChoreModuleConfig } from '@/lib/chore-module-config';
import type { ModuleType } from '@/types/config';

import ScreenTabs from '@/components/editor/ScreenTabs';
import { useSidePanelCollapse } from '@/hooks/useSidePanelCollapse';
import DisplaySwitcher from '@/components/editor/DisplaySwitcher';
import ModulePalette from '@/components/editor/ModulePalette';
import EditorCanvas from '@/components/editor/EditorCanvas';
import NoTimezoneBanner, { PICK_TIMEZONE_HREF } from '@/components/NoTimezoneBanner';
import { useEditorHouseholdZone } from '@/components/editor/useEditorHouseholdClock';
import PropertyPanel from '@/components/editor/PropertyPanel';
import HomeScreensLogo from '@/components/brand/HomeScreensLogo';
import PluginStorePanel from '@/components/editor/PluginStorePanel';
import CountBadge from '@/components/ui/CountBadge';
import { useUpdateBadgesStore } from '@/stores/update-badges-store';
import SaveStatus from '@/components/editor/SaveStatus';
import PhoneHandoff from '@/components/PhoneHandoff';
import Button from '@/components/ui/Button';
import { MonitorPlay, Puzzle, Settings } from 'lucide-react';
import { useTranslate } from '@/i18n';

export default function EditorPage() {
  const t = useTranslate('editor');
  const {
    config,
    selectedDisplayId,
    selectedScreenId,
    selectedModuleId,
    loadConfig,
    moveModule,
    addModule,
  } = useEditorStore();
  const loadError = useEditorStore((state) => state.loadError);

  useUndoRedoShortcuts();
  useCanvasKeyboardShortcuts();

  const [activePaletteType, setActivePaletteType] = useState<string | null>(null);
  const [showPluginStore, setShowPluginStore] = useState(false);
  const pluginUpdates = useUpdateBadgesStore((s) => s.pluginUpdates);
  const hubUpdateVersion = useUpdateBadgesStore((s) => s.hubUpdateVersion);
  const [tooNarrow, setTooNarrow] = useState(false);

  useEffect(() => {
    function check() { setTooNarrow(window.innerWidth < MIN_EDITOR_WIDTH); }
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  const router = useRouter();
  const householdZone = useEditorHouseholdZone();
  const canvasScaleRef = useRef(0.4);
  const canvasElRef = useRef<HTMLDivElement | null>(null);
  // dnd-kit's event.delta on a DragEndEvent is the translate applied to the
  // active node (including scroll-offset compensation), NOT the raw pointer
  // delta. Adding it to activatorEvent.clientXY yields the wrong drop point
  // whenever a scrollable ancestor (e.g., the palette's own scroller, or any
  // layout-shift compensation dnd-kit performs) changes scroll during the
  // drag. So we track the live pointer ourselves while the drag is active.
  const livePointerRef = useRef<{ x: number; y: number } | null>(null);
  const handleScaleChange = useCallback((s: number) => { canvasScaleRef.current = s; }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const pluginLoading = usePluginStore((s) => s.loading);
  const pluginsEverLoaded = usePluginStore((s) => s.hasLoaded);

  useEffect(() => {
    // Zustand is a module-level singleton, so if the user is navigating
    // here from /editor/settings the config is already in memory. Skip
    // loadConfig in that case to preserve the undo/redo history (which
    // would otherwise get reset to []), and also to avoid a needless
    // /api/config fetch on every display switch from the Displays tab.
    // Plugins are NOT loaded here: EditorStateProviderLayer in the (editor)
    // layout owns the mount-time load for every editor route: a second call
    // would queue a full duplicate load pass, not dedupe.
    if (!useEditorStore.getState().config) loadConfig();
  }, [loadConfig]);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const data = event.active.data.current;
    if (data?.source === 'palette') {
      setActivePaletteType(data.moduleType as string);
    }
  }, []);

  useEffect(() => {
    // Always-on pointer tracker. Cheap (one ref write per move) and avoids
    // the install/remove dance that would otherwise have to thread through
    // every drag-cancel / drag-end / unmount path. Pointer position is only
    // read inside drag handlers, so the ref outside a drag is harmless.
    function track(e: PointerEvent) {
      livePointerRef.current = { x: e.clientX, y: e.clientY };
    }
    document.addEventListener('pointermove', track, { passive: true });
    return () => document.removeEventListener('pointermove', track);
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActivePaletteType(null);
      const { active, over, delta, activatorEvent } = event;
      if (!selectedScreenId) return;

      const data = active.data.current;
      const snap = useEditorStore.getState().snapEnabled;
      const align = snap ? snapToGrid : Math.round;

      // Canvas dimensions match the currently-selected display.
      const dims = config
        ? getActiveDimensions(config, selectedDisplayId)
        : { width: DEFAULT_DISPLAY_WIDTH, height: DEFAULT_DISPLAY_HEIGHT };
      const displayW = dims.width;
      const displayH = dims.height;

      if (data?.source === 'palette' && over?.id === 'canvas-drop') {
        const scale = canvasScaleRef.current;
        const moduleType = data.moduleType as ModuleType;
        // Center the drop on the box the module will actually take (its
        // default size, fitted to this canvas, or the whole canvas), resolved
        // through the registry so plugin-registered modules count too.
        const defaultSize = addedModuleSize(getModuleDefinition(moduleType), dims);
        // dnd-kit's event.delta is the translate applied to the active node
        // (with scroll-offset compensation baked in), not the raw pointer
        // delta: using it for drop position breaks whenever a scrollable
        // ancestor of the palette item changes scroll during the drag. We
        // track the real pointer in livePointerRef and fall back to the
        // activator + delta heuristic only if the pointer was never tracked
        // (e.g., keyboard-driven drag).
        const ae = activatorEvent as PointerEvent | undefined;
        const fallbackX = (ae?.clientX ?? 0) + delta.x;
        const fallbackY = (ae?.clientY ?? 0) + delta.y;
        const pointerX = livePointerRef.current?.x ?? fallbackX;
        const pointerY = livePointerRef.current?.y ?? fallbackY;
        // Use a live DOM rect instead of over.rect, which can be stale after
        // window resize (dnd-kit caches droppable rects with optimized frequency)
        const canvasRect = canvasElRef.current?.getBoundingClientRect() ?? over.rect;
        const rawX = (pointerX - canvasRect.left) / scale - defaultSize.w / 2;
        const rawY = (pointerY - canvasRect.top) / scale - defaultSize.h / 2;
        const dropX = align(Math.max(0, Math.min(displayW - defaultSize.w, rawX)));
        const dropY = align(Math.max(0, Math.min(displayH - defaultSize.h, rawY)));
        addModule(selectedScreenId, data.moduleType as ModuleType, { x: dropX, y: dropY }, t);
      } else if (data?.source === 'canvas') {
        // No `over` check: a module dragged far enough that its own box is
        // wholly off the canvas has nothing under it, and the position below
        // is held inside the canvas either way. The ghost showed it at the
        // edge, so the edge is where it lands.
        const moduleId = data.moduleId as string;
        const activeScreens = config ? getActiveScreens(config, selectedDisplayId) : [];
        const screen = activeScreens.find((s) => s.id === selectedScreenId);
        const mod = screen?.modules.find((m) => m.id === moduleId);
        if (!mod) return;

        const scale = canvasScaleRef.current;
        // Same dnd-kit `delta` caveat as the palette branch: derive the true
        // pointer delta from (livePointer - activator) so any scrollable
        // ancestor scrolling during the drag doesn't poison the result.
        const ae = activatorEvent as PointerEvent | undefined;
        const movedX = livePointerRef.current && ae
          ? livePointerRef.current.x - ae.clientX
          : delta.x;
        const movedY = livePointerRef.current && ae
          ? livePointerRef.current.y - ae.clientY
          : delta.y;
        const rawX = mod.position.x + movedX / scale;
        const rawY = mod.position.y + movedY / scale;
        // Same resolver as the drag ghost (grid snap + neighbour alignment),
        // so the module lands exactly where the ghost showed it.
        const { x, y } = resolveDragPosition(
          mod.size,
          rawX,
          rawY,
          (screen?.modules ?? []).filter((m) => m.id !== moduleId),
          { width: displayW, height: displayH },
          snap,
        );
        moveModule(selectedScreenId, moduleId, { x, y }, { raiseOnOverlap: true });
      }
    },
    [selectedScreenId, selectedDisplayId, config, addModule, moveModule, t],
  );

  // Side panels are 512px of a 1280px window; on a small laptop that is most
  // of the canvas. Collapsing is remembered per side.
  const [paletteCollapsed, setPaletteCollapsed] = useSidePanelCollapse('palette');
  const [panelCollapsed, setPanelCollapsed] = useSidePanelCollapse('panel');
  const [focusCategory, setFocusCategory] = useState<string | undefined>();

  // Selecting a module re-opens the settings panel: the alternative is
  // clicking a module and nothing appearing to happen.
  useEffect(() => {
    if (selectedModuleId) setPanelCollapsed(false);
  }, [selectedModuleId, setPanelCollapsed]);

  // Only the FIRST plugin load blanks the editor. A reload, which every
  // install, uninstall, enable and disable in the plugin panel triggers, used
  // to hit this too, unmounting the whole page (the panel with it) and bringing
  // it back with the panel reset to its Browse tab. A module whose plugin is
  // momentarily unregistered renders its own placeholder (DraggableModule), so
  // there is nothing to hide during a swap.
  if (!config && loadError) return <ConfigLoadError />;

  if (!config || (pluginLoading && !pluginsEverLoaded)) {
    return (
      <div className="h-screen flex items-center justify-center text-hs-text-faint">
        {t('page.loading')}
      </div>
    );
  }

  if (tooNarrow) {
    // A phone is the most common way to land here. Hand off to the surfaces
    // built for it, and make the editor address easy to carry to a laptop.
    // /chores is only offered once a chore chart is on a screen (the same
    // gate as the remote's Chores tab).
    const hasChoreChart = resolveChoreModuleConfig(config) !== null;
    return (
      <div className="h-screen overflow-y-auto flex flex-col items-center justify-center gap-3 px-6 py-8 text-center bg-hs-body" data-testid="editor-too-narrow">
        <HomeScreensLogo />
        <p className="text-hs-text-secondary text-sm">
          {t('page.tooNarrowMessage', { minWidth: MIN_EDITOR_WIDTH })}
        </p>
        <p className="text-hs-text-faint text-xs">
          {t('page.tooNarrowHint')}
        </p>
        <div className="mt-4 w-full flex justify-center">
          <PhoneHandoff showChores={hasChoreChart} />
        </div>
      </div>
    );
  }

  return (
    <DndContext sensors={sensors} autoScroll={false} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={() => setActivePaletteType(null)}>
      <div className="h-screen flex flex-col">
        {/* Toolbar: display and screens on the left, save state and actions on the right. */}
        <header className="flex h-14 shrink-0 items-center gap-3 overflow-hidden border-b border-hs-border bg-hs-panel px-4">
          <div className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">
            <HomeScreensLogo markOnlyWhenNarrow />
            {/* The switcher renders nothing until displays are registered, so
                its divider only shows when it does; otherwise two rules sit
                side by side next to the logo. */}
            {(config.displays?.length ?? 0) > 0 && (
              <>
                <div className="h-6 w-px shrink-0 bg-hs-border" aria-hidden="true" />
                <DisplaySwitcher />
              </>
            )}
            <div className="h-6 w-px shrink-0 bg-hs-border" aria-hidden="true" />
            <ScreenTabs />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <SaveStatus />
            <div className="mx-1 h-6 w-px shrink-0 bg-hs-border" aria-hidden="true" />
            <Button
              variant="ghost"
              className="inline-flex items-center gap-1.5"
              title={pluginUpdates > 0 ? t('page.toolbar.pluginUpdates', { count: pluginUpdates }) : undefined}
              onClick={() => setShowPluginStore(true)}
            >
              <Puzzle className="h-4 w-4" aria-hidden="true" />
              {t('page.toolbar.pluginsButton')}
              {pluginUpdates > 0 && <CountBadge count={pluginUpdates} />}
            </Button>
            <Button
              variant="ghost"
              className="inline-flex items-center gap-1.5"
              title={hubUpdateVersion ? t('updateAvailable.message', { version: hubUpdateVersion }) : undefined}
              onClick={() => router.push('/editor/settings')}
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              {t('page.toolbar.settingsButton')}
              {hubUpdateVersion && <CountBadge count={1} tone="warning" />}
            </Button>
            <Button
              variant="primary"
              className="ml-1 inline-flex items-center gap-1.5"
              title={t('page.toolbar.previewTitle')}
              onClick={() => {
                if (!config) return;
                // The preview reads the saved config, so an edit still inside
                // the 800ms debounce would show stale. Start the save now; it
                // cannot be awaited, since window.open after an await is a
                // popup to the browser. The display picks up a save that
                // lands after its first read through the heartbeat revision.
                const { isDirty, saveConfig } = useEditorStore.getState();
                if (isDirty) void saveConfig().catch(() => {});
                // Open the screen being edited, rotation held, in a new tab,
                // not screen 1 of the display after a 30s wait.
                const displays = config.displays ?? [];
                const active = displays.find((d) => d.id === selectedDisplayId) ?? displays[0];
                const params = new URLSearchParams({ preview: '1' });
                if (selectedScreenId) params.set('screen', selectedScreenId);
                window.open(`${active ? `/display/${active.id}` : '/display'}?${params}`, '_blank');
              }}
            >
              <MonitorPlay className="h-4 w-4" aria-hidden="true" />
              {t('page.toolbar.previewButton')}
            </Button>
          </div>
        </header>

        {/* Main area */}
        <div className="flex flex-1 overflow-hidden">
          <ModulePalette
            collapsed={paletteCollapsed}
            focusCategory={focusCategory}
            onExpand={(category) => {
              setFocusCategory(category);
              setPaletteCollapsed(false);
            }}
            onCollapse={() => setPaletteCollapsed(true)}
          />
          {/* The banner sits in a column with the canvas so the frame is
              measured and scaled in the space left under it. */}
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-hs-canvas">
            <NoTimezoneBanner
              zone={householdZone}
              className="mx-4 mt-3"
              onPick={(e) => {
                e.preventDefault();
                router.push(PICK_TIMEZONE_HREF);
              }}
            />
            <EditorCanvas onScaleChange={handleScaleChange} canvasRef={canvasElRef} />
          </div>
          <PropertyPanel
            collapsed={panelCollapsed}
            onExpand={() => setPanelCollapsed(false)}
            onCollapse={() => setPanelCollapsed(true)}
          />
        </div>
      </div>
      <DragOverlay dropAnimation={null}>
        {activePaletteType && (() => {
          const def = getModuleDefinition(activePaletteType as ModuleType);
          if (!def) return null;
          const label = resolveModuleLabel(activePaletteType as ModuleType, t);
          return (
            <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg bg-hs-card border border-hs-accent shadow-lg shadow-hs-accent/20 cursor-grabbing">
              <def.icon className="w-5 h-5 text-hs-accent-hover" />
              <span className="text-sm text-hs-text-body">{label}</span>
            </div>
          );
        })()}
      </DragOverlay>
      {showPluginStore && <PluginStorePanel onClose={() => setShowPluginStore(false)} />}
    </DndContext>
  );
}
