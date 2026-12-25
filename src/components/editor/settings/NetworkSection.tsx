'use client';

import { useState, useCallback } from 'react';
import { editorFetch } from '@/lib/editor-fetch';
import { usePolledFetch } from '@/hooks/usePolledFetch';
import { useEditorStore } from '@/stores/editor-store';
import InterfaceCard from './network/InterfaceCard';
import WifiScanSection from './network/WifiScanSection';
import WifiConnectModal from './network/WifiConnectModal';
import ManagementWarningModal from './network/ManagementWarningModal';
import RollbackOverlay from './network/RollbackOverlay';
import SavedNetworksSection from './network/SavedNetworksSection';
import HostnameSection from './network/HostnameSection';
import IPSettingsPanel from './network/IPSettingsPanel';
import DiagnosticsSection from './network/DiagnosticsSection';
import type { NetworkOverview, NetworkInterface, WifiNetwork } from '@/lib/network-types';
import { managementWarningText } from './network/management-warning';
import { useTranslate } from '@/i18n';
import { logger } from '@/lib/logger';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import FieldHint from '@/components/ui/FieldHint';
import SudoPasswordPrompt from '@/components/editor/SudoPasswordPrompt';

const log = logger('network-settings');

/* ─── Constants ────────────────────────────── */

const POLL_INTERVAL_MS = 10_000;

/* ─── Main component ────────────────────────── */

