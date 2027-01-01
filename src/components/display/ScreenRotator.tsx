'use client';

import { rememberHouseholdPlace } from '@/lib/sun-clock';
import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import type { ModuleManifest } from '@/lib/module-manifest';
import { setModuleOffer } from '@/lib/module-offer-store';
import type { Screen, GlobalSettings, Profile, DisplayRule } from '@/types/config';
import ScreenRenderer from './ScreenRenderer';
import BackgroundProviderLayer from './BackgroundProviderLayer';
import PinnedModuleLayer, { useShowingPinnedModules } from './PinnedModuleLayer';
import EmptyDisplayHint from './EmptyDisplayHint';
import LostWifiChip from './LostWifiChip';
import { isScreenEmpty } from '@/lib/display-filter';
import { selectRotatingScreens } from '@/lib/rotating-screens';
import PluginServiceLayer from './PluginServiceLayer';
import SleepOverlay from './SleepOverlay';
import AlertOverlay from './AlertOverlay';
import OverlayBoundary from './OverlayBoundary';
import { useAlertStore } from '@/stores/alert-store';
import { usePhotoShowStore } from '@/stores/photo-show-store';
import { useRecipeShowStore } from '@/stores/recipe-show-store';
import SystemUpdateOverlay from './SystemUpdateOverlay';
import TimerOverlay from './TimerOverlay';
import PhotoShowOverlay from './PhotoShowOverlay';
import { GrownUpPadLayer } from '@/components/modules/shared/GrownUpPad';
import RecipeShowOverlay from './RecipeShowOverlay';
import { settingsTimeFormat } from '@/lib/clock-time';
import NetworkIndicator from './NetworkIndicator';
import PaginationDots from './PaginationDots';
import { useWallTouch } from '@/hooks/useWallTouch';
import { useOpenedScreenState, useOpenedScreenBack } from './useOpenedScreenState';
import { useWallTapGuards, startScreenChangeGuard } from './useWallTapGuards';
import { useSetupHintMemory } from './useSetupHintMemory';
import { openedScreenBackPlace, showsOnlyWhenOpened } from '@/lib/on-demand-screen';
import { screensaverModeShown, screensaverScreen } from '@/lib/screensaver-screen';
import { placeAfterSetChange, planReturnFromOpened, planShowScreen, rotationBlockedBy, screensNearby } from '@/lib/rotation-state';
import { useDisplayControl } from './useDisplayControl';
import { useCalendarRefresh, useLibraryRefresh, useMealsRefresh } from '@/hooks/useRevisionRefresh';
import { useDisplayRules } from './useDisplayRules';
import { useBackgroundRotation } from './useBackgroundRotation';
import { screenBackgroundSrc } from '@/lib/screen-background';
import { useLiveConfig } from './useLiveConfig';
import type { DisplayDescriptor } from '@/lib/display-filter';
import { useSharedDisplayData } from './useSharedDisplayData';
import { usePrefetchNextScreen } from './usePrefetchNextScreen';
import { useBootWarmup } from './useBootWarmup';
import { useScreenRotationTimer } from './useScreenRotationTimer';
import { usePauseRotation } from './usePauseRotation';
import { useScreenTransition } from './useScreenTransition';
import { useWarmScreenCode } from './useWarmScreenCode';
import type { TransitionDirection } from '@/lib/transitions';
import { useSwipeNavigation } from './useSwipeNavigation';
import { useKeyNavigation } from './useKeyNavigation';
import { steppedWallBrightness } from '@/lib/wall-keys';
import { interactionIsHeld, releaseRotationHold, useInteractionHeld, useRotationHeld } from '@/lib/interaction-hold';
import { useTapRotationHold } from './useTapRotationHold';
import { resolveScreenDuration } from '@/lib/resolve-screen-duration';
import { resolveScreenTargetIndex } from '@/lib/resolve-screen-target';
import { useWallClock } from '@/hooks/useTZClock';
import { resolveProfile, isScreenInRotation, collectScreenConditionSourceKeys } from '@/lib/schedule';
import { artModeActive, artModeHidesDots } from '@/lib/screen-hours';
import { useSharedStateKeys } from '@/hooks/useSharedStateKeys';
import { DEFAULT_DISPLAY_WIDTH, DEFAULT_DISPLAY_HEIGHT, PAGINATION_CLEAR_PX } from '@/lib/constants';
import { getLocation } from '@/lib/location';
import { useIdleCursor } from '@/hooks/useIdleCursor';
import { useWallWakeLock } from '@/hooks/useWallWakeLock';
import { useFollowLanguage } from '@/components/display/useFollowLanguage';
import { RULE_WAKE_HOLD_MS } from '@/hooks/useSleepManager';
import { usePluginStore } from '@/stores/plugin-store';
import { pluginEventBus } from '@/lib/plugin-events';
import { setHostSettings } from '@/lib/plugin-host-settings';
import { WallDisplayIdProvider } from '@/hooks/useDisplayId';
import { ModuleSurfaceProvider } from '@/components/modules/module-surface';
import { RotationProvider, type RotationState } from '@/components/display/rotation-context';
import { BurnInProtectionProvider } from '@/components/display/burn-in-context';
import { WallCalendarEntryProvider, WallHideEventsProvider } from '@/components/display/wall-calendar-entry-context';
import { toDockScreen } from '@/lib/screen-dock';
import { installConsoleBuffer } from '@/lib/console-buffer';
import { paginationDotsWidth, paginationScale, showsPaginationDots } from '@/lib/pagination-dots';
import { DISPLAY_LAYERS } from '@/lib/display-layers';
import { usePixelShift } from '@/hooks/usePixelShift';
import { pixelShiftTransform } from '@/lib/pixel-shift';
import NoTimezoneBanner from '@/components/NoTimezoneBanner';
import { wallMayWrite } from '@/lib/calendar-write';

interface ScreenRotatorProps {
  screens: Screen[];
  settings: GlobalSettings;
  /**
   * The hub's own clock zone, which the display runs in while no zone is
   * saved. Handed down from the server render so the first client render
   * matches the server's HTML instead of switching to the kiosk's own zone.
   */
  hubTimezone: string;
  profiles?: Profile[];
  /** Condition → action rules owned by this display (config.rules in single-display mode). */
  rules?: DisplayRule[];
  /**
   * Multi-display routing key. When set, the live config hook re-filters
   * each `/api/config` poll for this display, and command/status traffic
   * targets this display's queue. Undefined = single-display mode.
   */
  displayId?: string;
  /**
   * Registered displays derived from `config.displays`. Passed through to
   * the display-control module so its target picker shows real display names.
   * Empty array = single-display mode (no display registry).
   */
  initialDisplays?: DisplayDescriptor[];
  /**
   * Start on this screen instead of the first one (`?screen=<id>`). If the
   * screen exists but is out of the rotation (disabled, off-profile, off-
   * schedule) it is still shown, pinned, until the first navigation.
   */
  initialScreenId?: string;
  /**
   * Editor preview (`?preview=1`): rotation held, sleep schedule ignored, no
   * command polling or status reports. What the Preview button opens.
   */
  preview?: boolean;
  /** The hub is brand new and not set up yet, so an empty wall asks for setup instead of saying it is empty. */
  setupPending?: boolean;
  /**
   * The ETag a wall's config read would have been answered with when the
   * server rendered this page (`wallConfigEtag`). The live config starts from
   * it, so a freshly loaded wall fetches the config only if it changed since.
   */
  configEtag?: string;
  /**
   * Which modules and services the hub offers, as the server knew it when it
   * rendered this page. Kept before the first module draws, so a part of a
   * module that is not offered never flashes. Absent means everything.
   */
  moduleOffer?: ModuleManifest | null;
}

