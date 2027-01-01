'use client';

import { setModuleOffer } from '@/lib/module-offer-store';
import { useModuleOffer } from '@/hooks/useModuleOffer';
import type { ModuleManifest } from '@/lib/module-manifest';
import type { ListsOnTheWall } from '@/lib/todo-wall';
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import { editorFetch } from '@/lib/editor-fetch';
import type { DisplayStatus } from '@/lib/display-commands';
import type { ChoreSnapshot } from '@/lib/chore-client';
import { useTranslate } from '@/i18n';
import { useRemoteStatus, useAllDisplayStatuses, usePendingCommand } from './hooks';
import { PhoneSignInContext, type PhoneSignIn } from './phone-sign-in';
import { ChoresManageContext } from './phone-family-place';
import { useFirstTabWhenAsked, useTabInAddress } from './hooks/useTabInAddress';
import {
  DisplayTargetContext,
  type DisplayLiveEntry,
  type DisplayTargetValue,
} from './display-target';
import { CONFIRM_TIMEOUT_MS, agreedBrightness, isOfflineSince } from '@/lib/display-liveness';
import { displayCommandRequest } from '@/lib/display-dispatch';
import { showToast } from './remote-toast';
import StatusBar from './components/StatusBar';
import ConnectionBanner from './components/ConnectionBanner';
import DisplayHero from './components/DisplayHero';
import ScreenNav from './components/ScreenControls';
import QuickActions from './components/QuickActions';
import BrightnessCard from './components/BrightnessCard';
import SlideshowControls from './components/SlideshowControls';
import CalendarControls from './components/CalendarControls';
import ProfileSwitcher from './components/ProfileSwitcher';
import DisplayPicker from './components/DisplayPicker';
import AlertSender from './components/AlertSender';
import SettingsSheet, { type PowerAction } from './components/SettingsSheet';
import BackupReminderBanner from './components/BackupReminderBanner';
import StorageProblemBanner from './components/StorageProblemBanner';
import WallWaitingBanner from './components/WallWaitingBanner';
import { useBackupReminder } from '@/hooks/useBackupReminder';
import { useHouseholdTimezone } from './household-clock';
import UpdateAvailableBanner from './components/UpdateAvailableBanner';
import { useUpdateNotification } from '@/hooks/useUpdateNotification';
import BottomTabBar from './components/BottomTabBar';
import SideTabBar from './components/SideTabBar';
import { FIRST_TAB, tabOffered } from './components/remote-tabs';
import TodayTab from './components/TodayTab';
import { SIDE_TABS_WIDTH, aboveTabBar } from './components/remote-tab-layout';
import RemoteToast from './components/RemoteToast';
import ChoresTab from './components/ChoresTab';
import KidViewRow from './components/KidViewRow';
import type { PhoneChoreConfig } from '@/lib/chore-module-config';
import TimersTab from './components/TimersTab';
import ListsTab from './components/ListsTab';
import NotesTab, { type NotesPage } from './components/NotesTab';
import CalendarTab from './components/CalendarTab';
import { ADD_BAR_HEIGHT } from './components/AddBar';
import MealsTab from './components/MealsTab';
import PhotosTab from './components/PhotosTab';
import ArtNowCard from './components/ArtNowCard';
import YourIconsPrompt from './components/YourIconsPrompt';
import TabNotSetUp from './components/TabNotSetUp';
import type { UpdateChannel } from '@/lib/semver';

