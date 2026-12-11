'use client';

import { useState, useEffect, useCallback } from 'react';
import { editorFetch } from '@/lib/editor-fetch';
import { useConfirmStore, type ConfirmOptions } from '@/stores/confirm-store';
import { useEditorStore } from '@/stores/editor-store';
import { useTranslate } from '@/i18n';
import { logger } from '@/lib/logger';
import type { ChangelogRelease, VersionResponse } from '@/lib/version';
import { parseUpdateChannel, type UpdateChannel } from '@/lib/semver';
import { resolveAutoUpdateSettings } from '@/lib/auto-update-policy';
import {
  versionChangeDialogKeys,
  versionChangeDirection,
  type VersionChangeDirection,
} from '@/lib/version-change-dialog';
import { publicFetch, refusalSentence } from '@/lib/hub-request';

const log = logger('system-settings');

export type PowerAction = 'reboot' | 'restart-service';

/** How often the page asks whether a restarted hub is answering again. */
const RESTART_POLL_MS = 2_000;
/** How long a restart that Docker has to finish may take before the page says it has not come back. */
const RESTART_WAIT_MS = 30_000;
/**
 * How long one of those asks may stay open. A hub going down leaves requests
 * half-open, and one that sat for minutes would keep the next from starting.
 */
const RESTART_PROBE_TIMEOUT_MS = 5_000;

/**
 * Which control asked, so the outcome shows beside it: the "If something
 * seems stuck" buttons, or the restart-to-finish-updating notice at the top
 * of the page.
 */
export type PowerSource = 'actions' | 'restart-notice';

export type PowerState =
  | { status: 'idle' }
  | { status: 'pending'; action: PowerAction; source: PowerSource }
  | { status: 'ok'; action: PowerAction; source: PowerSource }
  /** A restart that something outside Home Screens has to finish (Docker starting the container again) did finish. */
  | { status: 'back'; source: PowerSource }
  /** The same restart, and Home Screens has not answered again in time. */
  | { status: 'not-back'; source: PowerSource }
  /** The device answered that it needs its password first; the page shows the prompt, then asks again. */
  | { status: 'needs-password'; action: PowerAction; source: PowerSource }
  | { status: 'error'; message: string; source: PowerSource };

interface Options {
  onUpgrade: (tag: string, currentVersion: string | null) => void;
  onRollback: (tag: string, currentVersion: string | null) => void;
}

export interface SystemActions {
  /** Null until the first `/api/system/version` response lands, or on failure. */
  versionInfo: VersionResponse | null;
  releases: ChangelogRelease[];
  loading: boolean;
  checking: boolean;
  showChangelog: boolean;
  /** Release whose full notes are open in the changelog dialog, if any. */
  openRelease: ChangelogRelease | null;
  powerState: PowerState;
  channel: UpdateChannel;
  advancedMode: boolean;
  updateNotificationEnabled: boolean;
  updateNotifSaveError: boolean;
  /** The saved automatic update setting, with the default time filled in. */
  autoUpdate: { enabled: boolean; time: string };
  autoUpdateSaveError: boolean;
  handleCheckUpdates: () => void;
  handleOpenChangelog: () => void;
  handleOpenRelease: (release: ChangelogRelease | null) => void;
  handleSetChannel: (next: UpdateChannel) => Promise<void>;
  handleToggleAdvanced: () => Promise<void>;
  handleToggleUpdateNotification: (enabled: boolean) => Promise<void>;
  handleToggleAutoUpdate: (enabled: boolean) => Promise<void>;
  handleSetAutoUpdateTime: (time: string) => Promise<void>;
  handleUpgrade: (tag: string) => Promise<void>;
  handleRollback: (tag: string) => Promise<void>;
  /** Clears the "an update was undone" line. Optimistic; the marker is removed in the background. */
  handleDismissFailedUpdate: () => void;
  handlePowerAction: (action: PowerAction, source?: PowerSource) => Promise<void>;
  /** The device password was accepted: send the restart that asked for it again, without a second confirm. */
  handlePowerPasswordGranted: () => void;
  handlePowerPasswordCancel: () => void;
  handleCancelUpgrade: () => Promise<void>;
}