export default function NetworkSection() {
  const t = useTranslate('editor');
  const advancedMode = useEditorStore((s) => s.config?.settings?.advancedMode ?? false);
  const canChangeNetwork = useEditorStore((s) => s.hostCapabilities.systemSettings);
  const [overview, setOverview] = useState<NetworkOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedWifiIface, setSelectedWifiIface] = useState<string>('');

  /* ── Modal/overlay state ───────────────────── */

  const [connectTarget, setConnectTarget] = useState<WifiNetwork | null>(null);
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [hiddenNetworkOpen, setHiddenNetworkOpen] = useState(false);

  const [managementWarning, setManagementWarning] = useState<{
    warning: string;
    autoRevert: boolean;
    onProceed: () => void;
  } | null>(null);

  const [rollbackId, setRollbackId] = useState<string | null>(null);
  const [disconnectingUuid, setDisconnectingUuid] = useState<string | null>(null);
  // The disconnect to run again once the device password has been given.
  const [sudoDisconnect, setSudoDisconnect] = useState<{ uuid: string; iface: NetworkInterface; confirmed?: boolean } | null>(null);
  const [savedRefreshKey, setSavedRefreshKey] = useState(0);

  // IP settings panel: track which device's panel is open (one at a time)
  const [openIPDevice, setOpenIPDevice] = useState<string | null>(null);

  /* ── Fetch overview ────────────────────────── */

  const fetchOverview = useCallback(async () => {
    try {
      const res = await editorFetch('/api/system/network');
      if (res.ok) {
        const data: NetworkOverview = await res.json();
        setOverview(data);

        // Auto-select first wifi interface if none selected
        if (!selectedWifiIface && data.interfaces) {
          const firstWifi = data.interfaces.find((i) => i.type === 'wifi');
          if (firstWifi) setSelectedWifiIface(firstWifi.device);
        }
      }
    } catch (err) {
      log.debug('Failed to fetch network overview:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedWifiIface]);

  /* ── Poll overview every 10s while the tab is in view ── */
  // Every poll runs nmcli on the Pi, so a background editor tab must not keep it going.

  usePolledFetch(() => { void fetchOverview(); }, [fetchOverview], { intervalMs: POLL_INTERVAL_MS, pauseWhenHidden: true });

  /* ── Handlers ──────────────────────────────── */

  const handleNetworkClick = useCallback((network: WifiNetwork) => {
    setConnectTarget(network);
    setConnectModalOpen(true);
  }, []);

  const handleHiddenNetworkOpen = useCallback(() => {
    setConnectTarget(null);
    setHiddenNetworkOpen(true);
  }, []);

  const closeConnectModal = useCallback(() => {
    setConnectModalOpen(false);
    setHiddenNetworkOpen(false);
    setConnectTarget(null);
    // A failed join still leaves the new saved entry behind, so the list
    // must catch up even when the dialog is dismissed on an error
    setSavedRefreshKey((k) => k + 1);
  }, []);

  const handleManagementWarning = useCallback(
    (warning: string, retryWithConfirm: () => void) => {
      // Keep the connect modal mounted (but visually behind the warning overlay)
      // so the retry callback and its state setters remain valid
      setManagementWarning({
        warning,
        autoRevert: true,
        onProceed: () => {
          setManagementWarning(null);
          retryWithConfirm();
        },
      });
    },
    [],
  );

  const handleConnected = useCallback(
    (newRollbackId?: string) => {
      closeConnectModal();
      if (newRollbackId) {
        setRollbackId(newRollbackId);
      } else {
        // Refresh overview and saved networks
        fetchOverview();
        setSavedRefreshKey((k) => k + 1);
      }
    },
    [closeConnectModal, fetchOverview],
  );

  const handleRollbackDismiss = useCallback(() => {
    setRollbackId(null);
    fetchOverview();
    setSavedRefreshKey((k) => k + 1);
  }, [fetchOverview]);

  /* ── Disconnect handler ────────────────────── */

  const handleDisconnect = useCallback(
    async (connectionUuid: string, iface: NetworkInterface, confirmed?: boolean) => {
      setDisconnectingUuid(connectionUuid);

      try {
        const body: Record<string, unknown> = { connectionId: connectionUuid };
        if (confirmed) body.confirmed = true;

        const res = await editorFetch('/api/system/network/wifi/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          // The reply is lost when this is the network the page arrives over
          signal: AbortSignal.timeout(20_000),
        });

        const data = await res.json();

        if (data.needsSudoPassword) {
          setSudoDisconnect({ uuid: connectionUuid, iface, confirmed });
          return;
        }

        if (data.requiresConfirmation) {
          setDisconnectingUuid(null);
          setManagementWarning({
            warning: managementWarningText(t, data, window.location.port),
            autoRevert: false,
            onProceed: () => {
              setManagementWarning(null);
              handleDisconnect(connectionUuid, iface, true);
            },
          });
          return;
        }

        if (res.ok) {
          fetchOverview();
        }
      } catch {
        // Silently fail
      } finally {
        setDisconnectingUuid(null);
      }
    },
    [fetchOverview, t],
  );

  const handleDisconnectClick = useCallback(
    (connectionUuid: string, iface: NetworkInterface) => {
      handleDisconnect(connectionUuid, iface);
    },
    [handleDisconnect],
  );

  /* ── IP settings panel toggle ──────────────── */

  const handleToggleIPSettings = useCallback((device: string) => {
    setOpenIPDevice((prev) => (prev === device ? null : device));
  }, []);

  /* ── Set somewhere else ────────────────────── */

  // In Docker the network belongs to the computer running it. The page stays
  // in the sidebar and says so, so a setting from the docs never looks lost.
  if (!canChangeNetwork) {
    return (
      <div className="space-y-0 divide-y divide-hs-border-strong [&>section]:py-5 [&>section:first-child]:pt-0 [&>section:last-child]:pb-0">
        <section data-testid="network-set-elsewhere">
          <SettingsSectionHeading>
            {t('settings.networkPage.unavailable.heading')}
          </SettingsSectionHeading>
          <div className="rounded-lg bg-hs-card border border-hs-border p-4">
            <p className="text-sm text-hs-text-secondary">
              {t('settings.networkPage.setElsewhere.message')}
            </p>
            <FieldHint className="mt-1.5">
              {t('settings.networkPage.setElsewhere.address')}
            </FieldHint>
          </div>
        </section>
      </div>
    );
  }

  /* ── Loading state ─────────────────────────── */

  if (loading) {
    return (
      <div className="text-sm text-hs-text-faint py-8 text-center">
        {t('settings.networkPage.loading')}
      </div>
    );
  }

  /* ── Not available state ───────────────────── */

  if (!overview || !overview.available) {
    return (
      <div className="space-y-0 divide-y divide-hs-border-strong [&>section]:py-5 [&>section:first-child]:pt-0 [&>section:last-child]:pb-0">
        <section>
          <SettingsSectionHeading>
            {t('settings.networkPage.unavailable.heading')}
          </SettingsSectionHeading>
          <div className="rounded-lg bg-hs-card border border-hs-border p-4">
            <p className="text-sm text-hs-text-muted">
              {t('settings.networkPage.unavailable.message')}
            </p>
            {advancedMode && overview?.reason && (
              // The raw probe reason ("NetworkManager not found") names a
              // Linux daemon, which tells a household nothing and reads like
              // a fault. The sentence above already says what to do, so the
              // technical cause is kept for the advanced view only.
              <FieldHint className="mt-1">
                {overview.reason}
              </FieldHint>
            )}
          </div>
        </section>
      </div>
    );
  }

  /* ── Derived data ──────────────────────────── */

  const interfaces = overview.interfaces ?? [];
  const wifiInterfaces = interfaces.filter((i) => i.type === 'wifi');
  const hasWifi = wifiInterfaces.length > 0;

  /* ── Full UI ───────────────────────────────── */

  return (
    <>
      <div className="space-y-0 divide-y divide-hs-border-strong [&>section]:py-5 [&>section:first-child]:pt-0 [&>section:last-child]:pb-0">
        {/* Hostname */}
        <HostnameSection
          currentHostname={overview.hostname ?? ''}
          onSaved={fetchOverview}
        />

        {/* Interfaces */}
        <section data-field-id="network.interfaces">
          <SettingsSectionHeading>
            {t('settings.networkPage.interfaces.heading')}
          </SettingsSectionHeading>
          {interfaces.length === 0 ? (
            <FieldHint>{t('settings.networkPage.interfaces.noneDetected')}</FieldHint>
          ) : (
            <div className="space-y-2">
              {interfaces.map((iface) => (
                <div key={iface.device}>
                  <InterfaceCard
                    iface={iface}
                    onDisconnect={handleDisconnectClick}
                    disconnecting={disconnectingUuid === iface.connectionUuid}
                    ipSettingsOpen={openIPDevice === iface.device}
                    onToggleIPSettings={iface.connectionUuid ? handleToggleIPSettings : undefined}
                  />
                  {sudoDisconnect && sudoDisconnect.uuid === iface.connectionUuid && (
                    <SudoPasswordPrompt
                      compact
                      onGranted={() => {
                        const retry = sudoDisconnect;
                        setSudoDisconnect(null);
                        handleDisconnect(retry.uuid, retry.iface, retry.confirmed);
                      }}
                      onCancel={() => setSudoDisconnect(null)}
                    />
                  )}
                  {openIPDevice === iface.device && iface.connectionUuid && (
                    <IPSettingsPanel
                      device={iface.device}
                      connectionName={iface.connection}
                      connectionUuid={iface.connectionUuid}
                      currentIPv4={iface.ipv4}
                      isManagementInterface={iface.isManagementInterface}
                      onConfirmationRequired={(warning, onConfirm) => {
                        setManagementWarning({ warning, autoRevert: true, onProceed: () => { setManagementWarning(null); onConfirm(); } });
                      }}
                      onRollbackStarted={(id) => setRollbackId(id)}
                      onApplied={fetchOverview}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* WiFi Scan */}
        {hasWifi && (
          <WifiScanSection
            wifiInterfaces={wifiInterfaces}
            selectedWifiIface={selectedWifiIface}
            onSelectIface={setSelectedWifiIface}
            onNetworkClick={handleNetworkClick}
          />
        )}

        {/* Hidden network connect */}
        {hasWifi && (
          <section data-field-id="network.hiddenNetworkConnect">
            <button
              type="button"
              onClick={handleHiddenNetworkOpen}
              className="text-sm text-hs-accent hover:text-hs-accent-hover transition-colors"
            >
              {t('settings.networkPage.hiddenNetwork.connectButton')}
            </button>
          </section>
        )}

        {/* Saved networks */}
        {hasWifi && (
          <SavedNetworksSection refreshKey={savedRefreshKey} />
        )}

        {/* Diagnostics */}
        <DiagnosticsSection />
      </div>

      {/* ── Modals & Overlays ────────────────── */}

      {/* Connect modal (from scan result) */}
      {connectModalOpen && (
        <WifiConnectModal
          network={connectTarget}
          wifiInterfaces={wifiInterfaces}
          selectedIface={selectedWifiIface}
          onConnected={handleConnected}
          onClose={closeConnectModal}
          onManagementWarning={handleManagementWarning}
        />
      )}

      {/* Connect modal (hidden network) */}
      {hiddenNetworkOpen && (
        <WifiConnectModal
          network={null}
          hiddenSsid=""
          wifiInterfaces={wifiInterfaces}
          selectedIface={selectedWifiIface}
          onConnected={handleConnected}
          onClose={closeConnectModal}
          onManagementWarning={handleManagementWarning}
        />
      )}

      {/* Management interface warning */}
      {managementWarning && (
        <ManagementWarningModal
          warning={managementWarning.warning}
          autoRevert={managementWarning.autoRevert}
          onProceed={managementWarning.onProceed}
          onCancel={() => setManagementWarning(null)}
        />
      )}

      {/* Rollback verification overlay */}
      {rollbackId && (
        <RollbackOverlay
          rollbackId={rollbackId}
          onConfirmed={handleRollbackDismiss}
          onReverted={handleRollbackDismiss}
          onDismiss={handleRollbackDismiss}
        />
      )}
    </>
  );
}
