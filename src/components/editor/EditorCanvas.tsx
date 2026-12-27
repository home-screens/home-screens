'use client';

import { useRef, useEffect, useMemo, useCallback, useState } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { LayoutDashboard, Monitor, Plus, Copy, Layers } from 'lucide-react';
import Button from '@/components/ui/Button';
import { useEditorStore } from '@/stores/editor-store';
import { getActiveScreens, getActiveDimensions, getActiveFullscreenTheme } from '@/lib/editor-multi-display';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import {
  DISPLAY_BACKGROUND,
  GRID_SIZE,
  MAX_PAGINATION_DOTS,
  PAGINATION_DOT_PX,
  PAGINATION_HIT_PX,
  PAGINATION_GAP_PX,
  PAGINATION_BOTTOM_PX,
  PAGINATION_COMPACT_W_PX,
} from '@/lib/constants';
import { resolveDragPosition, type AlignmentGuide } from '@/lib/alignment-guides';
import { layoutLockOf } from '@/lib/layout-lock';
import LayoutLockedToast from './LayoutLockedToast';
import EditUndoToast from './EditUndoToast';
import { getLocation } from '@/lib/location';
import { useEditorSharedState } from '@/hooks/useEditorSharedState';
import { screenReadsLiveValues } from '@/lib/module-status';
import { useWallClock } from '@/hooks/useTZClock';
import { useCanvasZoom } from '@/hooks/useCanvasZoom';
import { useCanvasBaseScale, CANVAS_TOOLBAR_RESERVE_PX } from '@/hooks/useCanvasBaseScale';
import { useCanvasDragState } from '@/hooks/useCanvasDragState';
import { useActiveBackground } from '@/hooks/useActiveBackground';
import { buildRotationKey } from '@/components/display/useBackgroundRotation';
import { resolveScreenBackground, isRotationActive } from '@/lib/screen-background';
import BackgroundMediaLayer from '@/components/BackgroundMediaLayer';
import { displaySizedUrl, type PictureBox } from '@/lib/media-paths';
import { useTranslate, type TranslateFn } from '@/i18n';
import type { ModuleInstance, BackgroundEffects, BackgroundShade } from '@/types/config';
import { stackOrder } from '@/lib/module-utils';
import { isScreenEmpty, getDisplayProfiles, getActiveProfileId, displayDescriptors } from '@/lib/display-filter';
import { displayShowsPaginationDots, paginationDotsWidth } from '@/lib/pagination-dots';
import { evaluateVisibility, isModuleVisible, resolveProfileScreens } from '@/lib/schedule';
import { usePreviewData } from './usePreviewData';
import DraggableModule, { ModulePreview } from './DraggableModule';
import { collectPinnedModules } from '@/lib/pinned-modules';
import { getModuleDefinition } from '@/lib/module-registry';
import { buildModuleShadow } from '@/lib/module-style';
import type { ModuleDataSource } from '@/lib/module-props';
import { RotationProvider, type RotationState } from '@/components/display/rotation-context';
import { openedScreenBackPlace, openersOf, showsOnlyWhenOpened } from '@/lib/on-demand-screen';
import OpenedScreenBackChip from '@/components/display/OpenedScreenBackChip';
import { toDockScreen } from '@/lib/screen-dock';
import ModuleContextMenu, { type ModuleMenuState } from './ModuleContextMenu';
import SelectionOverlay from './SelectionOverlay';
import { useFamilyData } from '@/hooks/useFamilyData';
import { calendarPeopleForFamily, toEditorSource, type PreviewSettings } from '@/lib/module-props';
import { hasCalendarOwners } from '@/lib/calendar-source-refs';
import { hasAnyCalendarSource } from '@/lib/calendar-sources';
import CanvasToolbar from './CanvasToolbar';
import CollageArrangeBar from './CollageArrangeBar';
import StartFromTemplateButton from './StartFromTemplateButton';
import { PageBackgroundProvider, usePageBackground } from '@/contexts/PageBackgroundContext';

/**
 * What an empty screen shows inside the display frame. The first editor visit
 * on a fresh install is exactly this: a dark rectangle with no hint that the
 * list on the left is draggable or that the rectangle is the TV. Sized in
 * canvas pixels and scaled with the frame so it reads the same at any zoom.
 * Text is click-through (the canvas click still clears the selection); only
 * the button takes the pointer.
 */