/**
 * Every imperative concern behind the System settings page: version and
 * changelog fetching, the update-channel / advanced-mode / update-notification
 * writes, and the confirm-gated upgrade, rollback, cancel and power calls.
 * `SystemSection` consumes this and stays presentational.
 *
 * Upgrade and rollback only confirm and hand the tag back to the caller — the
 * SSE run itself belongs to `UpgradeModal` / `useUpgradeStream`.
 */
export function useSystemActions({ onUpgrade, onRollback }: Options): SystemActions {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const { updateSettings, saveConfig } = useEditorStore();
  const [versionInfo, setVersionInfo] = useState<VersionResponse | null>(null);
  const [releases, setReleases] = useState<ChangelogRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [showChangelog, setShowChangelog] = useState(false);
  const [openRelease, setOpenRelease] = useState<ChangelogRelease | null>(null);
  const [powerState, setPowerState] = useState<PowerState>({ status: 'idle' });
  const [updateNotifSaveError, setUpdateNotifSaveError] = useState(false);
  const [autoUpdateSaveError, setAutoUpdateSaveError] = useState(false);
  const [channel, setChannel] = useState<UpdateChannel>(() =>
    parseUpdateChannel(useEditorStore.getState().config?.settings?.updateChannel),
  );
  const advancedMode = useEditorStore((s) => s.config?.settings?.advancedMode ?? false);
  const updateNotificationEnabled = useEditorStore((s) => s.config?.settings?.updateNotification?.enabled ?? false);
  const savedAutoUpdate = useEditorStore((s) => s.config?.settings?.autoUpdate);
  const resolvedAutoUpdate = resolveAutoUpdateSettings(savedAutoUpdate);
  const autoUpdate = { enabled: resolvedAutoUpdate.enabled, time: resolvedAutoUpdate.time };

  const fetchAll = useCallback(async (forceCheck = false) => {
    try {
      const params = new URLSearchParams();
      if (forceCheck) params.set('check', 'true');
      params.set('channel', channel);
      const query = params.toString();
      // Checking asks GitHub, and fetches tags on a git install, under the hub's own limits.
      const vRes = await editorFetch(`/api/system/version${query ? `?${query}` : ''}`, forceCheck ? { timeoutMs: null } : undefined);

      if (vRes.ok) {
        const data = await vRes.json();
        setVersionInfo(data);
      }
    } catch (err) {
      log.debug('Failed to fetch system info:', err);
    } finally {
      setLoading(false);
      setChecking(false);
    }
  }, [channel]);

  const fetchChangelog = useCallback(async () => {
    try {
      const res = await editorFetch(`/api/system/changelog?channel=${channel}`);
      if (res.ok) {
        const data = await res.json();
        setReleases(data.releases ?? []);
      }
    } catch (err) {
      log.debug('Failed to fetch changelog:', err);
    }
  }, [channel]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  // Re-fetch changelog when channel changes while the panel is open
  useEffect(() => {
    if (showChangelog) fetchChangelog();
  }, [fetchChangelog, showChangelog]);

  // In Docker a restart is Home Screens stopping and Docker starting it
  // again, and Docker only does that when the container is set to restart by
  // itself. So the page watches for the new process and says when it never
  // comes, since nothing here can start it.
  const restartOutsideHands = versionInfo?.capabilities?.install === 'docker';
  const watchedRestart = restartOutsideHands && powerState.status === 'ok' && powerState.action === 'restart-service'
    ? powerState.source
    : null;
  useEffect(() => {
    if (!watchedRestart) return;
    const pressedAt = Date.now();
    let stopped = false;
    // One ask at a time: a tick that started another on top of an open one
    // would fill the browser's connections to the hub with dead requests,
    // and the ask that finds the hub back would wait behind them.
    let probing = false;
    const poll = setInterval(() => {
      if (probing) return;
      probing = true;
      void (async () => {
        try {
          const res = await publicFetch('/api/health', { cache: 'no-store', timeoutMs: RESTART_PROBE_TIMEOUT_MS });
          if (!res.ok || stopped) return;
          const body = await res.json() as { uptime?: number };
          // An answer from a process younger than the press is the new one.
          if (typeof body.uptime === 'number' && body.uptime < (Date.now() - pressedAt) / 1000) {
            stopped = true;
            setPowerState({ status: 'back', source: watchedRestart });
          }
        } catch {
          // Down, which is what a restart looks like.
        } finally {
          probing = false;
        }
      })();
    }, RESTART_POLL_MS);
    const giveUp = setTimeout(() => {
      if (stopped) return;
      stopped = true;
      setPowerState({ status: 'not-back', source: watchedRestart });
    }, RESTART_WAIT_MS);
    return () => {
      stopped = true;
      clearInterval(poll);
      clearTimeout(giveUp);
    };
  }, [watchedRestart]);

  function handleCheckUpdates() {
    setChecking(true);
    fetchAll(true);
  }

  function handleOpenChangelog() {
    // The effect above owns the fetch — opening the panel is enough.
    setShowChangelog(true);
  }

  function handleOpenRelease(release: ChangelogRelease | null) {
    setOpenRelease(release);
  }

  async function handleSetChannel(next: UpdateChannel) {
    if (next === channel) return;
    setChannel(next);
    updateSettings({ updateChannel: next });
    try {
      await saveConfig();
    } catch {
      // Store is updated in-memory; config will be saved on next successful write
    }
  }

  async function handleToggleAdvanced() {
    updateSettings({ advancedMode: !advancedMode });
    try {
      await saveConfig();
    } catch {
      // Store is updated in-memory; config will be saved on next successful write
    }
  }

  async function handleToggleUpdateNotification(enabled: boolean) {
    updateSettings({ updateNotification: { ...useEditorStore.getState().config?.settings?.updateNotification, enabled } });
    setUpdateNotifSaveError(false);
    try {
      await saveConfig();
    } catch {
      setUpdateNotifSaveError(true);
    }
  }

  /**
   * Save a change to the automatic update setting, then re-read the version
   * route so the "Next check" line follows it.
   */
  async function saveAutoUpdate(next: { enabled?: boolean; time?: string }) {
    const current = useEditorStore.getState().config?.settings?.autoUpdate;
    updateSettings({ autoUpdate: { enabled: current?.enabled ?? false, ...current, ...next } });
    setAutoUpdateSaveError(false);
    try {
      await saveConfig();
      await fetchAll();
    } catch {
      setAutoUpdateSaveError(true);
    }
  }

  async function handleToggleAutoUpdate(enabled: boolean) {
    await saveAutoUpdate({ enabled });
  }

  async function handleSetAutoUpdateTime(time: string) {
    await saveAutoUpdate({ time });
  }

  /** Prompt a confirmation dialog and, if confirmed, execute an async action */
  async function confirmAndRun(
    dialogOptions: ConfirmOptions,
    action: () => Promise<void>,
  ) {
    if (!(await useConfirmStore.getState().confirm(dialogOptions))) return;
    await action();
  }

  function handleDismissFailedUpdate() {
    setVersionInfo((prev) => (prev ? { ...prev, lastFailedUpdate: null } : prev));
    editorFetch('/api/system/update-notification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clearFailedUpdate' }),
    }).catch((err) => log.debug('Failed to clear the failed-update marker:', err));
  }

  /**
   * Confirm a version change with the dialog that matches its direction. The
   * banner installs whatever the chosen channel offers, which is sometimes an
   * older release, and a step backwards has to be asked for in those terms.
   */
  async function confirmVersionChange(
    tag: string,
    direction: VersionChangeDirection,
    install: () => void,
  ) {
    const keys = versionChangeDialogKeys(direction);
    await confirmAndRun(
      {
        title: t(keys.titleKey, { tag }),
        message: t(keys.messageKey, { tag }),
        confirmLabel: t(keys.confirmKey, { tag }),
        variant: keys.variant,
      },
      async () => { install(); },
    );
  }

  async function handleUpgrade(tag: string) {
    await confirmVersionChange(
      tag,
      versionChangeDirection(versionInfo?.isDowngrade),
      () => onUpgrade(tag, versionInfo?.current ?? null),
    );
  }

  async function handleRollback(tag: string) {
    await confirmVersionChange(
      tag,
      'downgrade',
      () => onRollback(tag, versionInfo?.current ?? null),
    );
  }

  async function sendPowerAction(action: PowerAction, source: PowerSource) {
    setPowerState({ status: 'pending', action, source });
    try {
      const res = await editorFetch('/api/system/power', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      if (res.ok) {
        setPowerState({ status: 'ok', action, source });
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (data.needsSudoPassword) {
        setPowerState({ status: 'needs-password', action, source });
        return;
      }
      setPowerState({
        status: 'error',
        message: refusalSentence(data, tCore) ?? tCore('refusals.failed'),
        source,
      });
    } catch {
      setPowerState({
        status: 'error',
        message: tCore('refusals.unreachable'),
        source,
      });
    }
  }

  async function handlePowerAction(action: PowerAction, source: PowerSource = 'actions') {
    await confirmAndRun(
      {
        title: action === 'reboot'
          ? t('settings.systemPage.powerDialog.rebootTitle')
          : t('settings.systemPage.powerDialog.restartTitle'),
        message: action === 'reboot'
          ? t('settings.systemPage.powerDialog.rebootMessage')
          : t('settings.systemPage.powerDialog.restartMessage'),
        confirmLabel: action === 'reboot'
          ? t('settings.systemPage.powerDialog.rebootConfirm')
          : t('settings.systemPage.powerDialog.restartConfirm'),
        // Nothing is lost: the hub comes back by itself.
        variant: 'primary',
      },
      () => sendPowerAction(action, source),
    );
  }

  function handlePowerPasswordGranted() {
    if (powerState.status !== 'needs-password') return;
    void sendPowerAction(powerState.action, powerState.source);
  }

  function handlePowerPasswordCancel() {
    setPowerState({ status: 'idle' });
  }

  async function handleCancelUpgrade() {
    await confirmAndRun(
      {
        title: t('settings.systemPage.cancelUpgradeDialog.title'),
        message: t('settings.systemPage.cancelUpgradeDialog.message'),
        confirmLabel: t('settings.systemPage.cancelUpgradeDialog.confirm'),
        variant: 'danger',
      },
      async () => {
        try {
          const res = await editorFetch('/api/system/upgrade', { method: 'DELETE' });
          if (res.ok) {
            fetchAll();
          }
        } catch (err) {
          log.debug('Failed to cancel upgrade:', err);
        }
      },
    );
  }

  return {
    versionInfo,
    releases,
    loading,
    checking,
    showChangelog,
    openRelease,
    powerState,
    channel,
    advancedMode,
    updateNotificationEnabled,
    updateNotifSaveError,
    autoUpdate,
    autoUpdateSaveError,
    handleCheckUpdates,
    handleOpenChangelog,
    handleOpenRelease,
    handleSetChannel,
    handleToggleAdvanced,
    handleToggleUpdateNotification,
    handleToggleAutoUpdate,
    handleSetAutoUpdateTime,
    handleUpgrade,
    handleRollback,
    handleDismissFailedUpdate,
    handlePowerAction,
    handlePowerPasswordGranted,
    handlePowerPasswordCancel,
    handleCancelUpgrade,
  };
}