interface RemoteInitialData {
  /** The tab the address asked for (`tabForAddress`). */
  initialTab: string;
  /** Which modules and services the hub offers, or null for everything. */
  moduleOffer: ModuleManifest | null;
  /** Today opens on Tomorrow: the address was a tap on an evening summary. */
  opensOnTomorrow: boolean;
  signIn: PhoneSignIn;
  screens: Array<{ id: string; name: string }>;
  /** Per-display screen lists, keyed by display id. Authoritative in multi-display mode. */
  displayScreens: Record<string, Array<{ id: string; name: string }>>;
  /** Global profile pool: used for the All target and single-display installs. */
  profiles: Array<{ id: string; name: string }>;
  /** Global active profile: used for the All target and single-display installs. */
  activeProfile: string | undefined;
  choreConfig: PhoneChoreConfig | null;
  /** Household members and chores from `data/chores.json`, not module config. */
  choreData: ChoreSnapshot;
  /** The lists some wall shows, as they stood when the page loaded. */
  listsOnWall: ListsOnTheWall;
  /** A Notes module exists on some screen, so a note posted here shows up on a wall. */
  hasNotes: boolean;
  /** A calendar on some screen shows day notes, so the Notes tab's Calendar page reaches a wall. */
  hasDayNoteCalendar: boolean;
  hasMeals: boolean;
  hasPhotos: boolean;
  /** The library folder the Photos tab opens on: the first one a wall shows. */
  photoDirectory: string;
  /** Screen ids with a photo slideshow, and the module types to address there. */
  slideshowScreens: Record<string, string[]>;
  /** Ids of the screens with a calendar that can be moved to another week or month. */
  calendarScreens: string[];
  backupReminder: { enabled: boolean; intervalDays: number; autoBackup: boolean };
  /** The household's default alert length in ms (0 = each type its own), and the displays that set their own. */
  alertDefaultMs: { shared: number; byDisplay: Record<string, number> };
  updateNotification: { enabled: boolean };
  updateChannel: UpdateChannel;
  /** Multi-display registry. Empty in single-display installs. */
  displays: Array<{ id: string; name: string }>;
  /**
   * Per-display resolved profile pool + active profile, keyed by displayId.
   * Needed because a display can own its own `profiles`: the global list is
   * the wrong one to show when a specific display with owned profiles is
   * selected.
   */
  displayProfiles: Record<
    string,
    { profiles: Array<{ id: string; name: string }>; activeProfile?: string }
  >;
}

/**
 * The room every tab leaves under its last card for the tab bar: the bar, the
 * phone's own bottom edge inside the app, and a little air. A fixed 80px left
 * the last card's lower edge under the bar on a phone with a home indicator,
 * and under a bar grown taller by large text.
 */
const TAB_BAR_ROOM = aboveTabBar(16);

/** How long the reconnecting banner may stand after a hub restart / reboot before giving up. */
const RECONNECT_WINDOW_MS: Record<PowerAction, number> = {
  'restart-service': 60_000,
  reboot: 150_000,
};