function EmptyScreenPlaceholder({ scale, screenId, t }: { scale: number; screenId: string; t: TranslateFn }) {
  return (
    <div
      data-testid="empty-screen-placeholder"
      className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none"
      style={{ padding: 80 * scale, gap: 18 * scale }}
    >
      <LayoutDashboard style={{ width: 96 * scale, height: 96 * scale }} strokeWidth={1.25} className="text-white/25" />
      <p className="text-white/80 font-medium" style={{ fontSize: 44 * scale }}>{t('canvas.emptyScreen.title')}</p>
      <p className="text-white/50" style={{ fontSize: 30 * scale, maxWidth: 760 * scale, lineHeight: 1.4 }}>
        {t('canvas.emptyScreen.body')}
      </p>
      <div className="pointer-events-auto" style={{ marginTop: 10 * scale }}>
        <StartFromTemplateButton
          replaceEmptyScreenId={screenId}
          label={t('canvas.emptyScreen.chooseTemplate')}
          className="inline-flex items-center gap-1.5"
        />
      </div>
    </div>
  );
}

/**
 * A module another screen of this display shows on every screen, drawn where
 * the wall will draw it: the real module at full strength, above this
 * screen's modules the way the wall's PinnedModuleLayer sits above the
 * canvas, with a dashed accent outline as the only hint that it is not this
 * screen's own. It takes no pointer, so the modules under it stay
 * selectable; only the tag does, and a click there goes to the home screen
 * with the module selected, which is the one place it can be edited.
 */
function PinnedGhost({ mod, scale, from, dataSource, onJump, t }: {
  mod: ModuleInstance;
  scale: number;
  from: string;
  dataSource: ModuleDataSource;
  onJump: () => void;
  t: TranslateFn;
}) {
  const [hot, setHot] = useState(false);
  const itemCards = !!getModuleDefinition(mod.type)?.itemCards;
  const cardRadius = itemCards ? undefined : mod.style.borderRadius * scale;
  const title = t('canvas.pinnedGhost.title', { screen: from });
  return (
    <div
      data-testid="pinned-ghost"
      data-module-id={mod.id}
      data-module-type={mod.type}
      className={`absolute pointer-events-none outline-[1.5px] outline-offset-[-1.5px] outline-hs-accent/70 ${hot ? 'outline' : 'outline-dashed'}`}
      style={{
        left: mod.position.x * scale,
        top: mod.position.y * scale,
        width: mod.size.w * scale,
        height: mod.size.h * scale,
        // Above every module (their zIndex is small), under the selection
        // ring (9000) so a module dragged out from under a pinned box keeps
        // its handles in view, and under the dots guide (9990): the wall
        // draws the dots over a pinned module too.
        zIndex: 8999,
        borderRadius: cardRadius,
        boxShadow: !itemCards && (mod.style.shadowSize ?? 0) > 0
          ? buildModuleShadow(mod.style.shadowSize ?? 0, scale)
          : undefined,
      }}
      aria-hidden
    >
      <div className="w-full h-full overflow-hidden" style={{ borderRadius: cardRadius }}>
        <div style={{ width: mod.size.w, height: mod.size.h, zoom: scale }}>
          <ModulePreview mod={mod} source={dataSource} />
        </div>
      </div>
      <button
        type="button"
        data-testid="pinned-ghost-tag"
        className="pointer-events-auto absolute top-0 left-0 flex items-center gap-1 rounded-br bg-hs-accent/85 px-1.5 py-0.5 text-white whitespace-nowrap hover:underline underline-offset-2"
        style={{ fontSize: Math.max(7, 9 * scale), borderTopLeftRadius: mod.style.borderRadius * scale }}
        title={title}
        aria-label={title}
        onMouseEnter={() => setHot(true)}
        onMouseLeave={() => setHot(false)}
        onClick={(e) => {
          e.stopPropagation();
          onJump();
        }}
      >
        <Layers size={Math.max(8, 10 * scale)} strokeWidth={2} aria-hidden="true" />
        {t('canvas.pinnedGhost.tag', { screen: from })}
      </button>
    </div>
  );
}