const clearAlerts = () => useAlertStore.getState().clearAlerts();

const hideShownPhoto = () => usePhotoShowStore.getState().hide();
const hideShownRecipe = () => useRecipeShowStore.getState().hide();

export default function ScreenRotator({ screens: initialScreens, settings: initialSettings, hubTimezone, profiles: initialProfiles, rules: initialRules, displayId, initialDisplays, initialScreenId, preview = false, configEtag, moduleOffer = null, setupPending: initialSetupPending = false }: ScreenRotatorProps) {
  // Once, and before any module below renders.
  useState(() => setModuleOffer(moduleOffer));
  const { screens: allScreens, settings, timezoneSaved, profiles, rules, displays, setupPending } = useLiveConfig({
    initialScreens,
    initialSettings,
    hubTimezone,
    initialProfiles,
    displayId,
    initialDisplays,
    initialRules,
    initialConfigEtag: configEtag,
    initialSetupPending,
    pluginSurface: preview ? 'preview' : 'display',
  });
  useFollowLanguage(settings);
  const loadPlugins = usePluginStore((s) => s.loadPlugins);
  // Subscribe to plugin count to trigger re-render when plugins finish loading
  usePluginStore((s) => s.plugins.size);
  const cursorRef = useIdleCursor(settings.cursorHideSeconds ?? 3);
  useWallWakeLock(!preview);
  // Burn-in protection: the whole root box steps along a small lattice once
  // a minute. Never in the editor's preview, which must stay pixel-exact.
  const burnInProtection = !preview && settings.pixelShift === true;
  const wallCalendarEntry = !preview && wallMayWrite(settings);
  const pixelShift = usePixelShift(burnInProtection);

  // A Preview window shows the plugin builds the editor is developing against.
  useEffect(() => { loadPlugins(preview ? 'preview' : 'display'); }, [loadPlugins, preview]);

  // Install the console ring buffer so the `dump-console-log` command
  // can return recent browser logs as part of a diagnostics bundle.
  useEffect(() => {
    const uninstall = installConsoleBuffer();
    return () => uninstall();
  }, []);
  const [currentIndex, setCurrentIndex] = useState(0);
  // Bumped on manual navigation to reset the auto-rotation timer
  const [rotationEpoch, setRotationEpoch] = useState(0);
  // The requested start screen, consumed by the first screen-set effect that
  // finds it in the rotation. While it is not in the rotation (disabled,
  // off-profile) it is rendered pinned instead: a preview of the screen
  // being edited must show that screen, whatever the rotation thinks.
  const startScreenRef = useRef<string | null>(initialScreenId ?? null);
  const [pinnedScreenId, setPinnedScreenId] = useState<string | null>(initialScreenId ?? null);
  // A screen that shows only when opened, while it is up. Set beside
  // pinnedScreenId, cleared with it by forgetStartScreen. This half holds
  // only the state, because the navigation callbacks below clear it; the way
  // back (useOpenedScreenBack) is built from those callbacks further down.
  const { opened, openedRef, setOpened, openedRestarts, restartOpened } = useOpenedScreenState();

  // Viewport measurement lives here (not in ScreenRenderer) so it persists across screen transitions
  const [viewportSize, setViewportSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    function update() {
      setViewportSize({ w: window.innerWidth, h: window.innerHeight });
    }
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const displayW = settings.displayWidth || DEFAULT_DISPLAY_WIDTH;
  const displayH = settings.displayHeight || DEFAULT_DISPLAY_HEIGHT;
  const scale = viewportSize.w > 0
    ? Math.min(viewportSize.w / displayW, viewportSize.h / displayH)
    : 0; // Start at 0 (invisible) until measured, preventing unscaled flash

  // Exclude disabled screens before profile resolution
  const enabledScreens = useMemo(
    () => allScreens.filter((s) => s.enabled !== false),
    [allScreens],
  );

  // Schedules that name sunrise or sunset read them from the household's
  // place. Told here, above everything on the wall that judges a schedule.
  rememberHouseholdPlace(settings);

  // Re-evaluate profile schedule every minute (timezone-aware)
  const now = useWallClock(settings.timezone, 60_000);

  // Filter out screens whose schedule excludes "now" or whose visibility
  // conditions are not met. The subscription is scoped to the keys the
  // screens' own condition trees reference (same targeted pattern as
  // ScreenRenderer and useDisplayRules), so a publish to any other key never
  // re-renders the rotator, and a config with no conditional screen never
  // subscribes at all. `time` conditions ride the minute clock above.
  // Falls back to enabledScreens when the filter leaves nothing: better to
  // show something than a blank kiosk. Mirrors resolveProfileScreens'
  // "no match → all screens" safety.
  const screenConditionKeys = useMemo(() => collectScreenConditionSourceKeys(enabledScreens), [enabledScreens]);
  const screenStates = useSharedStateKeys(screenConditionKeys);
  // A screen that shows only when opened never takes a turn. It stays in
  // enabledScreens for the dock, the rules and an open button to reach.
  const turnScreens = useMemo(() => enabledScreens.filter((s) => !showsOnlyWhenOpened(s)), [enabledScreens]);
  const availableScreens = useMemo(() => {
    const filtered = turnScreens.filter((s) => isScreenInRotation(s, now, screenStates));
    return filtered.length > 0 ? filtered : turnScreens;
  }, [turnScreens, now, screenStates]);

  // The profile in effect is what the heartbeat reports, not the manual pick:
  // a scheduled profile overrides the pick, and a phone that showed the pick
  // would name screens the wall is not showing.
  const resolvedProfile = useMemo(
    () => resolveProfile(availableScreens, profiles, settings.activeProfile, now),
    [availableScreens, profiles, settings.activeProfile, now],
  );

  // Last filter before the rotation list is final: a screen nobody has put
  // anything on yet does not get a turn on the wall (see selectRotatingScreens
  // for what counts as empty, and for the all-empty case the watermark owns).
  // The dots, the rotation timer, prefetch and the screen count reported to
  // the hub all read this same list, so a skipped screen leaves no dot behind
  // and no gap in "2 of 3".
  const screens = useMemo(
    () => selectRotatingScreens(resolvedProfile.screens),
    [resolvedProfile],
  );

  // Stable key derived from resolved screen IDs: changes only when actual set changes
  const screenKey = screens.map((s) => s.id).join(',');

  // Compute safeIndex early so display control hook can use it
  const safeIndex = (currentIndex >= 0 && currentIndex < screens.length) ? currentIndex : 0;
  const currentScreen = screens[safeIndex];
  const currentDuration = currentScreen
    ? resolveScreenDuration(currentScreen, settings)
    : settings.rotationIntervalMs;

  // Display rules: a firing `showScreen` rule pins its target as a takeover
  // render source, without touching currentIndex: rotation resumes exactly
  // where it left off when the takeover ends.
  //
  // This MUST stay above useDisplayControl: it produces `renderedScreen`,
  // which useDisplayControl consumes. `wake`/`sleep`-action firings therefore
  // come back as counters and are performed by an effect below, where the
  // sleep manager is in scope.
  const {
    takeoverScreen,
    takeoverOverridesSleep,
    releaseActiveTakeover,
    wakeRequest,
    sleepRequest,
  // A preview window runs no rules: a sleep rule would black it out and a
  // showScreen takeover would swap out the screen being previewed.
  } = useDisplayRules(preview ? undefined : rules, allScreens, settings.timezone);
  // A pinned start screen only matters while it is outside the rotation;
  // once the rotation contains it, currentIndex already points at it.
  const pinnedScreen = pinnedScreenId && !screens.some((s) => s.id === pinnedScreenId)
    ? allScreens.find((s) => s.id === pinnedScreenId) ?? null
    : null;
  // The screen the display rests on while it dims by itself (a screen picked
  // as the screensaver). It may be switched off, so it is looked up in every
  // screen. `resting` follows the sleep state, which is only known further
  // down (useDisplayControl reads renderedScreen), so an effect there sets it.
  // A rule's screen still wins: an alert must show. Under it the rotation,
  // a pinned screen and an opened screen all stay as they are, so the first
  // touch goes back to exactly where the display was.
  const screensaverTarget = useMemo(() => screensaverScreen(settings.screensaver, allScreens), [settings.screensaver, allScreens]);
  const [resting, setResting] = useState(false);
  const restingScreen = resting ? screensaverTarget : null;
  const renderedScreen = takeoverScreen ?? restingScreen ?? pinnedScreen ?? currentScreen;
  // The screen to come back to: the one in front, or under a rest the one the
  // display left to rest. Nobody chose to be on the screensaver's screen.
  const leftScreenId = (takeoverScreen ?? pinnedScreen ?? currentScreen)?.id ?? null;

  // renderedScreen is where the wall is headed; shownScreen is what it draws,
  // which stays on the screen being left while a move waits for the new
  // one's module code. `move` asks for a move with the chosen effect.
  const { shown: shownScreen, move } = useScreenTransition(settings, renderedScreen ?? null, allScreens);
  const shownScreenId = shownScreen?.id ?? null;

  // Poll background rotation for the profile-visible screens plus, while a
  // takeover pins a screen excluded from normal rotation (the feature's
  // primary alert-screen shape), that screen: its rotating background must
  // keep cycling for the takeover's duration. Not allScreens: that would
  // poll every off-rotation screen's background around the clock.
  // The screen still drawn while a move waits keeps its rotating background too.
  const backgroundScreens = useMemo(() => {
    // The screensaver's screen is kept ready all the time, not only while
    // the display rests: it is often in no other list (switched off), and its
    // first rest must not start on an empty frame.
    const extra = [takeoverScreen, pinnedScreen, shownScreen, screensaverTarget].filter((s, i, list): s is Screen =>
      !!s && !screens.some((r) => r.id === s.id) && list.findIndex((o) => o?.id === s.id) === i);
    if (extra.length === 0) return screens;
    return [...screens, ...extra];
  }, [screens, takeoverScreen, pinnedScreen, shownScreen, screensaverTarget]);
  const rotatingBackgrounds = useBackgroundRotation(backgroundScreens);

  // Navigation moves with the chosen effect (useScreenTransition).
  // Timer reset is handled by the `[safeIndex]` effect below, no explicit
  // epoch bump needed here (would otherwise fire twice per nav).
  // Every navigation releases an active rule takeover (human wins): the
  // rotation timer is suspended during a takeover, so any call here is a
  // human or remote action. The release is a no-op when no takeover is up.
  //
  // Backward navigation passes 'backward' so directional transition effects
  // (slide, slide-up, flip) animate the way the navigation moves. goToScreen
  // compares against a ref of the current index rather than listing it as a
  // dependency: that would churn its identity (it's handed to
  // usePauseRotation) on every screen change.
  const safeIndexRef = useRef(safeIndex);
  useEffect(() => { safeIndexRef.current = safeIndex; }, [safeIndex]);
  // nextScreen and prevScreen read the screen count the same way: nextScreen
  // is the rotation timer's onAdvance, and a new identity re-arms the dwell.
  // A conditional screen leaving or joining mid-dwell must not restart the
  // countdown for the screen that is showing (and a gate that flips often
  // could otherwise hold rotation forever).
  const screenCountRef = useRef(screens.length);
  useEffect(() => { screenCountRef.current = screens.length; }, [screens.length]);

  // Any navigation also forgets the requested start screen (see
  // startScreenRef): both the pin and the "land here when the rotation next
  // includes it" intent, so a later profile switch cannot yank the display
  // back to it.
  const forgetStartScreen = useCallback(() => {
    startScreenRef.current = null;
    setPinnedScreenId(null);
    setOpened(null);
  }, [setOpened]);

  // Everything a move changes about where the wall is headed goes in its
  // update: the takeover or the pinned or opened screen it lets go of as much
  // as the index. The screen drawn then follows in one go, so the move from
  // an opened screen back to Home leaves the opened screen, and does not
  // slide Home in over Home.
  const leaveScreenInFront = useCallback(() => {
    releaseActiveTakeover();
    forgetStartScreen();
  }, [releaseActiveTakeover, forgetStartScreen]);

  const goToScreen = useCallback((index: number, direction: TransitionDirection = index < safeIndexRef.current ? 'backward' : 'forward') => {
    move(() => {
      leaveScreenInFront();
      setCurrentIndex(index);
    }, direction);
  }, [leaveScreenInFront, move]);

  const nextScreen = useCallback(() => {
    const count = screenCountRef.current;
    if (count <= 1) { leaveScreenInFront(); return; }
    move(() => {
      leaveScreenInFront();
      setCurrentIndex((prev) => (prev + 1) % count);
    });
  }, [leaveScreenInFront, move]);

  const prevScreen = useCallback(() => {
    const count = screenCountRef.current;
    if (count <= 1) { leaveScreenInFront(); return; }
    move(() => {
      leaveScreenInFront();
      setCurrentIndex((prev) => (prev - 1 + count) % count);
    }, 'backward');
  }, [leaveScreenInFront, move]);

  const resetRotation = useCallback(() => {
    setRotationEpoch((e) => e + 1);
  }, []);

  // The pause gesture and the progress line both live on the dots, so with
  // the dots off neither exists. Folding this into `pauseEnabled` lets the
  // hook's own "feature switched off" clear release a pause taken before the
  // dots went away, which would otherwise freeze rotation with no pill and no
  // gesture left to resume it.
  const showDots = showsPaginationDots(settings);
  const dotsScale = paginationScale(displayW, displayH, useWallTouch());

  // All pause state and the double-tap gesture. Must run above
  // useDisplayControl, which consumes `clearPause` for its remote next/prev.
  const { paused, pausedUntil, handleDotClick, clearPause } = usePauseRotation({
    pauseEnabled: showDots && (settings.pauseEnabled ?? true),
    pauseTimeoutSeconds: settings.pauseTimeoutSeconds,
    activeIndex: safeIndex,
    screenKey,
    goToScreen,
    // A pause does not run out while a screen that shows only when opened
    // is up: the rotation is held anyway, and the pill is out of sight.
    frozen: opened !== null,
  });

  // Remote `goto-screen` command: the payload is a raw id-or-name string
  // (voice says names) resolved here against every switched-on screen; the
  // hub never sees this display's screens, so resolution can't happen there.
  // A rotating screen is jumped to; one outside the rotation (shows only
  // when opened, off-profile) is shown the way a dock button shows it, for
  // its quiet time or one dwell. A switched-off screen or a typo'd sentence
  // is ignored with a warn. Declared after showScreen below.

  // What the Display Control dock sees: the rotation list and every
  // switched-on screen, each with its icon settled once per list, the screen
  // in front of the user (during a rule takeover or a pinned screen not the
  // rotation's own index), and a way to show a screen that clears a pause
  // the way a dot tap does.
  const dockScreens = useMemo(() => screens.map(toDockScreen), [screens]);
  // Every screen something may show right now: the switched-on screens, less
  // any that show only when opened whose schedule or conditions say not now.
  // The dock's tiles, the open buttons and the phone's command all read it,
  // so an evening-only Recipe book has no door in the morning.
  const openableScreens = useMemo(
    () => enabledScreens.filter((s) => !showsOnlyWhenOpened(s) || isScreenInRotation(s, now, screenStates)),
    [enabledScreens, now, screenStates],
  );
  const dockAllScreens = useMemo(() => openableScreens.map(toDockScreen), [openableScreens]);
  const renderedScreenId = renderedScreen?.id ?? null;
  const leftScreenIdRef = useRef(leftScreenId);
  useEffect(() => { leftScreenIdRef.current = leftScreenId; }, [leftScreenId]);
  // A tap that changes the screen must not land again on the screen it
  // brought up: a quick double tap on an open button would otherwise open
  // whatever recipe now sits under the finger. Stamped here, read by the
  // click guard in useWallTapGuards below.
  const screenChangeGuardUntilRef = useRef(0);
  // The four things asking for a screen can do are decided by planShowScreen;
  // this performs the one it picked.
  const showScreen = useCallback((screenId: string) => {
    // The tap that asked for the screen is not a reason to hold the screen
    // it asked for: it gets its ordinary dwell.
    releaseRotationHold();
    startScreenChangeGuard(screenChangeGuardUntilRef);
    const plan = planShowScreen({
      screens,
      openableScreens,
      openedScreenId: openedRef.current?.screenId ?? null,
      leftScreenId: leftScreenIdRef.current,
    }, screenId);
    switch (plan.kind) {
      case 'ignore':
        return;
      case 'goto':
        goToScreen(plan.index);
        clearPause();
        return;
      case 'restart-opened':
        // Asked for again while it is up (a phone, Home Assistant, a second
        // tap on a dock tile): keep it, and start its quiet time again.
        releaseActiveTakeover();
        restartOpened();
        return;
      case 'open':
        // A screen that shows only when opened: pin it and remember where the
        // display was, so its quiet time (useOpenedScreen) and the back chip
        // can take the display back there. A pause someone set by hand is
        // left alone: the rotation is held while the screen is up anyway, and
        // the pause is still there on the way back.
        move(() => {
          releaseActiveTakeover();
          setPinnedScreenId(plan.screenId);
          setOpened({ screenId: plan.screenId, returnTo: plan.returnTo, goBackAfterMs: plan.goBackAfterMs });
        });
        return;
      case 'pin':
        // Not rotating right now (off its schedule, condition unmet, off-profile):
        // a dock button for it still works. Pin it the way a requested start
        // screen is pinned, with a fresh dwell; the next move, timed or by hand,
        // releases it (forgetStartScreen), and with rotation off it stays.
        move(() => {
          releaseActiveTakeover();
          setPinnedScreenId(plan.screenId);
        });
        setRotationEpoch((e) => e + 1);
        clearPause();
        return;
    }
  }, [screens, openableScreens, openedRef, goToScreen, clearPause, releaseActiveTakeover, restartOpened, setOpened, move]);

  const gotoScreenByTarget = useCallback((target: string) => {
    const index = resolveScreenTargetIndex(enabledScreens, target);
    if (index === -1) {
      console.warn(`goto-screen: no switched-on screen matches "${target}"`);
      return;
    }
    showScreen(enabledScreens[index].id);
  }, [enabledScreens, showScreen]);

  // Where the display goes when an opened screen's quiet time runs out or
  // its back chip is tapped: the screen it left, if that still rotates
  // (with a fresh dwell), or pinned for a dwell if it is switched on but out
  // of the rotation; otherwise the rotation resumes where it stood. It moves
  // backward, as a way back does, unless a flick or the next-screen key asked
  // for the other way: then it moves the way it was asked.
  const returnFromOpenedWay = useCallback((direction: TransitionDirection) => {
    // A flick on the book's list or a tap on the chip earned a hold on the
    // screen being left; the screen coming back gets its own dwell, and the
    // tap on the chip does not land again on what the screen shows there.
    releaseRotationHold();
    startScreenChangeGuard(screenChangeGuardUntilRef);
    const plan = planReturnFromOpened({ screens, enabledScreens, returnTo: opened?.returnTo ?? null });
    switch (plan.kind) {
      case 'goto':
        goToScreen(plan.index, direction);
        break;
      case 'pin':
        move(() => { setPinnedScreenId(plan.screenId); setOpened(null); }, direction);
        break;
      case 'resume':
        move(() => { forgetStartScreen(); }, direction);
        break;
    }
    setRotationEpoch((e) => e + 1);
  }, [opened, screens, enabledScreens, goToScreen, move, forgetStartScreen, setOpened]);
  // The back chip, Escape or Back, and the quiet time running out.
  const returnFromOpened = useCallback(() => { returnFromOpenedWay('backward'); }, [returnFromOpenedWay]);

  // The opened screen's quiet time and its back chip, which keeps clear of
  // the modules shown on every screen (a dock along the bottom).
  const returnScreenName = opened?.returnTo ? allScreens.find((s) => s.id === opened.returnTo)?.name ?? null : null;
  // Its quiet time and its chip start when the opened screen is drawn.
  const openedBack = useOpenedScreenBack({ opened, openedRestarts, renderedScreenId: shownScreenId, returnScreenName, returnFromOpened });
  const pinnedShowing = useShowingPinnedModules(allScreens, now);
  // The dots step aside while an opened screen is up. While an open waits
  // for its screen's code they stay, under the screen still drawn.
  const openedUp = opened !== null && shownScreenId === renderedScreenId;

  // The module code of the screens one move away is loaded while this one
  // shows, so a move to one of them seldom waits for it.
  const nearbyScreens = useMemo(
    () => screensNearby({ screens, index: safeIndex, shown: shownScreen, openableScreens, pinnedModules: pinnedShowing.map(({ mod }) => mod) }),
    [screens, safeIndex, shownScreen, openableScreens, pinnedShowing],
  );
  // The screensaver's screen is one rest away, so its code is kept warm too.
  const warmScreens = useMemo(
    () => (screensaverTarget && !nearbyScreens.some((n) => n.id === screensaverTarget.id) ? [...nearbyScreens, screensaverTarget] : nearbyScreens),
    [nearbyScreens, screensaverTarget],
  );
  useWarmScreenCode(shownScreen, warmScreens, !preview);
  // The clock stands in for a screensaver screen this display does not have.
  const screensaverShown = useMemo(
    () => ({ mode: screensaverModeShown(settings.screensaver, allScreens) }),
    [settings.screensaver, allScreens],
  );
  // The opened screen's own choice of way back (`Screen.backButton`), settled
  // against what else leads away from it; null draws no chip.
  const openedScreen = opened ? allScreens.find((s) => s.id === opened.screenId) ?? null : null;
  const backChip = useMemo(
    () => (openedScreen ? openedScreenBackPlace(openedScreen, pinnedShowing.map(({ mod }) => mod), { w: displayW, h: displayH }) : undefined),
    [openedScreen, pinnedShowing, displayW, displayH],
  );

  // Also true on an opened or pinned screen, where a swipe goes back to the rotation.
  const swipeChangesScreen = (settings.swipeEnabled ?? true) && dockScreens.some((s) => s.id !== renderedScreenId);

  const rotationState = useMemo<RotationState>(
    () => ({
      screens: dockScreens,
      allScreens: dockAllScreens,
      activeScreenId: renderedScreenId,
      showScreen,
      swipeChangesScreen,
      ...(showDots ? { dotsWidth: paginationDotsWidth(dockScreens.length) * dotsScale, dotsClear: PAGINATION_CLEAR_PX * dotsScale } : {}),
    }),
    [dockScreens, dockAllScreens, renderedScreenId, showScreen, swipeChangesScreen, showDots, dotsScale],
  );

  // Status reports name the takeover screen when one is pinned, so the
  // editor's "currently showing" readout stays truthful during a rule firing.
  const { displayState, dimOpacity, brightnessOverride, wake, forceSleep, setBrightness } = useDisplayControl({
    // A preview window ignores the sleep schedule: it exists to show a
    // screen, and a black rectangle at 10 PM reads as "it's broken".
    sleep: preview ? undefined : settings.sleep,
    timezone: settings.timezone,
    restsOnScreen: screensaverTarget !== null,
    // -1 while the screen in front has no place in the rotation (a rule
    // takeover or a screen that shows only when opened).
    screenIndex: renderedScreen && screens[safeIndex]?.id === renderedScreen.id ? safeIndex : -1,
    screenId: renderedScreen?.id ?? '',
    screenName: renderedScreen?.name ?? '',
    screenCount: screens.length,
    activeProfile: resolvedProfile,
    nextScreen,
    prevScreen,
    gotoScreen: gotoScreenByTarget,
    resetRotation,
    clearPause,
    displayId,
    hubTransport: !preview,
  });

  // Rest on the screensaver's screen while the display dims by itself (idle
  // or the dim schedule). A brightness someone chose is not a rest: the
  // content stays, as SleepOverlay keeps the clock off it too.
  const shouldRest = displayState === 'dimmed' && brightnessOverride === null;
  useEffect(() => { setResting(shouldRest); }, [shouldRest]);

  // A photo sent from a phone reaches the slideshows here within a few beats,
  // and a Google Calendar sign-in reaches the calendar the same way.
  useLibraryRefresh();
  useCalendarRefresh();
  useMealsRefresh();

  // Shared data needs all screens (for weather provider detection), not just
  // active profile screens. After useDisplayControl because an asleep wall
  // may rest its calendar polling.
  const sharedData = useSharedDisplayData(allScreens, settings, { asleep: displayState === 'asleep', displayId });

  /**
   * Whether the wall is showing live content a finger may act on.
   *
   * Not the same question as `displayState === 'active'`. A standing
   * brightness from the remote or a Display Control module (1-99) parks the
   * display in 'dimmed', but that dim is a deliberate brightness choice:
   * content is drawn normally and no screensaver covers it (see
   * `brightnessOverride` in useSleepManager, and SleepOverlay). Gating on the
   * state alone made every tap and flick on such a display do nothing at all,
   * with the content plainly visible and nothing on screen to explain it.
   *
   * Idle dims, scheduled dims and sleep keep the wake-only behaviour: there
   * the first touch means "wake up", not "press what is under my finger".
   */
  const contentIsLive = displayState === 'active'
    || (displayState === 'dimmed' && brightnessOverride !== null);

  /**
   * Whether the canvas is under the black sleep layer with nothing to show.
   *
   * While asleep the canvas keeps its layout but stops drawing
   * (`content-visibility: hidden` below), so an all-night wall does not keep
   * animating its clocks, slideshows and colons under a layer nobody sees;
   * wake is instant because nothing is unmounted or re-measured. A dimmed
   * display keeps drawing (the content is visible at low brightness), and so
   * does a takeover that overrides sleep (the alert screen must show).
   * Everything outside the canvas (state providers, plugin services, rules,
   * overlays, the command and config polls) runs as before.
   */
  const canvasAsleep = displayState === 'asleep' && !takeoverOverridesSleep;

  // Two holds, two gates. interactionHeld is true while an overlay (e.g. an
  // open recipe) is up, and turns off both the swipe gesture below and the
  // rotation timer further down. rotationHeld is also true for a moment after
  // someone taps a control (useTapRotationHold below) and gates only the
  // timer: a flick right after ticking a chore still changes the screen.
  const interactionHeld = useInteractionHeld();
  const rotationHeld = useRotationHeld();

  // A tap on any control holds the screen briefly, so a rotation cannot take
  // the chart out from under a half-finished tap. Only while the content is
  // live: a touch on a dimmed or sleeping display is a wake, and the sleep
  // manager owns that.
  useTapRotationHold(contentIsLive && !preview);

  // A move to the next or previous screen that someone asked for (a flick,
  // a key, a plugin): navigate, grant the new screen a full dwell, resume a
  // paused rotator. The rotation timer's own advance is nextScreen alone.
  const navigate = useCallback((direction: 'next' | 'prev') => {
    if (direction === 'next') nextScreen(); else prevScreen();
    resetRotation();
    clearPause();
  }, [nextScreen, prevScreen, resetRotation, clearPause]);

  // Flick navigation. Gated at pointerdown
  // inside the hook, and only while the content is live: a flick on an idle-
  // dimmed, scheduled-dim or asleep display should just wake it (the sleep
  // manager's own touch listener does that). Navigating too would land the
  // waking user on a screen they never saw change, and would silently discard
  // an explicit double-tap pause.
  // A flick on a screen that was opened means "back", whichever way it
  // goes: the screen has no neighbours in the rotation to flick to.
  useSwipeNavigation({
    enabled: (settings.swipeEnabled ?? true) && contentIsLive && !interactionHeld,
    onSwipeLeft: () => { if (opened) { returnFromOpenedWay('forward'); return; } navigate('next'); },
    onSwipeRight: () => { if (opened) { returnFromOpened(); return; } navigate('prev'); },
  });

  // Both are set imperatively so only display surfaces opt out (globals.css
  // is shared with the editor and /remote).
  //
  // overscroll-behavior: none stops the page's own edge effects. It does not
  // stop Chromium's sideways swipe that goes back in history: seen on a Pi
  // (Chromium 156), a swipe still went back with it set at the root.
  // touch-action: pan-y is what stops that gesture, so a swipe that starts
  // on a `data-swipe-ignore` surface (touch-action: auto, below) can still
  // go back. The wall is kept safe there by never having history: it leaves
  // a page with `location.replace` (useLiveConfig, DisplayNotFound), and
  // anything new that sends the wall to another address must do the same.
  //
  // touch-action: pan-y is also what keeps flick navigation alive on a real
  // touchscreen: with a permissive touch-action (auto/manipulation), Chromium
  // claims a horizontal touch pan as a scroll gesture (at the viewport even
  // though /display has nothing to scroll, and at any vertically-scrollable
  // module region (chore lists, agendas) even though they never scroll
  // sideways) and fires pointercancel, so useSwipeNavigation never sees the
  // pointerup (mouse input skips the gesture recognizer, which is why dev
  // and E2E never hit this). The effective touch-action is resolved per
  // touched element, so the root alone is not enough: the subtree rule
  // covers every module region. The only two surfaces that legitimately own
  // a horizontal touch drag get their gestures back: the same two
  // useSwipeNavigation excludes at pointerdown. Inline touchAction styles
  // would override the sheet, so display modules must not set values looser
  // than pan-y. Side effect, welcome on a kiosk: pinch-zoom and double-tap
  // zoom are gone.
  useEffect(() => {
    const html = document.documentElement.style;
    const body = document.body.style;
    const prevHtml = html.overscrollBehavior;
    const prevBody = body.overscrollBehavior;
    const prevHtmlTouch = html.touchAction;
    const prevBodyTouch = body.touchAction;
    html.overscrollBehavior = 'none';
    body.overscrollBehavior = 'none';
    html.touchAction = 'pan-y';
    body.touchAction = 'pan-y';
    const sheet = document.createElement('style');
    sheet.textContent = [
      'body * { touch-action: pan-y; }',
      "body input[type='range'] { touch-action: none; }",
      'body [data-swipe-ignore], body [data-swipe-ignore] * { touch-action: auto; }',
    ].join('\n');
    document.head.appendChild(sheet);
    return () => {
      html.overscrollBehavior = prevHtml;
      body.overscrollBehavior = prevBody;
      html.touchAction = prevHtmlTouch;
      body.touchAction = prevBodyTouch;
      sheet.remove();
    };
  }, []);

  // Perform `wake`/`sleep`-action rule firings. `useDisplayRules` reports them
  // as counters (see its docblock); both guards compare against the previous
  // value so mount, and any re-run caused by `wake`/`forceSleep` changing
  // identity, are no-ops.
  //
  // A rule-fired wake holds the display awake through a scheduled sleep window
  // for RULE_WAKE_HOLD_MS, so an alert isn't blacked out ~10s later. Touch and
  // remote wakes get their own hold (SleepSettings.wakeHoldMinutes), armed
  // inside useSleepManager only when the wake lands in a schedule window.
  const prevWakeRequestRef = useRef(wakeRequest);
  useEffect(() => {
    if (wakeRequest === prevWakeRequestRef.current) return;
    prevWakeRequestRef.current = wakeRequest;
    wake({ holdMs: RULE_WAKE_HOLD_MS });
  }, [wakeRequest, wake]);

  // A rule-fired sleep is exactly the remote sleep command: any touch or the
  // sleep schedule wakes it as usual. The engine already released the takeover.
  const prevSleepRequestRef = useRef(sleepRequest);
  useEffect(() => {
    if (sleepRequest === prevSleepRequestRef.current) return;
    prevSleepRequestRef.current = sleepRequest;
    forceSleep();
  }, [sleepRequest, forceSleep]);

  useEffect(() => {
    return pluginEventBus.on((event) => {
      if (event.type !== 'navigate') return;
      if (event.direction === 'next' || event.direction === 'prev') navigate(event.direction);
      else if (event.direction === 'screen' && event.screenIndex != null
        && event.screenIndex >= 0 && event.screenIndex < screens.length) { goToScreen(event.screenIndex); clearPause(); }
    });
  }, [navigate, goToScreen, clearPause, screens.length]);

  // Push host settings so plugins can read them via getHostSettings().
  // useLayoutEffect ensures settings are available before plugins render.
  useLayoutEffect(() => {
    const location = getLocation(settings);
    setHostSettings({
      timezone: settings.timezone,
      units: settings.weather?.units ?? 'imperial',
      latitude: location?.lat ?? null,
      longitude: location?.lon ?? null,
      displayWidth: settings.displayWidth || DEFAULT_DISPLAY_WIDTH,
      displayHeight: settings.displayHeight || DEFAULT_DISPLAY_HEIGHT,
      appVersion: process.env.NEXT_PUBLIC_APP_VERSION ?? '',
    });
  }, [settings]);

  // Prefetch next screen's API data and background before rotation fires
  usePrefetchNextScreen({
    screens,
    screenKey,
    currentIndex,
    currentDurationMs: currentDuration,
    displayState,
    timezone: settings.timezone,
    suspended: takeoverScreen !== null || opened !== null,
    backgroundOf: (screen) => screenBackgroundSrc(screen, rotatingBackgrounds[screen.id], { w: displayW, h: displayH }),
  });

  // Boot warm-up: every other screen's module data, one screen every 400ms,
  // so the first pass of the rotation does not flash skeletons. Not in a
  // preview window, which shows one screen and never rotates.
  useBootWarmup(screens, screenKey, safeIndex, settings.timezone, !preview);

  // Re-place currentIndex when the active screen set changes. No animation:
  // this is a hard re-placement. usePauseRotation clears pause on the same
  // key. The first set that contains the requested start screen lands on it
  // instead (and unpins it); until then it stays pinned.
  //
  // Where the display lands: on the screen it was showing, if the new set
  // still has it (its index may have moved); otherwise on the first screen
  // that followed it in the old order and is still present; otherwise screen
  // 1. A schedule boundary or a profile switch used to reset to screen 1
  // every time, which was tolerable once a day. A conditional screen can
  // flip several times an hour (the next event crosses an hour away, a
  // sensor toggles), and yanking the wall back to screen 1 each time read as
  // a glitch. A profile switch still lands on screen 1 in practice, because
  // the screen it was showing is rarely in the new profile.
  //
  // The placement happens during render, not in an effect: the commit that
  // delivers a new set must already show the settled screen. Clamping first
  // and moving in an effect painted screen 1 for one frame, which unmounted
  // the modules of the screen that was staying (an open recipe closed, a
  // paged list went back to page 1) before the effect brought them back.
  // This is React's adjust-state-during-render pattern: the set-state calls
  // below make React rerun this render with the new index before anything
  // reaches the DOM. `currentIndex` is still the index into the old list
  // here, which is what placeAfterSetChange needs.
  const [settledSet, setSettledSet] = useState<{ key: string; screens: Screen[] }>({ key: screenKey, screens });
  if (settledSet.key !== screenKey) {
    const start = startScreenRef.current;
    const startIndex = start ? screens.findIndex((s) => s.id === start) : -1;
    setSettledSet({ key: screenKey, screens });
    setCurrentIndex(startIndex !== -1 ? startIndex : placeAfterSetChange(settledSet.screens, currentIndex, screens));
  }

  // Consuming the requested start screen stays in an effect (it mutates the
  // ref and drops the pin). Keyed by the last screenKey handled: React Strict
  // Mode (dev) runs mount effects twice, and a second run for the same key
  // must not treat the just-consumed start screen as "gone".
  //
  // A preview never consumes it: it shows the screen being edited for as
  // long as it is open. A screen that shows while its condition is unknown
  // joins the first set and leaves it once the value arrives and the
  // condition is unmet; the kept request pins it again instead of moving on
  // to the next screen. A navigation still forgets it (forgetStartScreen).
  const handledScreenKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (handledScreenKeyRef.current === screenKey) return;
    handledScreenKeyRef.current = screenKey;
    const start = startScreenRef.current;
    if (!start) return;
    const index = screens.findIndex((s) => s.id === start);
    if (index === -1) return;
    setCurrentIndex(index);
    if (preview) return;
    startScreenRef.current = null;
    setPinnedScreenId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- screenKey is the id list of `screens`; the effect runs once per set change, by design
  }, [screenKey]);

  // The wake-only tap, the swallowed second tap after a screen change, and
  // the one pause-clear that cannot live in usePauseRotation: it needs
  // displayState, which comes from useDisplayControl, which consumes the
  // clearPause that hook returns. So this must run below useDisplayControl.
  const { liveAndAwake } = useWallTapGuards({ contentIsLive, displayState, clearPause, screenChangeGuardUntilRef });

  // Keys for a wall with a small keyboard or a remote in place of a
  // touchscreen. The same gates as a touch: the key that wakes the wall only
  // wakes it, and nothing moves while a recipe card or a sheet is up. Each
  // action does what its flick, dot or Display Control button does.
  useKeyNavigation({
    enabled: !preview,
    mayAct: () => liveAndAwake() && !interactionIsHeld(),
    onAction: (action) => {
      switch (action) {
        case 'next-screen':
        case 'prev-screen':
          if (opened) { returnFromOpenedWay(action === 'next-screen' ? 'forward' : 'backward'); return; }
          navigate(action === 'next-screen' ? 'next' : 'prev');
          return;
        case 'brightness-up':
        case 'brightness-down':
          setBrightness(steppedWallBrightness(brightnessOverride ?? 100, action));
          return;
        case 'sleep':
          forceSleep();
          return;
        case 'back':
          if (opened) returnFromOpened();
          return;
      }
    },
  });

  // Rotation timer: schedules a single setTimeout per screen using the
  // screen's resolved duration. Sticky screens (0) skip scheduling entirely.
  // rotationEpoch resets the timer after manual navigation or on current-screen changes.
  // rotationHeld pauses rotation while an overlay (e.g. an open recipe) is
  // being read, which the overlay's own auto-dismiss timers bound, and for a
  // few seconds after a tap on a control.
  const dwellStartedAt = useScreenRotationTimer({
    durationMs: currentDuration,
    onAdvance: nextScreen,
    // Seven things hold a kiosk on one screen, and all of them look the
    // same from across the room. rotationBlockedBy names the one in force;
    // start there when debugging "it stopped rotating".
    active: rotationBlockedBy({
      screenCount: screens.length,
      displayState,
      paused,
      rotationHeld,
      takeover: !!takeoverScreen,
      opened: !!opened,
      resting: restingScreen !== null,
      preview,
    }) === null,
    resetKey: rotationEpoch,
  });

  // Restart the rotation timer whenever the current screen changes so the
  // new screen gets its full dwell time (not the residual from the previous).
  // Keyed on the screen's id, not its index: when another screen leaves the
  // rotation the index of the one showing can shift while the screen itself
  // stays, and that is not a screen change.
  // And again when the screen is drawn: a move that waited for its screen's
  // code gives the screen its full dwell from when it appears.
  const currentScreenId = currentScreen?.id ?? null;
  useEffect(() => {
    setRotationEpoch((e) => e + 1);
  }, [currentScreenId, shownScreenId]);

  // Nothing to show: no screens resolve (none configured, or every one
  // disabled), or every resolved screen is empty (no modules and no
  // background of its own). The second case is what a fresh install looks
  // like: the seed config ships one screen with no modules, so without this
  // branch the first thing a new Pi shows is a black rectangle that reads as
  // a failed install. The setup watermark prints this hub's own address;
  // `setupHintEnabled: false` (global, or overridden for this display)
  // leaves the panel black instead.
  //
  // Only ALL of them being empty reaches here: one empty screen among full
  // ones never joins the rotation in the first place (selectRotatingScreens),
  // which is why the watermark cannot be triggered by a half-built config.
  //
  // A rule takeover wins over the watermark: an alert screen pinned by a
  // `showScreen` rule is usually excluded from rotation, so "every rotating
  // screen is empty" says nothing about it. And the provider layers stay
  // mounted either way: a rule keyed on plugin state can only ever fire if
  // the producer is running, watermark or not.
  //
  // The hint replaces only the ScreenRenderer: the overlays below (sleep,
  // alerts, timers) stay mounted, so a blank display still honours its sleep
  // schedule, a remote sleep command still blacks the panel, and an urgent
  // alert still shows.
  const showHint = !takeoverScreen && !pinnedScreen && (screens.length === 0 || screens.every(isScreenEmpty));

  // Which watermark: a true first boot (nothing was ever here) gets the
  // address only; a display that showed real content before, or whose
  // screens are all switched off, also gets the "want a blank screen
  // instead?" line, because whoever emptied it knows the setting exists.
  // "Showed content before" is remembered per display in this browser
  // (useSetupHintMemory), since the config itself cannot tell a deleted
  // screen from one that never existed.
  const hadContentBefore = useSetupHintMemory(displayId, showHint);
  const deliberatelyEmpty = hadContentBefore || (allScreens.length > 0 && enabledScreens.length === 0);

  // The thin line under the active dot. Off in settings, no dots to draw it
  // under, or nothing armed (sticky screen, single screen), draws nothing.
  const rotationProgress = showDots && (settings.showRotationProgress ?? true) && dwellStartedAt !== null && currentDuration > 0
    ? { startedAt: dwellStartedAt, durationMs: currentDuration }
    : null;

  // While an urgent alert bar is up, the whole canvas is pushed down under it
  // and scaled to what is left, so the bar covers nothing: the clock stays
  // readable through a tornado warning. One transform on the renderer's
  // wrapper: modules never relayout. Only the canvas moves; the dots and the
  // sleep/timer overlays keep their places.
  const urgentInset = useAlertStore((s) => s.urgentInsetPx);
  const canvasPush = urgentInset > 0 && viewportSize.h > 0
    ? `translateY(${urgentInset}px) scale(${Math.max(0.3, (viewportSize.h - urgentInset) / viewportSize.h)})`
    : 'none';
  const canvasOffsetTop = viewportSize.h > 0 ? Math.max(0, (viewportSize.h - displayH * scale) / 2) : 0;
  const canvasOffsetLeft = viewportSize.w > 0 ? Math.max(0, (viewportSize.w - displayW * scale) / 2) : 0;

  return (
    <div ref={cursorRef} data-testid="display-root" style={{
      position: 'relative',
      width: '100vw',
      height: '100vh',
      overflow: 'hidden',
      backgroundColor: '#000',
      // A step, never a glide: the wall redraws once a minute, not for
      // 300 ms of frames (see Screensaver's drifting clock for the same
      // rule). Scaled about the centre (the default origin) by the walk's
      // reach, so no edge ever shows the page wrapper behind the box.
      transform: pixelShift ? pixelShiftTransform(pixelShift, viewportSize.w, viewportSize.h) : undefined,
    }}>
      {/* renderedScreen is the takeover screen while a rule is firing,
          resolved from the display's full screen list (an alert screen may
          be deliberately excluded from normal rotation). */}
      {/* The preview surface keeps tappable modules (display-control)
          from commanding the real kiosk this window is standing in for. */}
      <ModuleSurfaceProvider value={preview ? 'preview' : 'display'}>
        <WallDisplayIdProvider value={displayId}>
        <BurnInProtectionProvider value={burnInProtection}>
        <WallCalendarEntryProvider value={wallCalendarEntry}>
        <WallHideEventsProvider value={!preview}>
        <RotationProvider value={rotationState}>
          {showHint || !renderedScreen ? (
            settings.setupHintEnabled === false
              ? <div style={{ width: '100vw', height: '100vh', backgroundColor: '#000' }} />
              : <EmptyDisplayHint deliberatelyEmpty={deliberatelyEmpty} setupPending={setupPending} />
          ) : (
            <div
              data-testid="display-canvas"
              data-asleep={canvasAsleep ? '' : undefined}
              style={{
                position: 'absolute',
                top: 0, right: 0, bottom: 0, left: 0,
                contentVisibility: canvasAsleep ? 'hidden' : undefined,
                // Center the scaled renderer using padding: flex centering doesn't
                // work because the ScreenRenderer's layout box (1920x1080) is larger
                // than the viewport, and overflow: hidden clips the layout box before
                // transform. With transformOrigin: top left on the renderer, we
                // position it manually.
                paddingTop: canvasOffsetTop,
                paddingLeft: canvasOffsetLeft,
                boxSizing: 'border-box',
                transform: canvasPush,
                transformOrigin: 'top center',
                transition: 'transform 300ms ease',
              }}
            >
              <ScreenRenderer screen={shownScreen ?? renderedScreen} settings={settings} rotatingBackground={rotatingBackgrounds[(shownScreen ?? renderedScreen).id]} sharedData={sharedData} displayW={displayW} displayH={displayH} scale={scale} availableDisplays={displays} displayId={displayId} openedBack={openedBack} backChipPlace={backChip} />
            </div>
          )}
          {/* Modules flagged "Show on every screen", drawn once above the
              canvas with its exact geometry, so they survive rotation and
              hold still through the transition. Below the dots and every
              overlay: no z-index, later in the DOM than the canvas. Outside
              the hint branch: the flag follows the display, not the
              profile, so a profile of empty screens still shows them. */}
          {/* A wall with something on it that lost its network: the empty
              wall's hint has the button itself, and Preview is not the wall. */}
          {!preview && !(showHint || !renderedScreen) && !canvasAsleep && <LostWifiChip />}
          <PinnedModuleLayer
            screens={allScreens}
            settings={settings}
            sharedData={sharedData}
            now={now}
            displayW={displayW}
            displayH={displayH}
            scale={scale}
            offsetTop={canvasOffsetTop}
            offsetLeft={canvasOffsetLeft}
            transform={canvasPush}
            hidden={canvasAsleep || (!!shownScreen && artModeActive(shownScreen, now.minuteOfDay))}
            availableDisplays={displays}
            displayId={displayId}
          />
        </RotationProvider>
        </WallHideEventsProvider>
        </WallCalendarEntryProvider>
        </BurnInProtectionProvider>
        </WallDisplayIdProvider>
      </ModuleSurfaceProvider>

      {/* Sibling of ScreenRenderer inside the stable outer div, so state
          producers persist across screen rotation. Uses allScreens (not the
          profile-filtered list): a producer must keep publishing even when
          its home screen is currently excluded. */}
      <BackgroundProviderLayer screens={allScreens} settings={settings} sharedData={sharedData} />

      {/* Demand-driven plugin state providers: one headless mount per
          loaded plugin exporting `stateProvider`, fed every key this
          display's conditions, Text tokens, and rules reference. Also uses
          allScreens: demand must survive profile filtering. */}
      <PluginServiceLayer screens={allScreens} rules={rules} />

      {showDots && !openedUp && !restingScreen && (
        <PaginationDots
          screens={screens}
          activeIndex={safeIndex}
          paused={paused || preview}
          onDotClick={handleDotClick}
          onResume={preview ? undefined : clearPause}
          pausedUntil={pausedUntil}
          progress={preview ? null : rotationProgress}
          hidden={canvasAsleep || (!!shownScreen && artModeHidesDots(shownScreen, now.minuteOfDay))}
          showPausePill={!preview}
          scale={dotsScale}
        />
      )}

      <NetworkIndicator displayState={displayState} scale={scale} timezone={settings.timezone} timeFormat={settings.timeFormat} />
      <OverlayBoundary name="alert" onFail={clearAlerts}>
        <AlertOverlay alertSettings={settings.alerts} displayState={displayState} viewport={viewportSize} />
      </OverlayBoundary>

      {/* A takeover implies wake: suppress the sleep overlay rather than
          calling wake(): the sleep manager re-asserts a scheduled sleep
          window every 10s, so suppression is the only way an asleep display
          shows the alert screen AND resumes sleeping when it releases.

          Time-boxed by takeoverOverridesSleep. A `while` takeover has no end
          while its condition holds, so an unbounded suppression let a latching
          sensor keep a bedroom display at full brightness all night. Past the
          window the overlay returns over the still-pinned takeover screen. */}
      <SleepOverlay
        displayState={takeoverOverridesSleep ? 'active' : displayState}
        dimOpacity={takeoverOverridesSleep ? 0 : dimOpacity}
        brightnessOverride={brightnessOverride}
        screensaver={screensaverShown}
        timezone={settings.timezone}
        timeFormat={settings.timeFormat}
      />

      {/* Same z as SleepOverlay but later in DOM, so a running timer shows
          over a sleeping display (starting one is an explicit wake intent)
          while urgent alerts (9998) still surface above it. */}
      {/* A preview must neither show nor control the live routine. The overlay
          owns its polling and step-done writes, so leave it unmounted here. */}
      {!preview && (
        <OverlayBoundary name="system-update">
          <SystemUpdateOverlay scale={scale} />
        </OverlayBoundary>
      )}
      {!preview && (
        <OverlayBoundary name="timer">
          <TimerOverlay displayId={displayId} viewport={viewportSize} />
        </OverlayBoundary>
      )}
      {!preview && (
        <OverlayBoundary name="photo" onFail={hideShownPhoto}>
          <PhotoShowOverlay viewport={viewportSize} />
        </OverlayBoundary>
      )}
      {!preview && (
        <OverlayBoundary name="recipe" onFail={hideShownRecipe}>
          <RecipeShowOverlay theme={settings.fullscreenTheme} timeFormat={settingsTimeFormat(settings)} />
        </OverlayBoundary>
      )}
      {/* The grown-up code's pad, for any write that turns out to need it, and
          the "Unlocked" chip while this wall is unlocked. */}
      <OverlayBoundary name="grown-up">
        <GrownUpPadLayer />
      </OverlayBoundary>

      {/* The wall runs on the hub's clock while no zone is saved, so the
          preview says so where the parent is looking. Not on a real wall:
          nobody there can act on it. */}
      {preview && !timezoneSaved && (
        <div style={{ position: 'fixed', top: 12, left: 12, right: 12, zIndex: DISPLAY_LAYERS.previewNotice, display: 'flex', justifyContent: 'center', pointerEvents: 'none' }}>
          <NoTimezoneBanner zone={{ timezone: settings.timezone, saved: false }} className="pointer-events-auto max-w-[760px] shadow-lg" />
        </div>
      )}
    </div>
  );
}