export default function RemoteClient({ initialData }: { initialData: RemoteInitialData }) {
  const t = useTranslate('remote');
  // Display targeting: 'all' broadcasts, a specific id targets one display,
  // and undefined falls back to single-display behaviour (no ?display= param at all).
  // Initialise to 'all' when displays exist so users see immediate feedback,
  // and to undefined for single-display installs so the URLs stay bare.
  const hasMultipleDisplays = initialData.displays.length > 0;
  const [displayTarget, setDisplayTarget] = useState<DisplayTargetValue>(
    hasMultipleDisplays ? 'all' : undefined,
  );
  const allMode = displayTarget === 'all';
  // Timers-tab "Show on" selection (empty = All). Held here, not in
  // TimersTab, because switching tabs unmounts TimersTab: a deliberate
  // selection must survive a detour through Chores and back.
  const [timerTargetIds, setTimerTargetIds] = useState<string[]>([]);
  // Lists-tab selected list, held here for the same reason as the timer
  // targets: ListsTab unmounts on a tab switch and the pick should survive.
  const [selectedListId, setSelectedListId] = useState<string | null>(null);

  // What the hub offers, kept before the first tab draws.
  useState(() => setModuleOffer(initialData.moduleOffer));
  const moduleOffer = useModuleOffer();
  const [askedTab, setActiveTab] = useState<string>(initialData.initialTab);
  // A tab this hub does not have (an old link, the tab kept from last time) is Today.
  const activeTab = tabOffered(moduleOffer, askedTab) ? askedTab : FIRST_TAB;

  // Status poll picks up the per-display heartbeat when targeting a specific
  // display. Under "All" it follows the first registered display so hub
  // reachability (and the fast nudge) keep working; the per-display picture
  // for All mode comes from `useAllDisplayStatuses` below.
  const statusPollTarget = allMode ? initialData.displays[0]?.id : displayTarget;
  const { status, isConnected, lastUpdated, neverConnected, lastPollFailed, nudge } = useRemoteStatus(statusPollTarget, activeTab === 'control');
  const { entries: allEntries, nudge: nudgeAll } = useAllDisplayStatuses(hasMultipleDisplays);
  const nudgeAllPolls = useCallback(() => {
    nudge();
    nudgeAll();
  }, [nudge, nudgeAll]);

  const backup = useBackupReminder({
    enabled: initialData.backupReminder.enabled,
    intervalDays: initialData.backupReminder.intervalDays,
    autoBackupEnabled: initialData.backupReminder.autoBackup,
    timezone: useHouseholdTimezone(),
  });
  const updateNotif = useUpdateNotification({
    enabled: initialData.updateNotification.enabled,
    channel: initialData.updateChannel,
  });

  // `?tab=lists` opens straight on that tab: the editor advertises the phone
  // surfaces per feature, and a "edit lists from a phone" link that lands on
  // Today makes the reader hunt. The server draws that tab from the start
  // (`tabForAddress`), and the tab is mirrored back into the address so a
  // reload or a shared link keeps it.
  // A wall's "Type on your phone" code: `?tab=calendar&add=<day>&wall=<id>&from=<module>` opens a new event for
  // that day, on the calendars the module it was started from shows.
  const displays = initialData.displays;
  const [calendarAdd, setCalendarAdd] = useState<{ date: string; wall?: string; from?: string } | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('tab');
    const add = params.get('add');
    if (wanted === 'calendar' && add && /^\d{4}-\d{2}-\d{2}$/.test(add)) {
      // The wall sends its id; say its name, as the rest of the phone does.
      const wallId = params.get('wall')?.slice(0, 60);
      const wall = wallId ? displays.find((d) => d.id === wallId)?.name ?? wallId : undefined;
      const from = params.get('from')?.slice(0, 120);
      setCalendarAdd({ date: add, ...(wall ? { wall } : {}), ...(from ? { from } : {}) });
    }
    // The page's own address, once: `displays` is the server's answer and never changes.
  }, [displays]);
  const openedCalendarAdd = useCallback(() => {
    setCalendarAdd(null);
    // The code is used once: a reload must not open another new event.
    const url = new URL(window.location.href);
    url.searchParams.delete('add');
    url.searchParams.delete('wall');
    url.searchParams.delete('from');
    // The entry's state stays: an overlay that is up holds its Back entry through it.
    window.history.replaceState(window.history.state, '', url);
  }, []);
  useTabInAddress(activeTab);
  useFirstTabWhenAsked(useCallback(() => setActiveTab(FIRST_TAB), []));
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Settings was opened by typing the password for the rest of it. */
  const [passwordTyped, setPasswordTyped] = useState(false);
  const [alertOpen, setAlertOpen] = useState(false);
  const hasChores = initialData.choreConfig !== null;
  const hasNotes = initialData.hasNotes;
  const hasDayNoteCalendar = initialData.hasDayNoteCalendar;
  // The Notes tab's page, held here like the Lists tab's list: switching tabs
  // unmounts NotesTab, and the add bar's raise below follows the page.
  const [notesPage, setNotesPage] = useState<NotesPage>(hasNotes || !hasDayNoteCalendar ? 'board' : 'calendar');
  const hasMeals = initialData.hasMeals;
  const hasPhotos = initialData.hasPhotos;

  // A tab opens at its top, not as far down as the last one was read. Before
  // the tab's own effects, so one that opens further down (Meals, on today) still does.
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTab]);

  // Leaving Control closes its sheets. Arriving there closes nothing: they are
  // shut already, and Settings may be about to open (`?settings=1` below).
  useEffect(() => {
    if (activeTab === 'control') return;
    setSettingsOpen(false);
    setAlertOpen(false);
  }, [activeTab]);
  // Settings is on Control, so its tile in More opens Control with the sheet up.
  const openSettings = useCallback(() => {
    setActiveTab('control');
    setSettingsOpen(true);
  }, []);
  // `?settings=1`: back from typing the password for "More settings", which
  // would look like nothing had happened with the sheet closed.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('settings')) return;
    // Used once: a reload does not open it again.
    url.searchParams.delete('settings');
    window.history.replaceState(window.history.state, '', url);
    setSettingsOpen(true);
    setPasswordTyped(true);
  }, []);

  // One live entry per display the remote knows about (see DisplayLiveEntry).
  // The targeted display's entry comes from the faster per-display poll so a
  // nudge lands there first; the rest ride the registry poll.
  const live: DisplayLiveEntry[] = useMemo(() => {
    if (!hasMultipleDisplays) {
      return [{
        id: undefined,
        name: t('displayHero.theDisplay'),
        status,
        lastSeen: status?.lastSeen ?? null,
        neverConnected,
        offline: isOfflineSince(status?.lastSeen),
      }];
    }
    return initialData.displays.map((d) => {
      if (d.id === statusPollTarget) {
        return {
          id: d.id,
          name: d.name,
          status,
          lastSeen: status?.lastSeen ?? null,
          neverConnected,
          offline: isOfflineSince(status?.lastSeen),
        };
      }
      const entry = allEntries?.find((e) => e.id === d.id);
      return {
        id: d.id,
        name: d.name,
        status: entry?.status ?? null,
        lastSeen: entry?.lastSeen ?? null,
        neverConnected: allEntries !== null && (!entry || entry.lastSeen === null),
        offline: isOfflineSince(entry?.lastSeen),
      };
    });
  }, [hasMultipleDisplays, initialData.displays, statusPollTarget, status, neverConnected, allEntries, t]);
  const liveRef = useRef(live);
  liveRef.current = live;

  const targetCtx = useMemo(
    () => ({
      target: displayTarget,
      setTarget: setDisplayTarget,
      displays: initialData.displays,
      timerTargetIds,
      setTimerTargetIds,
      live,
    }),
    [displayTarget, initialData.displays, timerTargetIds, live],
  );

  // The displays a command goes to, and the subset that can actually hear it.
  const targetEntries = useMemo(
    () => (allMode ? live : live.filter((e) => e.id === displayTarget)),
    [allMode, live, displayTarget],
  );
  const onlineTargets = useMemo(
    () => targetEntries.filter((e) => e.status !== null && !e.neverConnected && !e.offline),
    [targetEntries],
  );
  const controlsDisabled = onlineTargets.length === 0;
  const targetName = allMode ? null : (targetEntries[0]?.name ?? t('displayHero.theDisplay'));
  // A household with one display never named it. "The display" stands in as
  // a heading, but inside a sentence it needs that sentence's own wording.
  const targetUnnamed = !allMode && (!hasMultipleDisplays || !targetEntries[0]?.name);

  // "Kitchen didn't respond": names the online targets that never confirmed.
  const noConfirmToast = useCallback(() => {
    const current = liveRef.current;
    const targets = allMode ? current : current.filter((e) => e.id === displayTarget);
    const names = targets.filter((e) => e.status !== null && !e.offline).map((e) => e.name);
    showToast(
      t('feedback.noConfirm', { name: names.length > 0 ? names.join(', ') : t('displayHero.theDisplay') }),
      'error',
    );
  }, [allMode, displayTarget, t]);

  // ---- Sleep / wake: optimistic, confirmed by heartbeat, reverted on silence
  const actualAsleep = onlineTargets.length > 0 && onlineTargets.every((e) => e.status!.displayState === 'asleep');
  const sleepPending = usePendingCommand<'active' | 'asleep'>(CONFIRM_TIMEOUT_MS, noConfirmToast);
  useEffect(() => {
    if (sleepPending.expected === null) return;
    if (onlineTargets.length > 0 && onlineTargets.every((e) => e.status!.displayState === sleepPending.expected)) {
      sleepPending.settle();
    }
  }, [onlineTargets, sleepPending]);
  const isAsleep = sleepPending.expected !== null ? sleepPending.expected === 'asleep' : actualAsleep;

  const handleSleepWake = useCallback(() => {
    const next = isAsleep ? 'active' : 'asleep';
    sleepPending.start(next);
    nudgeAllPolls();
    const { url, init } = displayCommandRequest(next === 'active' ? 'wake' : 'sleep', displayTarget);
    editorFetch(url, init).catch(() => {});
  }, [isAsleep, sleepPending, nudgeAllPolls, displayTarget]);

  // ---- Screen navigation (single display only): same confirm-or-revert
  const navPending = usePendingCommand<number>(CONFIRM_TIMEOUT_MS, noConfirmToast);
  useEffect(() => {
    if (navPending.expected === null || !status) return;
    if (status.currentScreen.index === navPending.expected) navPending.settle();
  }, [status, navPending]);

  // Screens of the display whose status we are showing. The rotation index in
  // a heartbeat is relative to that display's own screen list, so resolving a
  // name from any other list (the global pool, or a flat union across
  // displays) yields the wrong screen name.
  const targetScreens =
    (statusPollTarget ? initialData.displayScreens[statusPollTarget] : undefined) ??
    initialData.screens;

  // Merge the pending overrides into the status the cards render
  const effectiveStatus: DisplayStatus | null = status
    ? {
        ...status,
        displayState: sleepPending.expected ?? status.displayState,
        currentScreen:
          navPending.expected !== null
            ? {
                ...status.currentScreen,
                index: navPending.expected,
                name: targetScreens[navPending.expected]?.name ?? status.currentScreen.name,
              }
            : status.currentScreen,
      }
    : null;

  const handleNav = useCallback((direction: 'next' | 'prev') => {
    if (!status) return;
    const count = status.screenCount;
    const cur = navPending.expected ?? status.currentScreen.index;
    // From a screen that shows only when opened (index -1) the wall moves on
    // from the screen it came from, which the phone does not know: no guess
    // to show or confirm, the next heartbeat says where it went.
    if (cur >= 0) navPending.start(direction === 'next' ? (cur + 1) % count : (cur - 1 + count) % count);
    nudgeAllPolls();
    const { url, init } = displayCommandRequest(direction === 'next' ? 'next-screen' : 'prev-screen', displayTarget);
    editorFetch(url, init).catch(() => {});
  }, [status, navPending, nudgeAllPolls, displayTarget]);

  // ---- Brightness and alerts read the same online-target picture
  const reportedBrightness = useMemo(
    () => agreedBrightness(targetEntries.map((e) => ({ lastSeen: e.lastSeen, brightness: e.status?.brightness }))),
    [targetEntries],
  );
  // The screens the targets are showing. After a tap on next or back it is
  // the screen the wall is about to show, as the hero names it already, so
  // the cards below come and go with the name.
  const nextScreenId = !allMode && navPending.expected !== null ? targetScreens[navPending.expected]?.id : undefined;
  const shownScreenIds = useMemo(
    () => onlineTargets.map((entry) => nextScreenId ?? entry.status?.currentScreen.id ?? ''),
    [onlineTargets, nextScreenId],
  );
  // Until the wall says it is there, its slideshow or calendar may not be on
  // it yet and would miss a press: the cards are there, and dimmed.
  const screenControlsDisabled = controlsDisabled || navPending.expected !== null;
  const slideshowTypes = useMemo(
    () => [...new Set(shownScreenIds.flatMap((id) => initialData.slideshowScreens[id] ?? []))],
    [shownScreenIds, initialData.slideshowScreens],
  );
  // A calendar that can be moved is on one of those screens.
  const calendarOnScreen = shownScreenIds.some((id) => initialData.calendarScreens.includes(id));
  const slideshowScreenKey = shownScreenIds.join('|');

  const activeAlerts = useMemo(() => {
    const known = onlineTargets.flatMap((e) => (typeof e.status?.activeAlerts === 'number' ? [e.status.activeAlerts] : []));
    return known.length > 0 ? known.reduce((sum, n) => sum + n, 0) : null;
  }, [onlineTargets]);

  // ---- Hub restart / reboot: expected silence, then "back"
  const [reconnecting, setReconnecting] = useState<PowerAction | null>(null);
  const sawOutageRef = useRef(false);
  const handlePowerAction = useCallback((action: PowerAction) => {
    sawOutageRef.current = false;
    setReconnecting(action);
    setSettingsOpen(false);
    nudge();
  }, [nudge]);
  useEffect(() => {
    if (!reconnecting) return;
    if (lastPollFailed) {
      sawOutageRef.current = true;
    } else if (sawOutageRef.current) {
      setReconnecting(null);
      showToast(t('feedback.hubBack'));
    }
  }, [lastPollFailed, reconnecting, t]);
  useEffect(() => {
    if (!reconnecting) return;
    const timer = setTimeout(() => setReconnecting(null), RECONNECT_WINDOW_MS[reconnecting]);
    return () => clearTimeout(timer);
  }, [reconnecting]);

  // The screen picker only makes sense for a single display, since each
  // display can have a different screen set. Hide profile/screen-aware
  // controls when broadcasting.
  const showSingleDisplayControls = !allMode;

  // When a specific display is targeted, show that display's resolved
  // profile pool (which may be owned or allowlist-restricted). The global
  // pool is only correct for the All/single-display case.
  const targetProfileData =
    displayTarget && !allMode
      ? initialData.displayProfiles[displayTarget]
      : undefined;
  const effectiveProfiles = targetProfileData?.profiles ?? initialData.profiles;
  const effectiveInitialActiveProfile =
    targetProfileData?.activeProfile ?? initialData.activeProfile ?? null;

  return (
    <PhoneSignInContext.Provider value={initialData.signIn}>
    <DisplayTargetContext.Provider value={targetCtx}>
      <div className="remote-shell min-h-dvh bg-hs-body text-hs-text-body">
        {/* Phone-first layout, but the remote is opened on tablets and laptops
            too; without a cap the cards stretch to a 1400px ribbon. The tab bar
            stays outside so it still spans the window. In a wide window the
            tabs are a list down the left edge, and the page centres in the
            room beside it. */}
        <div style={{ paddingLeft: SIDE_TABS_WIDTH }}>
        <div className="mx-auto w-full max-w-[640px]">
          {reconnecting ? (
            <ConnectionBanner mode={reconnecting} />
          ) : !isConnected ? (
            <ConnectionBanner mode="unreachable" />
          ) : null}
          <StorageProblemBanner />

          {activeTab === 'today' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                <TodayTab onOpenTab={setActiveTab} firstDay={initialData.opensOnTomorrow ? 'tomorrow' : 'today'} />
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'control' ? (
            <>
              <StatusBar isConnected={isConnected} onSettingsOpen={() => setSettingsOpen(true)} />
              <UpdateAvailableBanner
                shouldShow={updateNotif.shouldShow}
                latestVersion={updateNotif.latestVersion}
                currentVersion={updateNotif.currentVersion}
                canSelfUpdate={updateNotif.canSelfUpdate}
                onDismiss={updateNotif.handleDismiss}
              />
              <BackupReminderBanner
                kind={backup.kind}
                daysSinceBackup={backup.daysSinceBackup}
                pluginsLeftOut={backup.pluginsLeftOut}
                busy={backup.busy}
                onBackup={backup.handleBackup}
                onDismiss={backup.handleDismiss}
              />
              {!initialData.signIn.byKey && <WallWaitingBanner />}
              <DisplayPicker />
              <DisplayHero
                status={effectiveStatus}
                isConnected={isConnected}
                lastUpdated={lastUpdated}
                neverConnected={neverConnected}
                displayName={hasMultipleDisplays && !allMode ? targetName ?? undefined : undefined}
                allEntries={allMode ? live : null}
              />
              {showSingleDisplayControls && (
                <ScreenNav status={effectiveStatus} onNav={handleNav} disabled={controlsDisabled} />
              )}
              <QuickActions
                isAsleep={isAsleep}
                sleepPending={sleepPending.expected !== null}
                disabled={controlsDisabled}
                targetName={targetName}
                targetUnnamed={targetUnnamed}
                everyWall={allMode && initialData.displays.length > 1}
                onSleepWake={handleSleepWake}
                onAlertOpen={() => setAlertOpen(true)}
              />
              {slideshowTypes.length > 0 && (
                <SlideshowControls
                  moduleTypes={slideshowTypes}
                  screenKey={slideshowScreenKey}
                  disabled={screenControlsDisabled}
                />
              )}
              {calendarOnScreen && <CalendarControls disabled={screenControlsDisabled} />}
              <BrightnessCard
                reported={reportedBrightness}
                disabled={controlsDisabled}
                onSent={nudgeAllPolls}
                onNoConfirm={noConfirmToast}
              />
              {showSingleDisplayControls && effectiveProfiles.length > 0 && (
                // The page-load profile only stands in until the first
                // heartbeat. After that the display's report wins, and its
                // null means "no profile", not "unknown". The report names
                // the profile in effect, which a schedule can override.
                <ProfileSwitcher
                  profiles={effectiveProfiles}
                  activeProfile={status ? status.activeProfile : effectiveInitialActiveProfile}
                  scheduled={status?.profileScheduled === true}
                  displayName={targetName ?? t('displayHero.theDisplay')}
                />
              )}

              {/* Bottom spacer for fixed tab bar */}
              <div style={{ height: TAB_BAR_ROOM }} />

              <AlertSender
                open={alertOpen}
                onClose={() => setAlertOpen(false)}
                targetName={targetName}
                targetUnnamed={targetUnnamed}
                activeAlerts={activeAlerts}
                defaultDurationMs={(displayTarget ? initialData.alertDefaultMs.byDisplay[displayTarget] : undefined) ?? initialData.alertDefaultMs.shared}
                onSent={nudgeAllPolls}
              />
              <SettingsSheet
                open={settingsOpen}
                startAtUnlocked={passwordTyped}
                onClose={() => { setSettingsOpen(false); setPasswordTyped(false); }}
                onBackup={backup.handleBackup}
                backupBusy={backup.busy}
                backupIconsLeftOut={backup.iconsLeftOut}
                backupPicturesLeftOut={backup.picturesLeftOut}
                backupPluginsLeftOut={backup.pluginsLeftOut}
                onPowerAction={handlePowerAction}
              />
            </>
          ) : activeTab === 'timers' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                <TimersTab />
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'chores' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                {hasChores
                  ? <ChoresTab config={initialData.choreConfig!} choreData={initialData.choreData} isAdmin />
                  : <TabNotSetUp kind="chores" />}
                {initialData.signIn.inApp && <div className="mt-8 border-t border-hs-border pt-2"><KidViewRow withPin={initialData.signIn.kidViewWithPin} /></div>}
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'lists' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                {/* Lists live on the hub, not on a card: the tab stays whether or not a wall shows one. */}
                <ListsTab selectedListId={selectedListId} onSelectList={setSelectedListId} listsOnWall={initialData.listsOnWall} />
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'calendar' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                <CalendarTab openAdd={calendarAdd} onOpenedAdd={openedCalendarAdd} />
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'notes' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                {/* Always the tab itself: Saved needs no card on the wall, and each other page says what it is missing. */}
                <NotesTab page={notesPage} onPageChange={setNotesPage} boardReady={hasNotes} calendarReady={hasDayNoteCalendar} />
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'meals' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                <ChoresManageContext.Provider value={hasChores}>
                  {hasMeals ? <MealsTab onOpenList={(id) => { setSelectedListId(id); setActiveTab('lists'); }} /> : <TabNotSetUp kind="meals" />}
                </ChoresManageContext.Provider>
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : activeTab === 'photos' ? (
            <>
              <div className="px-4 pb-8 pt-4">
                {/* A wall can show paintings with no photo slideshow anywhere, so the card stands apart from the tab's own content. */}
                <ArtNowCard />
                {hasPhotos
                  ? <PhotosTab directory={initialData.photoDirectory} />
                  : <TabNotSetUp kind="photos" />}
                <YourIconsPrompt />
              </div>
              <div style={{ height: TAB_BAR_ROOM }} />
            </>
          ) : null}
        </div>
        </div>

        <RemoteToast
          raisedBy={activeTab === 'lists' || (activeTab === 'notes' && hasNotes && notesPage === 'board') ? ADD_BAR_HEIGHT : 0}
        />
        <BottomTabBar activeTab={activeTab} onChange={setActiveTab} onSettings={openSettings} />
        <SideTabBar activeTab={activeTab} onChange={setActiveTab} />
      </div>
    </DisplayTargetContext.Provider>
    </PhoneSignInContext.Provider>
  );
}