/**
 * Where the display draws its pagination dots (geometry shared with
 * PaginationDots via lib/constants), so nobody parks a progress bar or a QR
 * code under them. Drawn in canvas pixels on the assumption that the kiosk
 * runs at the display's native resolution, above the modules because overlap
 * is the thing it exists to show. No label: it would take canvas room of its
 * own. The dot shapes carry a tooltip instead and are the only part that
 * takes the pointer.
 */
function DotsGuide({ screenCount, scale, t }: { screenCount: number; scale: number; t: TranslateFn }) {
  const compact = screenCount > MAX_PAGINATION_DOTS;
  const title = t('canvas.dotsGuide');
  return (
    <div
      data-testid="dots-guide"
      className="absolute inset-x-0 flex items-center justify-center pointer-events-none"
      style={{ bottom: PAGINATION_BOTTOM_PX * scale, height: PAGINATION_HIT_PX * scale, gap: PAGINATION_GAP_PX * scale, zIndex: 9990 }}
      aria-hidden
    >
      {compact ? (
        <span
          className="pointer-events-auto rounded-full border border-dashed border-white/30"
          style={{ width: PAGINATION_COMPACT_W_PX * scale, height: PAGINATION_HIT_PX * scale }}
          title={title}
        />
      ) : (
        Array.from({ length: screenCount }, (_, i) => (
          <span
            key={i}
            className="flex items-center justify-center"
            style={{ width: PAGINATION_HIT_PX * scale, height: PAGINATION_HIT_PX * scale }}
          >
            <span
              className="pointer-events-auto rounded-full border border-white/40 bg-white/15"
              style={{ width: PAGINATION_DOT_PX * scale, height: PAGINATION_DOT_PX * scale }}
              title={title}
            />
          </span>
        ))
      )}
    </div>
  );
}

function GridOverlay({ scale }: { scale: number }) {
  const scaledGrid = GRID_SIZE * scale;
  if (scaledGrid < 6) return null;

  return (
    <svg
      className="absolute inset-0 w-full h-full pointer-events-none"
      style={{ zIndex: 0 }}
    >
      <defs>
        <pattern
          id="editor-grid"
          width={scaledGrid}
          height={scaledGrid}
          patternUnits="userSpaceOnUse"
        >
          <circle cx={scaledGrid} cy={scaledGrid} r={0.5} fill="rgba(255,255,255,0.45)" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#editor-grid)" />
    </svg>
  );
}

function DragGhost({
  mod,
  scale,
  x,
  y,
  guides,
  t,
}: {
  mod: ModuleInstance;
  scale: number;
  x: number;
  y: number;
  guides: AlignmentGuide[];
  t: TranslateFn;
}) {
  return (
    <>
      {/* Alignment guides: a line across the canvas for each neighbour edge
          or center the ghost is currently snapped to. */}
      {guides.map((g) => (
        <div
          key={`${g.axis}-${g.value}`}
          className="absolute pointer-events-none bg-pink-500"
          style={
            g.axis === 'x'
              ? { left: g.value * scale - 0.5, top: 0, width: 1, height: '100%', zIndex: 9998 }
              : { top: g.value * scale - 0.5, left: 0, height: 1, width: '100%', zIndex: 9998 }
          }
        />
      ))}
      <div
        className="absolute border-2 border-hs-accent border-dashed rounded pointer-events-none"
        style={{
          left: x * scale,
          top: y * scale,
          width: mod.size.w * scale,
          height: mod.size.h * scale,
          zIndex: 9999,
          backgroundColor: 'var(--hs-accent-soft)',
        }}
        aria-label={t('canvas.ghostCoordinatesAriaLabel', { x, y })}
      >
        <div className="absolute -top-5 left-0 text-[10px] text-hs-accent-hover whitespace-nowrap font-mono">
          {x}, {y}
        </div>
      </div>
    </>
  );
}

