'use client';

import { moduleOffered } from '@/lib/module-manifest';
import { useModuleOffer } from '@/hooks/useModuleOffer';
import { useConfirmStore } from '@/stores/confirm-store';
import { useState, useEffect, useCallback, useRef } from 'react';
import { Trash2, ToggleLeft, ToggleRight, AlertTriangle, CheckCircle, Code2, Users, ExternalLink, FileText, PackageSearch, Download, Settings2, Upload } from 'lucide-react';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';
import IconButton from '@/components/ui/IconButton';
import Spinner, { LoadingLine } from '@/components/ui/Spinner';
import PluginInstallPreview, { resolveRepoUrl } from '@/components/editor/PluginInstallPreview';
import PluginReleaseNotesModal from '@/components/editor/PluginReleaseNotesModal';
import CountBadge from '@/components/ui/CountBadge';
import { useUpdateBadgesStore } from '@/stores/update-badges-store';
import StatusPill from '@/components/ui/StatusPill';
import PluginSettingsSection from '@/components/editor/PluginSettingsSection';
import PluginSecretsSection from '@/components/editor/PluginSecretsSection';
import PluginTarballModal from '@/components/editor/PluginTarballModal';
import PluginFileModal from '@/components/editor/PluginFileModal';
import { editorFetch } from '@/lib/editor-fetch';
import { latestVersion, hasUpdate, pluginsWithUpdate, resolveChannel, isBetaHiddenEntry, isBetaOnlyForNonOptedUser, isVersionCompatible } from '@/lib/plugin-versions';
import { compareSemver } from '@/lib/semver';
import { usePluginStore } from '@/stores/plugin-store';
import { useEditorStore } from '@/stores/editor-store';
import { removePluginModules } from '@/lib/plugin-modules';
import Button from '@/components/ui/Button';
import type { AwaitingPlugin, RegistryPlugin, RegistryPluginVersion, InstalledPlugin, InstalledPluginListing, PluginError, PluginRegistry, PluginPermission, PluginSecretDeclaration } from '@/types/plugins';
import type { DevPlugin } from '@/lib/plugin-loader';
import { useFormattingLocale, useTranslate, type TranslateFn } from '@/i18n';
import { logger } from '@/lib/logger';
import { CHECKBOX_CLASS, MODAL_INPUT_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import { refusalSentence } from '@/lib/hub-request';
import { formatBytes } from '@/lib/format-bytes';
import type { PluginStorageUsage } from '@/lib/plugin-storage';

const log = logger('plugin-store');

// Inlined from package.json at build time (next.config.mjs): the running app version,
// used to hide registry versions that need a newer Home Screens.
const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION;

interface PluginStorePanelProps {
  onClose: () => void;
}

type Tab = 'browse' | 'installed' | 'updates' | 'developer';

const SHOW_BETA_KEY = 'hs-plugin-show-beta';

/** What a plugin has saved on the hub, in words: "42 pictures, 18 MB in all", or only the size when none of it is pictures. */
function savedAmount(usage: PluginStorageUsage, t: TranslateFn, locale: string): string {
  const size = formatBytes(usage.bytes, locale);
  return usage.images > 0 ? t('settings.pluginStorePanel.installed.savedData.amount', { count: usage.images, size }) : size;
}

function tabLabel(tab: Tab, t: TranslateFn): string {
  switch (tab) {
    case 'browse': return t('settings.pluginStorePanel.tabs.browse');
    case 'installed': return t('settings.pluginStorePanel.tabs.installed');
    case 'updates': return t('settings.pluginStorePanel.tabs.updates');
    case 'developer': return t('settings.pluginStorePanel.tabs.developer');
  }
}

export default function PluginStorePanel({ onClose }: PluginStorePanelProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const [tab, setTab] = useState<Tab>('browse');
  const [registry, setRegistry] = useState<RegistryPlugin[]>([]);
  /** The marketplace list could not be fetched on the last try. */
  const [registryUnreachable, setRegistryUnreachable] = useState(false);
  const [installed, setInstalled] = useState<InstalledPluginListing[]>([]);
  /** Plugins a restored backup expected that are not on this hub yet. */
  const [awaiting, setAwaiting] = useState<AwaitingPlugin[]>([]);
  /** What each plugin has saved on the hub, for those that saved anything. */
  const [storage, setStorage] = useState<Record<string, PluginStorageUsage>>({});
  const openedOnAwaiting = useRef(false);
  const [loading, setLoading] = useState(true);
  const [actionInProgress, setActionInProgress] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [confirmPlugin, setConfirmPlugin] = useState<RegistryPlugin | null>(null);
  const [installFromUrlOpen, setInstallFromUrlOpen] = useState(false);
  const [updatingExternal, setUpdatingExternal] = useState<InstalledPluginListing | null>(null);
  const [installFromFileOpen, setInstallFromFileOpen] = useState(false);
  const [updatingFromFile, setUpdatingFromFile] = useState<InstalledPluginListing | null>(null);
  const [releaseNotesPlugin, setReleaseNotesPlugin] = useState<RegistryPlugin | null>(null);
  const [showBeta, setShowBeta] = useState(() => localStorage.getItem(SHOW_BETA_KEY) === 'true');
  const pluginErrors = usePluginStore((s) => s.errors);
  const advancedMode = useEditorStore((s) => s.config?.settings?.advancedMode ?? false);

  useEffect(() => {
    localStorage.setItem(SHOW_BETA_KEY, String(showBeta));
  }, [showBeta]);

  // If advanced mode is turned off while the Developer tab is active, snap back to Browse.
  useEffect(() => {
    if (!advancedMode && tab === 'developer') setTab('browse');
  }, [advancedMode, tab]);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [regRes, instRes, storageRes] = await Promise.all([
        editorFetch('/api/plugins/registry').catch(() => null),
        editorFetch('/api/plugins/installed').catch(() => null),
        editorFetch('/api/plugins/storage').catch(() => null),
      ]);
      const saved = storageRes?.ok ? await storageRes.json().catch(() => null) : null;
      setStorage(saved?.plugins ?? {});
      const data: PluginRegistry | null = regRes?.ok ? await regRes.json().catch(() => null) : null;
      if (data) setRegistry(data.plugins ?? []);
      setRegistryUnreachable(!data);
      if (instRes?.ok) {
        const data = await instRes.json();
        setInstalled(data.plugins ?? []);
        const waiting: AwaitingPlugin[] = Array.isArray(data.awaiting) ? data.awaiting : [];
        setAwaiting(waiting);
        // Someone who just restored a backup opened this window to put the
        // plugins back: start them where the list is. Once, so a later
        // refresh never moves them off the tab they chose.
        if (waiting.length > 0 && !openedOnAwaiting.current) setTab('installed');
        openedOnAwaiting.current = true;
      }
    } catch (err) {
      log.debug('Failed to fetch plugin data:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  const installedVersions = new Map(installed.map((p) => [p.id, p.version]));

  const runAction = async (
    pluginId: string,
    method: string,
    body: Record<string, unknown>,
    onDone?: (data: Record<string, unknown>) => void,
    url = '/api/plugins/install',
  ) => {
    setActionInProgress(pluginId);
    setActionError(null);
    try {
      const res = await editorFetch(url, {
        method,
        // An install downloads the plugin under the hub's own time limits.
        timeoutMs: null,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(refusalSentence(data, tCore) ?? tCore('refusals.failed'));
      }
      onDone?.(await res.json().catch(() => ({})));
      await fetchData();
      usePluginStore.getState().loadPlugins('editor');
    } catch (err) {
      // Every error thrown above is already in the household's words.
      setActionError(err instanceof Error ? err.message : tCore('refusals.failed'));
    } finally {
      setActionInProgress(null);
    }
  };

  const handleInstallRequest = (plugin: RegistryPlugin) => {
    setConfirmPlugin(plugin);
  };

  const handleInstallConfirm = async (pluginId: string, version: string) => {
    await runAction(pluginId, 'POST', { pluginId, version });
    setConfirmPlugin(null);
  };

  const SAVED = 'settings.pluginStorePanel.installed.savedData';
  // The backup made before a removal never holds pictures.
  const picturesGone = (usage: PluginStorageUsage, before: string) =>
    usage.images > 0 ? before + t(`${SAVED}.picturesGone`, { count: usage.images }) : '';

  const handleClearSaved = async (pluginId: string) => {
    const usage = storage[pluginId];
    const listed = installed.find((p) => p.id === pluginId);
    if (!usage || !listed) return;
    const confirmed = await useConfirmStore.getState().confirm({
      title: t(`${SAVED}.clearConfirm.title`, { name: pluginName(listed, registry) }),
      message: t(`${SAVED}.clearConfirm.message`, { amount: savedAmount(usage, t, locale) }) + picturesGone(usage, '\n\n'),
      confirmLabel: t(`${SAVED}.clearConfirm.confirmLabel`),
      variant: 'danger',
    });
    if (confirmed) await runAction(pluginId, 'DELETE', { pluginId }, undefined, '/api/plugins/storage');
  };

  // Asked first, like deleting a module or a screen: uninstalling takes the
  // plugin off every screen and deletes its saved settings and sign-in, and
  // whatever it saved on the hub.
  const handleUninstall = async (pluginId: string) => {
    const listed = installed.find((p) => p.id === pluginId);
    const name = listed ? pluginName(listed, registry) : pluginId;
    const confirmed = await useConfirmStore.getState().confirm({
      title: t('settings.pluginStorePanel.installed.uninstallConfirm.title', { name }),
      message: [
        t('settings.pluginStorePanel.installed.uninstallConfirm.message'),
        ...(storage[pluginId] ? [`${t(`${SAVED}.uninstallMessage`, { amount: savedAmount(storage[pluginId], t, locale) })}${picturesGone(storage[pluginId], ' ')}`] : []),
      ].join('\n\n'),
      confirmLabel: t('settings.pluginStorePanel.installed.uninstallConfirm.confirmLabel'),
      variant: 'danger',
    });
    if (!confirmed) return;
    // Edits still on their way to the hub land first, so the removal is made
    // on top of them and the editor can simply reload afterwards.
    const editor = useEditorStore.getState();
    if (editor.isDirty || editor.isSaving) await editor.saveConfig().catch(() => {});
    // The hub took the plugin's modules off every screen; the editor's copy
    // follows, or its next save is refused as a conflict and "Keep mine"
    // puts them back.
    await runAction(pluginId, 'DELETE', { pluginId }, (data) => {
      const { moduleType, configRevision, previousConfigRevision } = data;
      if (typeof moduleType !== 'string' || typeof configRevision !== 'string') return;
      void useEditorStore.getState().adoptHubRewrite({
        rewrite: (config) => removePluginModules(config, moduleType),
        previousRevision: typeof previousConfigRevision === 'string' ? previousConfigRevision : null,
        revision: configRevision,
      });
    });
  };

  const handleToggle = (pluginId: string, enabled: boolean) =>
    runAction(pluginId, 'PATCH', { pluginId, enabled });

  /**
   * Put back a plugin a restore is waiting for, the way it was first
   * installed: from the plugin list (the backup's own version when it is
   * still offered, else the newest), from its saved link, or from a file.
   */
  const handleInstallAwaiting = (row: AwaitingPlugin) => {
    const how = awaitingInstallRoute(row, registry);
    if (how.kind === 'registry') {
      return runAction(awaitingKey(row), 'POST', { pluginId: how.plugin.id, version: how.version });
    }
    if (how.kind === 'link') {
      return runAction(awaitingKey(row), 'POST', { tarballUrl: how.url, version: row.version }, undefined, '/api/plugins/install-external');
    }
    setInstallFromFileOpen(true);
  };

  const handleForgetAwaiting = (row: AwaitingPlugin) =>
    runAction(awaitingKey(row), 'PATCH', { forgetAwaiting: row.moduleType });

  const filteredRegistry = registry.filter((p) => {
    if (isBetaHiddenEntry(p, showBeta) || isBetaOnlyForNonOptedUser(p, APP_VERSION, showBeta)) {
      return false;
    }
    if (!search) return true;
    const s = search.toLowerCase();
    return p.name.toLowerCase().includes(s)
      || p.description.toLowerCase().includes(s)
      || p.tags?.some((tag) => tag.toLowerCase().includes(s));
  });

  const updatable = pluginsWithUpdate(installed, registry, APP_VERSION);
  // The count on the editor's Plugins button follows this window, so a plugin
  // updated here leaves the button at once and not at the next hourly check.
  // Only from a list that was read: a failed load knows nothing.
  const updatableCount = updatable.length;
  useEffect(() => {
    if (loading || registryUnreachable) return;
    useUpdateBadgesStore.getState().setPluginUpdates(updatableCount);
  }, [loading, registryUnreachable, updatableCount]);

  // Gated by the global toggle only for STABLE installs deciding whether to
  // surface a beta offer at all. A plugin already opted into its own beta
  // channel (inst.channel === 'beta') keeps seeing its updates via `updatable`
  // above regardless of this toggle: the per-plugin opt-in persists
  // independently of the store-wide "show me beta options" preference.
  const betaUpgradable = showBeta
    ? installed.filter((inst) => {
        if (inst.channel === 'beta') return false;
        const reg = registry.find((r) => r.id === inst.id);
        if (!reg) return false;
        if (hasUpdate(reg, inst.version, APP_VERSION, { includeBeta: false })) return false;
        return hasUpdate(reg, inst.version, APP_VERSION, { includeBeta: true });
      })
    : [];

  // A beta install whose newest *stable* release is older than what's installed.
  // `updatable` only ever offers something strictly newer, so once a user is on
  // 2.0.0-beta.1 and hits a bug, nothing in the UI offered them 1.9.0: the only
  // way back was uninstall (which also drops secrets and auth tokens) and
  // reinstall. Not gated on `showBeta`: the user unchecking that toggle is
  // exactly the person who needs this row. Disappears on graduation, when the
  // stable release out-ranks the beta and `updatable` takes over.
  const betaDowngradable = installed.filter((inst) => {
    if (inst.channel !== 'beta') return false;
    const reg = registry.find((r) => r.id === inst.id);
    if (!reg) return false;
    const stable = latestVersion(reg, APP_VERSION, { includeBeta: false });
    return !!stable && compareSemver(stable.version, inst.version) < 0;
  });

  // With no list to go by, Browse has nothing to offer and Updates cannot
  // know what is out of date: both say why instead of looking empty.
  const listMissing = registryUnreachable && registry.length === 0;

  return (
    // Escape and the backdrop are suspended while an install or removal is in
    // flight, so a stray keypress can't orphan a half-written plugin.
    <ModalFrame
      labelledBy="plugin-store-title"
      onClose={onClose}
      closable={!actionInProgress}
      className="w-full max-w-2xl"
    >
      <ModalPanel className="h-[80vh]">
        <ModalHeader
          titleId="plugin-store-title"
          title={t('settings.pluginStorePanel.title')}
          onClose={onClose}
          closable={!actionInProgress}
        />

        {/* Tabs */}
        <div className="flex gap-1 px-5 pt-3">
          {(advancedMode
            ? (['browse', 'installed', 'updates', 'developer'] as const)
            : (['browse', 'installed', 'updates'] as const)
          ).map((tabId) => (
            <button
              key={tabId}
              type="button"
              // The active tab was a background colour and nothing else: no
              // state for assistive tech, and nothing a test can wait on. That
              // matters here because an install/uninstall remounts this panel
              // and snaps it back to Browse, so "did my click land?" is a real
              // question with a real answer only once it is published.
              aria-pressed={tab === tabId}
              onClick={() => setTab(tabId)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                tab === tabId
                  ? 'bg-hs-hover text-hs-text-primary'
                  : 'text-hs-text-muted hover:text-hs-text-body hover:bg-hs-card'
              }`}
            >
              {tabLabel(tabId, t)}
              {tabId === 'updates' && updatable.length > 0 && (
                <CountBadge count={updatable.length} className="ml-1.5 align-middle" />
              )}
            </button>
          ))}
        </div>

        {/* Error banner */}
        {actionError && (
          <Notice
            tone="danger"
            role="alert"
            className="mx-5 mt-2"
            action={<IconButton label={t('settings.pluginStorePanel.dismissErrorAriaLabel')} tone="neutral" onClick={() => setActionError(null)} />}
          >
            {actionError}
          </Notice>
        )}

        {/* Content */}
        <ModalBody className="py-3">
          {loading ? (
            <LoadingLine align="center" className="mt-8" />
          ) : tab === 'browse' ? (
            <BrowseTab
              plugins={filteredRegistry}
              listMissing={listMissing}
              onRetry={fetchData}
              installedVersions={installedVersions}
              search={search}
              onSearchChange={setSearch}
              onInstall={handleInstallRequest}
              onInstallFromUrl={() => setInstallFromUrlOpen(true)}
              onInstallFromFile={() => setInstallFromFileOpen(true)}
              onShowReleaseNotes={setReleaseNotesPlugin}
              actionInProgress={actionInProgress}
              showBeta={showBeta}
              onShowBetaChange={setShowBeta}
            />
          ) : tab === 'installed' ? (
            <InstalledTab
              installed={installed}
              awaiting={awaiting}
              onInstallAwaiting={handleInstallAwaiting}
              onForgetAwaiting={handleForgetAwaiting}
              registry={registry}
              errors={pluginErrors}
              storage={storage}
              onClearSaved={handleClearSaved}
              onUninstall={handleUninstall}
              onToggle={handleToggle}
              actionInProgress={actionInProgress}
              // A plugin with a saved link updates from the link; one that
              // came from a file has only a newer file to offer.
              onUpdateExternal={(plugin) => (plugin.externalUrl ? setUpdatingExternal(plugin) : setUpdatingFromFile(plugin))}
              onShowReleaseNotes={setReleaseNotesPlugin}
            />
          ) : tab === 'updates' ? (
            <UpdatesTab
              listMissing={listMissing}
              onRetry={fetchData}
              registry={registry}
              updatable={updatable}
              betaUpgradable={betaUpgradable}
              betaDowngradable={betaDowngradable}
              onInstall={(id, version) => runAction(id, 'POST', { pluginId: id, version })}
              onShowReleaseNotes={setReleaseNotesPlugin}
              actionInProgress={actionInProgress}
            />
          ) : tab === 'developer' && advancedMode ? (
            <DeveloperTab onError={setActionError} />
          ) : null}
        </ModalBody>
      </ModalPanel>

      {/* Install confirmation modal */}
      {confirmPlugin && (
        <InstallConfirmModal
          plugin={confirmPlugin}
          onConfirm={handleInstallConfirm}
          onCancel={() => setConfirmPlugin(null)}
          actionInProgress={actionInProgress}
          includeBeta={showBeta}
        />
      )}

      {/* Install from URL modal */}
      {installFromUrlOpen && (
        <PluginTarballModal
          onClose={() => setInstallFromUrlOpen(false)}
          onDone={() => {
            fetchData();
            usePluginStore.getState().loadPlugins('editor');
          }}
        />
      )}

      {/* External plugin update modal */}
      {updatingExternal && (
        <PluginTarballModal
          plugin={updatingExternal}
          name={pluginName(updatingExternal, registry)}
          onClose={() => setUpdatingExternal(null)}
          onUseFile={() => {
            setUpdatingFromFile(updatingExternal);
            setUpdatingExternal(null);
          }}
          onDone={() => {
            fetchData();
            usePluginStore.getState().loadPlugins('editor');
          }}
        />
      )}

      {/* Install from file, and update from a newer file */}
      {(installFromFileOpen || updatingFromFile) && (
        <PluginFileModal
          plugin={updatingFromFile ?? undefined}
          name={updatingFromFile ? pluginName(updatingFromFile, registry) : undefined}
          onClose={() => {
            setInstallFromFileOpen(false);
            setUpdatingFromFile(null);
          }}
          onDone={() => {
            fetchData();
            usePluginStore.getState().loadPlugins('editor');
          }}
        />
      )}

      {/* Release notes modal */}
      {releaseNotesPlugin && (
        <PluginReleaseNotesModal
          plugin={releaseNotesPlugin}
          installedVersion={installedVersions.get(releaseNotesPlugin.id)}
          onClose={() => setReleaseNotesPlugin(null)}
        />
      )}
    </ModalFrame>
  );
}

// ---------------------------------------------------------------------------
// Browse Tab
// ---------------------------------------------------------------------------

function BrowseTab({
  plugins,
  listMissing,
  onRetry,
  installedVersions,
  search,
  onSearchChange,
  onInstall,
  onInstallFromUrl,
  onInstallFromFile,
  onShowReleaseNotes,
  actionInProgress,
  showBeta,
  onShowBetaChange,
}: {
  plugins: RegistryPlugin[];
  listMissing: boolean;
  onRetry: () => void;
  installedVersions: Map<string, string>;
  search: string;
  onSearchChange: (s: string) => void;
  onInstall: (plugin: RegistryPlugin) => void;
  onInstallFromUrl: () => void;
  onInstallFromFile: () => void;
  onShowReleaseNotes: (plugin: RegistryPlugin) => void;
  actionInProgress: string | null;
  showBeta: boolean;
  onShowBetaChange: (v: boolean) => void;
}) {
  const t = useTranslate('editor');
  const offer = useModuleOffer();
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          type="text"
          placeholder={t('settings.pluginStorePanel.browse.searchPlaceholder')}
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          className={`flex-1 ${MODAL_INPUT_CLASS}`}
        />
        <Button variant="secondary" size="sm" onClick={onInstallFromUrl}>
          {t('settings.pluginStorePanel.browse.installFromUrlButton')}
        </Button>
        <Button variant="secondary" size="sm" onClick={onInstallFromFile}>
          {t('settings.pluginStorePanel.browse.installFromFileButton')}
        </Button>
      </div>
      <label className="flex items-center gap-2 text-xs text-hs-text-muted cursor-pointer select-none">
        <input
          type="checkbox"
          checked={showBeta}
          onChange={(e) => onShowBetaChange(e.target.checked)}
          className={CHECKBOX_CLASS}
        />
        {t('settings.pluginStorePanel.beta.showToggleLabel')}
      </label>
      {listMissing ? (
        <ListUnreachable text={t('settings.pluginStorePanel.listUnreachable.browse')} onRetry={onRetry} />
      ) : plugins.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-10 text-hs-text-faint">
          <PackageSearch size={32} strokeWidth={1.5} className="opacity-30" />
          <p className="text-sm text-center">
            {search
              ? t('settings.pluginStorePanel.browse.noMatches')
              : t('settings.pluginStorePanel.browse.empty')}
          </p>
        </div>
      ) : (
        plugins.map((plugin) => {
          const latest = latestVersion(plugin, APP_VERSION, { includeBeta: showBeta });
          const isBeta = resolveChannel(plugin, latest) === 'beta';
          const repoUrl = resolveRepoUrl(plugin.repo);
          const installedVersion = installedVersions.get(plugin.id);
          const isInstalled = installedVersion !== undefined;
          // The beta toggle can change which version `latest` resolves to
          // independently of what's actually on disk (e.g. a beta is
          // installed, then the toggle is turned off and `latest` becomes
          // the stable release): name the real installed version so the
          // badge never implies the displayed version is what's installed.
          const installedVersionMismatch = isInstalled && installedVersion !== latest?.version;
          return (
            <div key={plugin.id} className="flex items-start gap-3 p-3 rounded-lg border border-hs-border-strong bg-hs-hover">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-hs-text-primary">{plugin.name}</span>
                  {plugin.verified && (
                    <span title={t('settings.pluginInstallPreview.verifiedTitle')}>
                      <CheckCircle className="w-3.5 h-3.5 text-hs-accent-hover" />
                    </span>
                  )}
                  {!plugin.verified && (
                    <span
                      className="flex shrink-0 items-center gap-1 px-1.5 py-0.5 rounded bg-hs-group-accent-4/10 border border-hs-group-accent-4/20"
                      title={t('settings.pluginStorePanel.community.tooltip')}
                    >
                      <Users className="w-3 h-3 text-hs-group-accent-4" />
                      <span className="text-[10px] text-hs-group-accent-4 font-medium">{t('settings.pluginStorePanel.community.label')}</span>
                    </span>
                  )}
                  {isBeta && <StatusPill tone="info" size="sm">{t('settings.pluginStorePanel.beta.badge')}</StatusPill>}
                  <span className="text-xs text-hs-text-faint">{latest?.version}</span>
                </div>
                <p className="text-xs text-hs-text-muted mt-0.5">{plugin.description}</p>
                <div className="flex items-center gap-2 mt-1.5">
                  <span className="text-[10px] text-hs-text-muted">{plugin.author}</span>
                  <span className="text-[10px] text-hs-text-faint">{plugin.category}</span>
                  {repoUrl && (
                    <a
                      href={repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t('settings.pluginStorePanel.repoLink.title')}
                      aria-label={t('settings.pluginStorePanel.repoLink.ariaLabel', { name: plugin.name })}
                      className="text-hs-text-muted hover:text-hs-accent-hover"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => onShowReleaseNotes(plugin)}
                    title={t('settings.pluginStorePanel.releaseNotes.buttonTitle')}
                    aria-label={t('settings.pluginStorePanel.releaseNotes.buttonAriaLabel', { name: plugin.name })}
                    className="text-hs-text-muted hover:text-hs-accent-hover"
                  >
                    <FileText className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div className="shrink-0">
                {isInstalled ? (
                  <span className="text-xs text-hs-success">
                    {installedVersionMismatch
                      ? t('settings.pluginStorePanel.browse.installedBadgeVersion', { version: installedVersion ?? '' })
                      : t('settings.pluginStorePanel.browse.installedBadge')}
                  </span>
                ) : !moduleOffered(offer, `plugin:${plugin.id}`) ? (
                  // Plugins this hub does not offer are listed and not installed.
                  // A plugin's module is named for the plugin; the hub has the last word either way.
                  <StatusPill tone="neutral" size="sm">{t('canvas.turnedOff')}</StatusPill>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={!latest || actionInProgress === plugin.id}
                    onClick={() => onInstall(plugin)}
                  >
                    {actionInProgress === plugin.id
                      ? t('settings.pluginStorePanel.browse.installingButton')
                      : t('settings.pluginStorePanel.browse.installButton')}
                  </Button>
                )}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Installed Tab
// ---------------------------------------------------------------------------

/**
 * What an installed plugin is called: the marketplace's name for it, else
 * the one in its own manifest (a plugin from a file or a link, or any plugin
 * while the marketplace list cannot be reached), and its id only when neither
 * can be read.
 */
function pluginName(plugin: InstalledPluginListing, registry: RegistryPlugin[]): string {
  return registry.find((r) => r.id === plugin.id)?.name ?? plugin.name ?? plugin.id;
}

/** Browse and Updates when the marketplace list could not be fetched. */
function ListUnreachable({ text, onRetry }: { text: string; onRetry: () => void }) {
  const t = useTranslate('editor');
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-hs-text-faint" data-testid="plugin-list-unreachable">
      <PackageSearch size={32} strokeWidth={1.5} className="opacity-30" />
      <p className="text-sm text-center max-w-sm">{text}</p>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        {t('settings.pluginStorePanel.listUnreachable.retry')}
      </Button>
    </div>
  );
}

/** The id an action on a waiting row is tracked under while it runs. */
function awaitingKey(row: AwaitingPlugin): string {
  return `awaiting:${row.moduleType}`;
}

type AwaitingInstallRoute =
  | { kind: 'registry'; plugin: RegistryPlugin; version: string }
  | { kind: 'link'; url: string }
  | { kind: 'file' };

/**
 * How a waiting plugin can come back. A backup from before plugins were
 * listed knows only the card's type, which for most plugins is also the
 * plugin's id, so that is tried against the plugin list too.
 */
function awaitingInstallRoute(row: AwaitingPlugin, registry: RegistryPlugin[]): AwaitingInstallRoute {
  if (row.source !== 'external') {
    const plugin = registry.find((r) => r.id === (row.id ?? row.moduleType));
    if (plugin) {
      const exact = row.version
        ? plugin.versions.find((v) => v.version === row.version && isVersionCompatible(v, APP_VERSION))
        : undefined;
      const pick = exact
        ?? latestVersion(plugin, APP_VERSION, { includeBeta: row.channel === 'beta' })
        ?? latestVersion(plugin, APP_VERSION, { includeBeta: true });
      if (pick) return { kind: 'registry', plugin, version: pick.version };
    }
  }
  if (row.externalUrl) return { kind: 'link', url: row.externalUrl };
  return { kind: 'file' };
}

function AwaitingPlugins({
  awaiting,
  registry,
  onInstall,
  onForget,
  actionInProgress,
}: {
  awaiting: AwaitingPlugin[];
  registry: RegistryPlugin[];
  onInstall: (row: AwaitingPlugin) => void;
  onForget: (row: AwaitingPlugin) => void;
  actionInProgress: string | null;
}) {
  const t = useTranslate('editor');
  const K = 'settings.pluginStorePanel.awaiting';
  return (
    <div className="rounded-lg border border-hs-warning/30 bg-hs-warning/10 p-3 space-y-2" data-testid="plugins-awaiting">
      <div>
        <p className="text-sm font-medium text-hs-text-primary">{t(`${K}.heading`)}</p>
        <FieldHint>{t(`${K}.help`)}</FieldHint>
      </div>
      {awaiting.map((row) => {
        const how = awaitingInstallRoute(row, registry);
        const name = row.name ?? (how.kind === 'registry' ? how.plugin.name : row.id ?? row.moduleType);
        const busy = actionInProgress === awaitingKey(row);
        return (
          <div key={row.moduleType} className="flex items-center gap-3" data-testid="plugins-awaiting-row">
            <div className="flex-1 min-w-0">
              <span className="text-sm text-hs-text-primary">{name}</span>
              {row.version && <span className="ml-2 text-xs text-hs-text-muted">v{row.version}</span>}
            </div>
            <Button variant="ghost" size="sm" onClick={() => onForget(row)} disabled={actionInProgress !== null}>
              {t(`${K}.notNeeded`)}
            </Button>
            <Button variant="primary" size="sm" onClick={() => onInstall(row)} disabled={actionInProgress !== null}>
              {busy
                ? t('settings.pluginStorePanel.browse.installingButton')
                : how.kind === 'registry' ? t('settings.pluginStorePanel.browse.installButton')
                : how.kind === 'link' ? t(`${K}.installFromLink`)
                : t('settings.pluginStorePanel.browse.installFromFileButton')}
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function InstalledTab({
  installed,
  awaiting,
  onInstallAwaiting,
  onForgetAwaiting,
  registry,
  errors,
  storage,
  onClearSaved,
  onUninstall,
  onToggle,
  actionInProgress,
  onUpdateExternal,
  onShowReleaseNotes,
}: {
  installed: InstalledPluginListing[];
  awaiting: AwaitingPlugin[];
  onInstallAwaiting: (row: AwaitingPlugin) => void;
  onForgetAwaiting: (row: AwaitingPlugin) => void;
  registry: RegistryPlugin[];
  errors: Map<string, PluginError>;
  storage: Record<string, PluginStorageUsage>;
  onClearSaved: (id: string) => void;
  onUninstall: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  actionInProgress: string | null;
  onUpdateExternal: (plugin: InstalledPluginListing) => void;
  onShowReleaseNotes: (plugin: RegistryPlugin) => void;
}) {
  const t = useTranslate('editor');
  const loadedPlugins = usePluginStore((s) => s.plugins);
  const locale = useFormattingLocale();
  const [settingsOpenFor, setSettingsOpenFor] = useState<string | null>(null);
  if (installed.length === 0 && awaiting.length === 0) {
    return <p className="text-sm text-hs-text-faint text-center py-8">{t('settings.pluginStorePanel.installed.empty')}</p>;
  }

  return (
    <div className="space-y-2">
      {awaiting.length > 0 && (
        <AwaitingPlugins
          awaiting={awaiting}
          registry={registry}
          onInstall={onInstallAwaiting}
          onForget={onForgetAwaiting}
          actionInProgress={actionInProgress}
        />
      )}
      {installed.map((plugin) => {
        const error = errors.get(plugin.id);
        // Plugin-level settings and secret declarations need the loaded
        // manifest (neither is in installed.json): absent for disabled or
        // broken plugins, which simply hides the settings affordance.
        const manifest = plugin.enabled
          ? [...loadedPlugins.values()].find((lp) => lp.manifest.id === plugin.id)?.manifest
          : undefined;
        const settingsSchema = manifest?.settingsSchema;
        // Settings and secrets render as ONE block: to the user they are a
        // single thing ("connect this plugin"), even though storage differs
        // (installed.json vs plugin-secrets).
        const declaredSecrets = manifest?.secrets ?? [];
        const hasSettings = Boolean(settingsSchema) || declaredSecrets.length > 0;
        const settingsOpen = settingsOpenFor === plugin.id;
        // Covers installs that predate this field or came in through a path
        // that doesn't set it (e.g. a record written before the beta channel
        // existed): fall back to resolving the matching registry entry/version.
        const matchingRegistryEntry = registry.find((r) => r.id === plugin.id);
        const repoUrl = resolveRepoUrl(matchingRegistryEntry?.repo);
        const matchingVersion = matchingRegistryEntry?.versions.find((v) => v.version === plugin.version);
        const isBeta = plugin.channel === 'beta'
          || (!!matchingRegistryEntry && resolveChannel(matchingRegistryEntry, matchingVersion) === 'beta');
        const name = pluginName(plugin, registry);
        return (
          <div key={plugin.id} className="rounded-lg border border-hs-border-strong bg-hs-hover">
          <div className="flex items-center gap-3 p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-hs-text-primary" title={plugin.id}>{name}</span>
                <span className="text-xs text-hs-text-muted">v{plugin.version}</span>
                {plugin.source === 'external' && (
                  <StatusPill tone="warning" size="sm">
                    {t('settings.pluginStorePanel.installed.externalBadge')}
                  </StatusPill>
                )}
                {isBeta && (
                  <StatusPill tone="info" size="sm">{t('settings.pluginStorePanel.beta.badge')}</StatusPill>
                )}
                {plugin.notOffered && (
                  <StatusPill tone="neutral" size="sm">{t('canvas.turnedOff')}</StatusPill>
                )}
              </div>
              {error && (
                <div className="flex items-center gap-1 mt-1">
                  <AlertTriangle className="w-3 h-3 text-hs-warning-ink" />
                  {/* The loader's own words are for the plugin's author: in the console and on hover. */}
                  <span className="text-xs text-hs-warning-ink" title={error.moduleType ? error.message : undefined}>
                    {!error.moduleType
                      ? error.message
                      : plugin.source === 'external'
                        ? t('settings.pluginStorePanel.installed.wontStartExternal')
                        : t('settings.pluginStorePanel.installed.wontStartMarketplace')}
                  </span>
                </div>
              )}
              {storage[plugin.id] && (
                <div className="flex flex-wrap items-center gap-x-2.5 mt-0.5 text-xs text-hs-text-muted">
                  <span>{t('settings.pluginStorePanel.installed.savedData.line', { amount: savedAmount(storage[plugin.id], t, locale) })}</span>
                  <button
                    type="button"
                    onClick={() => onClearSaved(plugin.id)}
                    disabled={actionInProgress === plugin.id}
                    aria-label={t('settings.pluginStorePanel.installed.savedData.clearAriaLabel', { name })}
                    className="text-hs-accent-hover hover:underline disabled:opacity-50"
                  >
                    {t('settings.pluginStorePanel.installed.savedData.clear')}
                  </button>
                </div>
              )}
            </div>
            {repoUrl && (
              <a
                href={repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('settings.pluginStorePanel.repoLink.title')}
                aria-label={t('settings.pluginStorePanel.repoLink.ariaLabel', { name })}
                className="p-1 text-hs-text-muted hover:text-hs-accent-hover"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}
            {matchingRegistryEntry && (
              <button
                type="button"
                onClick={() => onShowReleaseNotes(matchingRegistryEntry)}
                title={t('settings.pluginStorePanel.releaseNotes.buttonTitle')}
                aria-label={t('settings.pluginStorePanel.releaseNotes.buttonAriaLabel', { name })}
                className="p-1 text-hs-text-muted hover:text-hs-accent-hover"
              >
                <FileText className="w-4 h-4" />
              </button>
            )}
            {hasSettings && (
              <button
                type="button"
                onClick={() => setSettingsOpenFor(settingsOpen ? null : plugin.id)}
                className={`p-1 ${settingsOpen ? 'text-hs-accent-hover' : 'text-hs-text-muted hover:text-hs-text-body'}`}
                title={t('settings.pluginSettings.toggleTitle')}
                aria-label={t('settings.pluginSettings.toggleAriaLabel', { name })}
                aria-expanded={settingsOpen}
              >
                <Settings2 className="w-4 h-4" />
              </button>
            )}
            {plugin.source === 'external' && (
              <button
                type="button"
                onClick={() => onUpdateExternal(plugin)}
                disabled={actionInProgress === plugin.id}
                className="p-1 text-hs-text-muted hover:text-hs-accent-hover"
                title={t(plugin.externalUrl
                  ? 'settings.pluginStorePanel.installed.checkUpdateTitle'
                  : 'settings.pluginStorePanel.installed.uploadNewerTitle')}
                aria-label={t(plugin.externalUrl
                  ? 'settings.pluginStorePanel.installed.checkUpdateAriaLabel'
                  : 'settings.pluginStorePanel.installed.uploadNewerAriaLabel', { name })}
              >
                {plugin.externalUrl ? <Download className="w-4 h-4" /> : <Upload className="w-4 h-4" />}
              </button>
            )}
            {/* A plugin this hub does not offer has no switch: turning it on would do nothing. */}
            {!plugin.notOffered && <button
              type="button"
              onClick={() => onToggle(plugin.id, !plugin.enabled)}
              disabled={actionInProgress === plugin.id}
              className="p-1 text-hs-text-muted hover:text-hs-text-body"
              title={plugin.enabled
                ? t('settings.pluginStorePanel.installed.disableTitle')
                : t('settings.pluginStorePanel.installed.enableTitle')}
              aria-label={plugin.enabled
                ? t('settings.pluginStorePanel.installed.disableAriaLabel', { name })
                : t('settings.pluginStorePanel.installed.enableAriaLabel', { name })}
            >
              {plugin.enabled ? (
                <ToggleRight className="w-5 h-5 text-hs-success" />
              ) : (
                <ToggleLeft className="w-5 h-5 text-hs-text-faint" />
              )}
            </button>}
            <button
              type="button"
              onClick={() => onUninstall(plugin.id)}
              disabled={actionInProgress === plugin.id}
              className="p-1 text-hs-text-muted hover:text-hs-danger"
              title={t('settings.pluginStorePanel.installed.uninstallTitle')}
              aria-label={t('settings.pluginStorePanel.installed.uninstallAriaLabel', { name })}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
          {hasSettings && settingsOpen && (
            <div className="px-3 pb-3 pt-1 border-t border-hs-border-strong/50 space-y-4">
              {settingsSchema && (
                <PluginSettingsSection pluginId={plugin.id} schema={settingsSchema} />
              )}
              {declaredSecrets.length > 0 && (
                <PluginSecretsSection pluginId={plugin.id} secrets={declaredSecrets} />
              )}
            </div>
          )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Updates Tab
// ---------------------------------------------------------------------------

/**
 * Text trigger for the release-notes modal, used by every Updates row. The
 * three row kinds render it side by side, so the accessible name carries the
 * plugin name: "Release notes" alone would name them all identically.
 */
function ReleaseNotesButton({
  plugin,
  onShow,
}: {
  plugin: RegistryPlugin;
  onShow: (plugin: RegistryPlugin) => void;
}) {
  const t = useTranslate('editor');
  return (
    <button
      type="button"
      onClick={() => onShow(plugin)}
      aria-label={t('settings.pluginStorePanel.releaseNotes.buttonAriaLabel', { name: plugin.name })}
      className="block text-[11px] text-hs-accent-hover hover:underline mt-0.5"
    >
      {t('settings.pluginStorePanel.releaseNotes.buttonTitle')}
    </button>
  );
}

function UpdatesTab({
  listMissing,
  onRetry,
  registry,
  updatable,
  betaUpgradable,
  betaDowngradable,
  onInstall,
  onShowReleaseNotes,
  actionInProgress,
}: {
  listMissing: boolean;
  onRetry: () => void;
  registry: RegistryPlugin[];
  updatable: InstalledPlugin[];
  betaUpgradable: InstalledPlugin[];
  betaDowngradable: InstalledPlugin[];
  onInstall: (id: string, version: string) => void;
  onShowReleaseNotes: (plugin: RegistryPlugin) => void;
  actionInProgress: string | null;
}) {
  const t = useTranslate('editor');
  if (listMissing) {
    return <ListUnreachable text={t('settings.pluginStorePanel.listUnreachable.updates')} onRetry={onRetry} />;
  }
  if (updatable.length === 0 && betaUpgradable.length === 0 && betaDowngradable.length === 0) {
    return <p className="text-sm text-hs-text-faint text-center py-8">{t('settings.pluginStorePanel.updates.allUpToDate')}</p>;
  }

  const rowProps = { onInstall, onShowReleaseNotes, actionInProgress };
  const regOf = (plugin: InstalledPlugin) => registry.find((r) => r.id === plugin.id);

  return (
    <div className="space-y-2">
      {updatable.map((plugin) => {
        const reg = regOf(plugin);
        const latest = reg ? latestVersion(reg, APP_VERSION, { includeBeta: plugin.channel === 'beta' }) : null;
        return (
          <UpdateRow
            key={plugin.id}
            plugin={plugin}
            reg={reg}
            target={latest}
            showBetaBadge={!!reg && resolveChannel(reg, latest) === 'beta'}
            hint={latest?.changelog}
            busyLabel={t('settings.pluginStorePanel.updates.updatingButton')}
            actionLabel={t('settings.pluginStorePanel.updates.updateButton')}
            {...rowProps}
          />
        );
      })}
      {betaUpgradable.map((plugin) => {
        const reg = regOf(plugin);
        const latest = reg ? latestVersion(reg, APP_VERSION, { includeBeta: true }) : null;
        return (
          <UpdateRow
            key={`beta-${plugin.id}`}
            plugin={plugin}
            reg={reg}
            target={latest}
            showBetaBadge
            hint={latest?.changelog}
            busyLabel={t('settings.pluginStorePanel.updates.tryingBetaButton')}
            actionLabel={t('settings.pluginStorePanel.updates.tryBetaButton', { version: latest?.version ?? '' })}
            {...rowProps}
          />
        );
      })}
      {betaDowngradable.map((plugin) => {
        const reg = regOf(plugin);
        const stable = reg ? latestVersion(reg, APP_VERSION, { includeBeta: false }) : null;
        return (
          <UpdateRow
            key={`stable-${plugin.id}`}
            plugin={plugin}
            reg={reg}
            target={stable}
            showBetaBadge
            hint={t('settings.pluginStorePanel.updates.backToStableHint')}
            busyLabel={t('settings.pluginStorePanel.updates.updatingButton')}
            actionLabel={t('settings.pluginStorePanel.updates.backToStableButton', { version: stable?.version ?? '' })}
            {...rowProps}
          />
        );
      })}
    </div>
  );
}

/**
 * One line of the Updates tab: the plugin, the version it is on and the one
 * `target` offers, a hint under them (the release's changelog, or why the
 * move is offered), and the button that installs it.
 */
function UpdateRow({
  plugin,
  reg,
  target,
  showBetaBadge,
  hint,
  busyLabel,
  actionLabel,
  onInstall,
  onShowReleaseNotes,
  actionInProgress,
}: {
  plugin: InstalledPlugin;
  reg: RegistryPlugin | undefined;
  target: RegistryPluginVersion | null;
  showBetaBadge: boolean;
  hint: string | undefined;
  busyLabel: string;
  actionLabel: string;
  onInstall: (id: string, version: string) => void;
  onShowReleaseNotes: (plugin: RegistryPlugin) => void;
  actionInProgress: string | null;
}) {
  const t = useTranslate('editor');
  const busy = actionInProgress === plugin.id;
  return (
    <div className="flex items-center gap-3 p-3 rounded-lg border border-hs-border-strong bg-hs-hover">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-hs-text-primary">{pluginName(plugin, reg ? [reg] : [])}</span>
          {showBetaBadge && <StatusPill tone="info" size="sm">{t('settings.pluginStorePanel.beta.badge')}</StatusPill>}
          <span className="text-xs text-hs-text-faint">
            v{plugin.version} → v{target?.version}
          </span>
        </div>
        {hint && <FieldHint className="mt-0.5">{hint}</FieldHint>}
        {reg && <ReleaseNotesButton plugin={reg} onShow={onShowReleaseNotes} />}
      </div>
      <Button
        variant="secondary"
        size="sm"
        disabled={!target || busy}
        onClick={() => target && onInstall(plugin.id, target.version)}
      >
        {busy ? busyLabel : actionLabel}
      </Button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Developer Tab: load plugins from local dev server
// ---------------------------------------------------------------------------

function DeveloperTab({ onError }: { onError: (msg: string) => void }) {
  const t = useTranslate('editor');
  const [devUrl, setDevUrl] = useState('');
  const [devLoading, setDevLoading] = useState(false);
  const [devPlugins, setDevPlugins] = useState<Map<string, DevPlugin>>(new Map());

  // Lazy-import to avoid pulling plugin-loader into the server bundle
  const refreshDevPlugins = useCallback(async () => {
    const { listDevPlugins } = await import('@/lib/plugin-loader');
    setDevPlugins(new Map(listDevPlugins()));
  }, []);

  useEffect(() => { refreshDevPlugins(); }, [refreshDevPlugins]);

  const handleLoad = async () => {
    if (!devUrl.trim()) return;
    setDevLoading(true);
    try {
      const { loadDevPlugin, startDevPolling } = await import('@/lib/plugin-loader');
      await loadDevPlugin(devUrl.trim());
      // Start polling for changes
      const { listDevPlugins } = await import('@/lib/plugin-loader');
      const plugins = listDevPlugins();
      // Find the plugin we just loaded (most recent with matching URL)
      for (const [id, dev] of plugins) {
        if (dev.url === devUrl.trim().replace(/\/+$/, '')) {
          startDevPolling(id);
          break;
        }
      }
      setDevUrl('');
      await refreshDevPlugins();
    } catch (err) {
      onError(err instanceof Error ? err.message : t('settings.pluginStorePanel.developer.loadFailed'));
    } finally {
      setDevLoading(false);
    }
  };

  const handleUnload = async (pluginId: string) => {
    const { unloadDevPlugin, stopDevPolling } = await import('@/lib/plugin-loader');
    stopDevPolling(pluginId);
    unloadDevPlugin(pluginId);
    // Reload all plugins so any installed plugin that was overridden gets restored
    usePluginStore.getState().loadPlugins('editor');
    await refreshDevPlugins();
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-xs font-medium text-hs-text-secondary mb-1.5">
          {t('settings.pluginStorePanel.developer.loadFromUrlLabel')}
        </label>
        <FieldHint className="mb-2">
          {t('settings.pluginStorePanel.developer.loadFromUrlHelp')}
        </FieldHint>
        <div className="flex gap-2">
          <input
            type="text"
            value={devUrl}
            onChange={(e) => setDevUrl(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleLoad()}
            placeholder="http://localhost:5173"
            className={`flex-1 ${MODAL_INPUT_CLASS}`}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={!devUrl.trim() || devLoading}
            onClick={handleLoad}
          >
            {devLoading
              ? <Spinner />
              : t('settings.pluginStorePanel.developer.loadButton')}
          </Button>
        </div>
      </div>

      {devPlugins.size > 0 && (
        <div>
          <h3 className="text-xs font-medium text-hs-text-secondary mb-2">
            {t('settings.pluginStorePanel.developer.devPluginsHeading')}
          </h3>
          <div className="space-y-2">
            {[...devPlugins].map(([id, dev]) => (
              <div key={id} className="flex items-center gap-3 p-3 rounded-lg border border-hs-warning/30 bg-hs-warning/10">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Code2 className="w-3.5 h-3.5 text-hs-warning-ink" />
                    <span className="text-sm font-medium text-hs-text-primary">{dev.manifest.name}</span>
                    <StatusPill tone="warning" size="sm">
                      {t('settings.pluginStorePanel.developer.devBadge')}
                    </StatusPill>
                    <span className="text-xs text-hs-text-faint">v{dev.manifest.version}</span>
                  </div>
                  <p className="text-[11px] text-hs-text-faint mt-0.5 truncate">{dev.url}</p>
                </div>
                <IconButton
                  size="md"
                  onClick={() => handleUnload(id)}
                  title={t('settings.pluginStorePanel.developer.unloadTitle')}
                  label={t('settings.pluginStorePanel.developer.unloadAriaLabel', { name: dev.manifest.name })}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="border-t border-hs-border pt-3">
        <h3 className="text-xs font-medium text-hs-text-secondary mb-1">
          {t('settings.pluginStorePanel.developer.tipsHeading')}
        </h3>
        <ul className="text-[11px] text-hs-text-muted space-y-1 list-disc list-inside">
          <li>{t('settings.pluginStorePanel.developer.tips.localStorage')}</li>
          <li>{t('settings.pluginStorePanel.developer.tips.autoReload')}</li>
          <li>
            {t('settings.pluginStorePanel.developer.tips.sourcemapsPart1')}
            <code className="text-hs-text-muted">sourcemap: true</code>
            {t('settings.pluginStorePanel.developer.tips.sourcemapsPart2')}
          </li>
          <li>{t('settings.pluginStorePanel.developer.tips.devOverrides')}</li>
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Install Confirmation Modal
// ---------------------------------------------------------------------------

function InstallConfirmModal({
  plugin,
  onConfirm,
  onCancel,
  actionInProgress,
  includeBeta,
}: {
  plugin: RegistryPlugin;
  onConfirm: (id: string, version: string) => void;
  onCancel: () => void;
  actionInProgress: string | null;
  includeBeta: boolean;
}) {
  const t = useTranslate('editor');
  const latest = latestVersion(plugin, APP_VERSION, { includeBeta });
  const isBeta = resolveChannel(plugin, latest) === 'beta';
  const [manifestPermissions, setManifestPermissions] = useState<PluginPermission[]>(plugin.permissions ?? []);
  const [manifestSecrets, setManifestSecrets] = useState<PluginSecretDeclaration[]>([]);
  const [requiresConnection, setRequiresConnection] = useState(false);

  // Fetch the actual manifest to get secrets declarations (not available in registry metadata)
  useEffect(() => {
    let cancelled = false;
    async function fetchManifestDetails() {
      try {
        // Try to fetch the manifest if the plugin is already installed (has files on disk)
        const res = await editorFetch(`/api/plugins/manifest/${plugin.id}`);
        if (!res.ok || cancelled) return;
        const manifest = await res.json();
        if (cancelled) return;
        if (manifest.permissions?.length) setManifestPermissions(manifest.permissions);
        if (manifest.secrets?.length) setManifestSecrets(manifest.secrets);
        if (manifest.auth) setRequiresConnection(true);
      } catch {
        // Plugin not installed yet: registry permissions are the best we have
      }
    }
    fetchManifestDetails();
    return () => { cancelled = true; };
  }, [plugin.id]);

  const isWorking = actionInProgress === plugin.id;

  return (
    <ModalFrame
      labelledBy="plugin-install-confirm-title"
      onClose={onCancel}
      closable={!isWorking}
      backdropClassName="bg-black/50"
      className="w-full max-w-md"
    >
      <ModalPanel>
        <ModalHeader
          titleId="plugin-install-confirm-title"
          title={t('settings.pluginStorePanel.installConfirm.heading')}
          subtitle={isBeta ? <StatusPill tone="info" size="sm">{t('settings.pluginStorePanel.beta.badge')}</StatusPill> : undefined}
          onClose={onCancel}
          closable={!isWorking}
        />

        <ModalBody>
          <PluginInstallPreview
            name={plugin.name}
            description={plugin.description}
            author={plugin.author}
            version={latest?.version ?? '?'}
            license={plugin.license}
            repo={plugin.repo}
            verified={plugin.verified}
            permissions={manifestPermissions}
            secrets={manifestSecrets}
            requiresConnection={requiresConnection}
          />

          {isBeta && (
            <Notice tone="warning" icon={AlertTriangle} className="mt-3">
              {t('settings.pluginStorePanel.beta.installWarning')}
            </Notice>
          )}
        </ModalBody>

        <ModalFooter
          onCancel={onCancel}
          cancelDisabled={isWorking}
          primary={{
            label: isWorking
              ? t('settings.pluginStorePanel.browse.installingButton')
              : t('settings.pluginStorePanel.browse.installButton'),
            disabled: !latest || isWorking,
            onClick: () => { if (latest) onConfirm(plugin.id, latest.version); },
          }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}