export default function EditorCanvas({ onScaleChange, canvasRef }: { onScaleChange?: (scale: number) => void; canvasRef?: React.RefObject<HTMLDivElement | null> }) {
  const t = useTranslate('editor');
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerCanvasRef = useRef<HTMLDivElement>(null);
  const { config, selectedDisplayId, selectedScreenId, selectedModuleId, selectModule, selectScreen, resizeModule, addScreen, copyScreensFromDisplay } = useEditorStore();
  const previewData = usePreviewData();

  // In multi-display mode, the canvas renders at the currently-selected
  // display's resolution so modules lay out against the actual target screen.
  const dims = config
    ? getActiveDimensions(config, selectedDisplayId)
    : { width: 1080, height: 1920 };
  const displayWidth = dims.width;
  const displayHeight = dims.height;

  const baseScale = useCanvasBaseScale(scrollRef, displayWidth, displayHeight);

  const { userZoom, effectiveScale, zoomIn, zoomOut, resetZoom } = useCanvasZoom(
    baseScale,
    scrollRef,
    innerCanvasRef,
  );

  const { setNodeRef } = useDroppable({ id: 'canvas-drop' });

  const { dragState, isDragging, scaleAtDragStartRef } = useCanvasDragState(effectiveScale);

  // The zone the wall runs in: the saved one, or the hub's while none is
  // saved, never this laptop's.
  const householdTimezone = useEditorHouseholdTimezone();
  const now = useWallClock(householdTimezone);

  // Notify parent of effective scale for drag calculations.
  // Skip during drags so the parent's ref keeps the drag-start scale.
  useEffect(() => {
    if (!isDragging) {
      onScaleChange?.(effectiveScale);
    }
  }, [effectiveScale, onScaleChange, isDragging]);

  // Stable identity while settings are untouched so the memoized module
  // previews don't re-render on unrelated canvas re-renders (polls, clock).
  const { members: familyMembers, groups: familyGroups, revision: familyRevision, error: familyError } = useFamilyData();
  const settings = config?.settings;
  // The selected display's own theme override counts, as it does on its wall.
  const fullscreenTheme = config ? getActiveFullscreenTheme(config, selectedDisplayId) : undefined;
  const previewSettings: PreviewSettings | null = useMemo(() => {
    if (!settings) return null;
    const previewLocation = getLocation(settings);
    return {
      latitude: previewLocation?.lat,
      longitude: previewLocation?.lon,
      locationName: settings.locationName,
      timezone: householdTimezone,
      globalProvider: settings.weather.provider,
      units: settings.weather.units,
      fullscreenTheme,
      timeFormat: settings.timeFormat,
      calendarPeople: calendarPeopleForFamily(familyMembers, settings.calendar),
      calendarPeopleState: !familyRevision && hasCalendarOwners(settings.calendar)
        ? familyError ? 'failed' : 'loading' : undefined,
      familyGroups,
      calendarOrder: settings.calendar?.calendarOrder,
      calendarConfigured: hasAnyCalendarSource(settings.calendar, familyMembers),
    };
  }, [settings, fullscreenTheme, householdTimezone, familyMembers, familyGroups, familyRevision, familyError]);

  // One normalized source for every module preview, built with the same
  // adapter contract the display uses. Memoized because ModulePreview is
  // memoized: a fresh source object every render would defeat it and reset
  // module-internal state (video playback, animations) on each clock tick.
  const displaysForPicker = config?.displays;
  const previewSource = useMemo(
    () => toEditorSource(
      previewSettings,
      previewData,
      // TargetPicker footprint matters for sizing; empty here would hide the
      // picker behind isLegacyMode even when allowRetargeting is on.
      displayDescriptors(displaysForPicker),
      selectedDisplayId,
    ),
    [previewSettings, previewData, displaysForPicker, selectedDisplayId],
  );
  const activeScreens = useMemo(
    () => (config ? getActiveScreens(config, selectedDisplayId) : []),
    [config, selectedDisplayId],
  );
  const currentScreen = activeScreens.find((s) => s.id === selectedScreenId);
  const activeDisplay = selectedDisplayId
    ? config?.displays?.find((d) => d.id === selectedDisplayId)
    : undefined;
  // The first other display that actually has screens to copy: the offer is
  // only useful when there is something on the other end of it.
  const copySource = activeDisplay
    ? config?.displays?.find((d) => d.id !== activeDisplay.id && d.screens.length > 0)
    : undefined;

  // Live shared-state snapshot for the condition badges. Poll only while
  // something on this display is actually gated: the GET also arms the
  // display's fast re-reporting, so an idle editor shouldn't hold it open.
  const anyConditionGated = activeScreens.some(screenReadsLiveValues);
  const liveState = useEditorSharedState(selectedDisplayId, anyConditionGated);
  const verdictStates = liveState.states;

  // Poll the server-side background cache so the editor shows the same
  // rotating background that the display is using.
  const rotatingBackground = useActiveBackground(
    currentScreen?.id,
    isRotationActive(currentScreen?.backgroundRotation),
    currentScreen ? buildRotationKey([currentScreen]) : undefined,
  );

  // Reset zoom when switching screens
  const prevScreenId = useRef(selectedScreenId);
  useEffect(() => {
    if (selectedScreenId !== prevScreenId.current) {
      prevScreenId.current = selectedScreenId;
      resetZoom();
    }
  }, [selectedScreenId, resetZoom]);

  const snapEnabled = useEditorStore((s) => s.snapEnabled);
  const canUndo = useEditorStore((s) => s._past.length > 0);
  const canRedo = useEditorStore((s) => s._future.length > 0);

  // Every finished resize drag is followed by a click: on the handle when
  // released there, or on the canvas div itself when released anywhere else
  // (the click targets the nearest common ancestor of the mousedown and
  // mouseup targets). Either way it bubbles here and would read as a
  // background click, dropping the selection the user just finished
  // resizing. Swallow exactly that one click; the next mousedown clears a
  // stale swallow (a resize that ended without a trailing click, e.g.
  // released outside the window) so it can never eat a later click.
  const swallowNextCanvasClickRef = useRef(false);
  const handleResizeEnd = useCallback(() => {
    swallowNextCanvasClickRef.current = true;
  }, []);

  // Module right-click menu. Closed whenever the screen changes underneath it.
  const [moduleMenu, setModuleMenu] = useState<ModuleMenuState | null>(null);
  useEffect(() => { setModuleMenu(null); }, [selectedScreenId, selectedDisplayId]);

  // The display only draws pagination dots when they are switched on for it
  // and more than one screen rotates, and what rotates is the active
  // profile's slice of the enabled screens, the same resolution the kiosk
  // runs (schedule windows aside).
  const rotatingScreens = useMemo(() => {
    if (!config) return [];
    const enabled = activeScreens.filter((s) => s.enabled !== false && !showsOnlyWhenOpened(s));
    const display = selectedDisplayId ? config.displays?.find((d) => d.id === selectedDisplayId) : undefined;
    const profiles = display ? getDisplayProfiles(display, config.profiles) : config.profiles;
    return resolveProfileScreens(enabled, profiles, getActiveProfileId(config, selectedDisplayId), now);
  }, [config, activeScreens, selectedDisplayId, now]);
  const rotatingScreenCount = rotatingScreens.length;
  const showDotsGuide = rotatingScreenCount > 1 && !!config && displayShowsPaginationDots(config.settings, activeDisplay);

  // Modules other screens of this display show on every screen, drawn here
  // as ghosts where the wall will draw them (same list the wall's
  // PinnedModuleLayer mounts). The selected screen's own pinned modules are
  // ordinary, editable modules on this canvas. A switched-off module is
  // skipped: it is not on the wall and its home screen is where it is dimmed.
  const pinnedGhosts = useMemo(
    () => collectPinnedModules(activeScreens).filter((p) => p.screenId !== selectedScreenId && p.mod.enabled !== false),
    [activeScreens, selectedScreenId],
  );
  // Where the wall will draw this screen's way back, and with which look:
  // the wall's own answer, from the modules it shows on every screen.
  const backPlace = useMemo(() => {
    if (!currentScreen || !showsOnlyWhenOpened(currentScreen)) return null;
    const everyScreen = collectPinnedModules(activeScreens).filter((p) => p.mod.enabled !== false).map((p) => p.mod);
    return openedScreenBackPlace(currentScreen, everyScreen, { w: displayWidth, h: displayHeight });
  }, [currentScreen, activeScreens, displayWidth, displayHeight]);
  const screenLabel = useCallback((screenId: string) => {
    const index = activeScreens.findIndex((s) => s.id === screenId);
    const name = activeScreens[index]?.name.trim();
    return name || t('screenTabs.newScreenName', { number: index + 1 });
  }, [activeScreens, t]);

  // The Display Control dock on the canvas shows the real rotation, with the
  // display's other switched-on screens there for a dock with its own
  // buttons, and the selected tab marked. A tap there selects the module
  // like any other, so showing a screen is a no-op here.
  const rotationState = useMemo<RotationState>(() => ({
    screens: rotatingScreens.map(toDockScreen),
    // A screen that shows only when opened and is out of reach right now
    // (outside its hours; conditions judged from the display's live values
    // when it has reported) is marked, so its open buttons draw dimmed.
    allScreens: activeScreens.filter((s) => s.enabled !== false).map((s) => {
      const dock = toDockScreen(s);
      if (!showsOnlyWhenOpened(s)) return dock;
      const outOfHours = !isModuleVisible(s.schedule, now);
      const conditionsUnmet = !!verdictStates && (s.visibility?.conditions.length ?? 0) > 0 && !evaluateVisibility(s.visibility, verdictStates, now);
      return outOfHours || conditionsUnmet ? { ...dock, unavailable: true } : dock;
    }),
    activeScreenId: selectedScreenId ?? null,
    showScreen: () => {},
    ...(showDotsGuide ? { dotsWidth: paginationDotsWidth(rotatingScreenCount) } : {}),
  }), [rotatingScreens, rotatingScreenCount, showDotsGuide, activeScreens, selectedScreenId, now, verdictStates]);

  if (!currentScreen) {
    // A display with no screens at all is a different problem from "nothing
    // selected": there is nothing to select, and the only way forward used to
    // be a "+" at the far end of the toolbar.
    if (activeScreens.length === 0 && activeDisplay) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <Monitor size={38} strokeWidth={1.5} className="text-hs-text-faint opacity-40" />
          <p className="mt-3 text-sm text-hs-text-body">
            {t('canvas.emptyDisplay.title', { name: activeDisplay.name })}
          </p>
          <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-hs-text-faint">
            {t('canvas.emptyDisplay.body')}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Button variant="primary" size="sm" onClick={() => addScreen(t('screenTabs.newScreenName', { number: 1 }))}>
              <Plus className="h-3.5 w-3.5" />
              {t('canvas.emptyDisplay.addScreen')}
            </Button>
            {copySource && (
              <Button variant="secondary" size="sm" onClick={() => copyScreensFromDisplay(copySource.id)}>
                <Copy className="h-3.5 w-3.5" />
                {t('canvas.emptyDisplay.copyFrom', { name: copySource.name })}
              </Button>
            )}
          </div>
        </div>
      );
    }
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 text-hs-text-faint">
        <LayoutDashboard size={40} strokeWidth={1.5} className="opacity-30" />
        <p className="text-sm">{t('canvas.noScreenSelected')}</p>
      </div>
    );
  }

  const canvasW = displayWidth * effectiveScale;
  const canvasH = displayHeight * effectiveScale;

  const toCanvasPoint = (e: React.MouseEvent) => {
    const rect = innerCanvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return { x: (e.clientX - rect.left) / effectiveScale, y: (e.clientY - rect.top) / effectiveScale };
  };

  // A plain click selects what was clicked, and clicking a selected module
  // again keeps it selected. DOM hit-testing only ever reaches the topmost
  // module, which would make anything behind a covering module (worst case:
  // a fillsCanvas module) unreachable, so Alt/Option+click resolves the
  // click geometrically and cycles through everything under the cursor,
  // wrapping around; the right-click menu's "select behind" is the same
  // thing for people who never learn the modifier. A drag's trailing click
  // keeps the dragged module selected.
  const handleModuleClick = (clickedId: string, e: React.MouseEvent, movedSinceDown: boolean) => {
    const point = !movedSinceDown && e.altKey && currentScreen ? toCanvasPoint(e) : null;
    if (!point) {
      selectModule(clickedId);
      return;
    }
    const { x, y } = point;
    const hits = stackOrder(currentScreen!.modules)
      .filter((m) =>
        x >= m.position.x && x <= m.position.x + m.size.w &&
        y >= m.position.y && y <= m.position.y + m.size.h,
      )
      .reverse(); // topmost first
    if (hits.length === 0) {
      selectModule(clickedId);
      return;
    }
    const idx = hits.findIndex((m) => m.id === selectedModuleId);
    selectModule(idx === -1 ? hits[0].id : hits[(idx + 1) % hits.length].id);
  };

  const handleModuleContextMenu = (moduleId: string, e: React.MouseEvent) => {
    const point = toCanvasPoint(e);
    if (!point) return;
    selectModule(moduleId);
    setModuleMenu({ moduleId, x: e.clientX, y: e.clientY, canvasX: point.x, canvasY: point.y });
  };

  return (
    <div className="relative flex-1 flex flex-col overflow-hidden bg-hs-canvas">
      {/* Scrollable canvas area. A click anywhere in it that no module
          claimed (the grey workspace around the frame as much as an empty
          patch inside it) clears the selection, so the screen settings are
          never more than one click away. */}
      <div
        ref={scrollRef}
        data-testid="editor-workspace"
        className="flex-1"
        style={{ overflow: isDragging && userZoom <= 1 ? 'hidden' : 'auto', scrollbarGutter: 'stable' }}
        onMouseDownCapture={() => {
          swallowNextCanvasClickRef.current = false;
        }}
        onClick={() => {
          if (swallowNextCanvasClickRef.current) {
            swallowNextCanvasClickRef.current = false;
            return;
          }
          selectModule(null);
        }}
      >
        {/* Spacer: centers canvas when it fits, expands when zoomed in.
            width: max-content is what makes the expansion symmetric: a block's
            width never grows to fit content (its height does), so an oversized
            canvas used to overflow the spacer leftward under justify-center:
            negative-direction overflow the scroll container can't reach,
            hiding the canvas's left edge at scrollLeft 0. The extra bottom
            padding keeps the frame's bottom edge clear of the floating
            toolbar (matched by useCanvasBaseScale's reserve). */}
        <div
          className="flex items-center justify-center"
          style={{ width: 'max-content', minWidth: '100%', minHeight: '100%', padding: 16, paddingBottom: 16 + CANVAS_TOOLBAR_RESERVE_PX }}
        >
          {/* The canvas paints the same ground the wall does, so a card's
              transparency, border and text colour can be judged here and look
              the same on the display. The ring around it is editor chrome and
              is deliberately a different colour. */}
          <div
            ref={(node) => {
              setNodeRef(node);
              innerCanvasRef.current = node;
              if (canvasRef) (canvasRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
            }}
            data-testid="editor-canvas"
            className="relative ring-[6px] ring-[#1e293b] overflow-hidden shrink-0"
            style={{
              width: canvasW,
              height: canvasH,
              background: DISPLAY_BACKGROUND,
              borderRadius: 8,
              // Contain module zIndexes (incl. the selected-module lift) so
              // they can't compete with editor chrome outside the canvas.
              isolation: 'isolate',
            }}
          >
            <PageBackgroundProvider>
              <CanvasBackground
                screenBackground={resolveScreenBackground(currentScreen, rotatingBackground)}
                canvas={{ w: displayWidth, h: displayHeight }}
                scale={effectiveScale}
                shade={currentScreen.shade}
                effects={currentScreen.effects}
              />
              {snapEnabled && <GridOverlay scale={effectiveScale} />}
              {isScreenEmpty(currentScreen) && (
                <EmptyScreenPlaceholder scale={effectiveScale} screenId={currentScreen.id} t={t} />
              )}
              <RotationProvider value={rotationState}>
              {currentScreen.modules.map((mod) => (
                <DraggableModule
                  key={mod.id}
                  mod={mod}
                  screenId={currentScreen.id}
                  lock={layoutLockOf(currentScreen, mod)}
                  scale={effectiveScale}
                  onSelect={(e, movedSinceDown) => handleModuleClick(mod.id, e, movedSinceDown)}
                  onContextMenu={(e) => handleModuleContextMenu(mod.id, e)}
                  dataSource={previewSource}
                  now={now}
                  verdictStates={verdictStates}
                  source={liveState.source}
                />
              ))}
              {pinnedGhosts.map(({ mod, screenId }) => (
                <PinnedGhost
                  key={mod.id}
                  mod={mod}
                  scale={effectiveScale}
                  from={screenLabel(screenId)}
                  dataSource={previewSource}
                  onJump={() => {
                    selectScreen(screenId);
                    selectModule(mod.id);
                  }}
                  t={t}
                />
              ))}
              </RotationProvider>
              {showDotsGuide && !showsOnlyWhenOpened(currentScreen) && (
                <DotsGuide screenCount={rotatingScreenCount} scale={effectiveScale} t={t} />
              )}
              {showsOnlyWhenOpened(currentScreen) && config && backPlace && (
                // Where the wall's back chip and its strip will sit, so what
                // they take is seen here first, named the way the wall names
                // it (the screen of the first module that opens this one).
                // Inert, with a hover note: a click on the canvas selects.
                <div className="absolute left-0 top-0 pointer-events-none" style={{ width: displayWidth, height: displayHeight, zoom: effectiveScale, zIndex: 9990 }}>
                  <div className="pointer-events-auto">
                    <OpenedScreenBackChip
                      screen={currentScreen}
                      returnName={openersOf(activeScreens, currentScreen.id)[0]?.screen.name ?? null}
                      settings={config.settings}
                      onBack={() => {}}
                      inert
                      title={t('canvas.backChipTitle')}
                      place={backPlace}
                    />
                  </div>
                </div>
              )}
              {(() => {
                const sel = currentScreen.modules.find((m) => m.id === selectedModuleId);
                return sel ? (
                  <SelectionOverlay
                    mod={sel}
                    lock={layoutLockOf(currentScreen, sel)}
                    scale={effectiveScale}
                    displayWidth={displayWidth}
                    displayHeight={displayHeight}
                    onResize={(size) => resizeModule(selectedScreenId!, sel.id, size)}
                    onResizeEnd={handleResizeEnd}
                    now={now}
                    verdictStates={verdictStates}
                    statusSource={liveState.source}
                  />
                ) : null;
              })()}
              {dragState && (() => {
                const mod = currentScreen.modules.find((m) => m.id === dragState.moduleId);
                if (!mod) return null;
                const dragScale = scaleAtDragStartRef.current;
                // Same resolver the drop handler uses, so the ghost previews
                // exactly where the module will land (incl. alignment snap).
                const { x, y, guides } = resolveDragPosition(
                  mod.size,
                  mod.position.x + dragState.deltaX / dragScale,
                  mod.position.y + dragState.deltaY / dragScale,
                  currentScreen.modules.filter((m) => m.id !== mod.id),
                  { width: displayWidth, height: displayHeight },
                  snapEnabled,
                );
                return (
                  <DragGhost
                    mod={mod}
                    scale={dragScale}
                    x={x}
                    y={y}
                    guides={guides}
                    t={t}
                  />
                );
              })()}
            </PageBackgroundProvider>
          </div>
        </div>
      </div>

      {moduleMenu && selectedScreenId && (
        <ModuleContextMenu
          menu={moduleMenu}
          screenId={selectedScreenId}
          modules={currentScreen.modules}
          layoutLocked={!!currentScreen.layoutLocked}
          onClose={() => setModuleMenu(null)}
        />
      )}
      <LayoutLockedToast />
      <EditUndoToast />

      <CollageArrangeBar />
      <CanvasToolbar
        t={t}
        canUndo={canUndo}
        canRedo={canRedo}
        snapEnabled={snapEnabled}
        layoutLocked={!!currentScreen.layoutLocked}
        userZoom={userZoom}
        onUndo={() => useEditorStore.getState().undo()}
        onRedo={() => useEditorStore.getState().redo()}
        onToggleSnap={() => useEditorStore.getState().toggleSnap()}
        onToggleLayoutLock={() => useEditorStore.getState().updateScreen(currentScreen.id, {
          layoutLocked: currentScreen.layoutLocked ? undefined : true,
        })}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onResetZoom={resetZoom}
      />
    </div>
  );
}

/**
 * Reads the PageBackgroundContext override and renders the same background
 * layer the wall paints: picture, effects and shade. Laid out at the wall's
 * size and scaled down as a whole, because the patterns draw their tiles in
 * fixed pixels: in a box of the canvas's own size a tile would stay as large
 * as it is on the wall.
 */
function CanvasBackground({ screenBackground, canvas, scale, shade, effects }: {
  screenBackground: string | undefined;
  canvas: PictureBox;
  scale: number;
  shade: BackgroundShade | undefined;
  effects: BackgroundEffects | undefined;
}) {
  const { overrideBackground } = usePageBackground();
  // The same canvas-sized copy the wall asks for, not the camera original:
  // the hub makes it once for both. A missing file falls back to the solid
  // color, the same as on the wall; the screen settings panel reports it.
  const bg = displaySizedUrl(overrideBackground || screenBackground, canvas);
  return (
    <div
      className="absolute left-0 top-0 pointer-events-none"
      style={{ width: canvas.w, height: canvas.h, transform: `scale(${scale})`, transformOrigin: '0 0', zIndex: -1 }}
    >
      <BackgroundMediaLayer src={bg} shade={shade} effects={effects} />
    </div>
  );
}
