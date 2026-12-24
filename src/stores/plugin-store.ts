import { create } from 'zustand';
import type { ComponentType } from 'react';
import type { PluginManifest, LoadedPlugin, PluginError, PluginConfigSectionProps, StateProviderProps, SearchStateKeys } from '@/types/plugins';
import type { PluginSurface } from '@/lib/plugin-loader';
import { setListedPluginNames, unregisterModule } from '@/lib/module-registry';
import { deregisterFetchKey } from '@/lib/fetch-keys';
import { sharedStateStore } from '@/lib/shared-state-store';
import { pluginStatePrefix } from '@/lib/plugin-state-keys';
import { providerHealthStore } from '@/lib/provider-health-store';
import type { ModuleType } from '@/types/config';
import { logger } from '@/lib/logger';
import { awaitingPluginNames, pluginListingNames, switchedOffPluginTypes } from '@/lib/plugin-awaiting';

const log = logger('plugin-store');

interface PluginState {
  /** True while a load pass is running (the first one and every reload after) */
  loading: boolean;
  /**
   * True once any load pass has finished, successfully or not.
   *
   * `loading` alone cannot tell "the tab has no plugins yet" from "the plugin
   * set is being swapped": both are true during a reload. Surfaces that blank
   * themselves while plugins load need the first meaning only, blanking on a
   * reload tears down whatever the user was doing to trigger it.
   */
  hasLoaded: boolean;
  /** Loaded plugins keyed by moduleType (e.g. "plugin:weather-radar") */
  plugins: Map<string, LoadedPlugin>;
  /** Load failures keyed by pluginId */
  errors: Map<string, PluginError>;
  /**
   * Plugin-level settings keyed by lowercased pluginId. Refreshed wholesale
   * on every loadAllPlugins pass from the `/api/plugins/installed` payload,
   * and replaced WITHOUT a reload on settings-only changes (editor save in
   * PluginSettingsSection, display poll diff in useLiveConfig): settings
   * are deliberately excluded from the pluginHash so a save never remounts
   * plugins. Read by `__HS_SDK__.getPluginSettings` and PluginServiceLayer.
   */
  pluginSettings: Map<string, Record<string, unknown>>;
  /**
   * Plugins a restored backup expected that the hub does not hold, keyed by
   * module type ("plugin:weather-radar"), with the plugin's name when the
   * backup knew it ('' otherwise). The empty card on a screen reads its name
   * here. From the same `/api/plugins/installed` payload as the settings.
   */
  awaitingPlugins: Map<string, string>;
  /**
   * Module types of installed plugins that are switched off, so their empty
   * cards say so instead of asking for the plugin again. From the same
   * payload as `awaitingPlugins`.
   */
  switchedOffPlugins: Set<string>;

  /**
   * Fetch installed plugins → load bundles → register in module registry.
   * `surface` names the page mounting the load: the loader must not guess
   * it from the URL. The editor gets dev overrides + config migrations; its
   * Preview window gets the dev overrides only.
   * Resolves false when the reload was a no-op (installed-list fetch
   * failed) so hash-driven callers keep their old hash and retry.
   */
  loadPlugins: (surface: PluginSurface) => Promise<boolean>;
  /**
   * The `pluginHash` of the installed list these plugins were loaded from, or
   * null before the first load that got one. What a wall compares the hub's
   * list with, so a change made while it was still loading is not missed.
   */
  loadedPluginHash: string | null;
  /** Register a single loaded plugin into reactive state */
  registerPlugin: (
    moduleType: string,
    component: ComponentType<Record<string, unknown>>,
    manifest: PluginManifest,
    configSection?: ComponentType<PluginConfigSectionProps>,
    stateProvider?: ComponentType<StateProviderProps>,
    searchStateKeys?: SearchStateKeys,
  ) => void;
  /** Replace the plugin-settings map (loadAllPlugins pass or settings-only update) */
  setPluginSettingsMap: (settings: Map<string, Record<string, unknown>>) => void;
  /**
   * Refresh `awaitingPlugins` and `switchedOffPlugins` from an
   * `/api/plugins/installed` answer, keeping each old value when it did not change.
   */
  setUnloadedPlugins: (installed: { awaiting?: unknown; plugins?: unknown }) => void;
  /** Remove a plugin from reactive state and module registry */
  unregisterPlugin: (moduleType: string) => void;
  /**
   * Clear all plugins from reactive state and module registry.
   * `preserveSharedState` keeps published shared-state keys alive: used by
   * the reload path so modules conditioned on a re-registered plugin's keys
   * don't blink out while its producer remounts. The reload path is then
   * responsible for clearing keys of plugins that are actually gone.
   */
  clearPlugins: (opts?: { preserveSharedState?: boolean }) => void;
  /** Record a load error for a plugin */
  setError: (pluginId: string, error: PluginError) => void;
}

/**
 * The plugin-level settings behind a module type, or undefined for a built-in
 * module or a plugin that has not loaded. The same object until they change.
 */
export function usePluginSettingsFor(moduleType: string): Record<string, unknown> | undefined {
  return usePluginStore((s) => {
    const id = s.plugins.get(moduleType)?.manifest.id;
    return id === undefined ? undefined : s.pluginSettings.get(id.toLowerCase());
  });
}

/** Re-entrancy guard: deduplicate concurrent loadPlugins calls */
let loadPromise: Promise<boolean> | null = null;
let reloadPending = false;

export const usePluginStore = create<PluginState>((set, get) => ({
  loading: true,
  hasLoaded: false,
  plugins: new Map(),
  errors: new Map(),
  pluginSettings: new Map(),
  loadedPluginHash: null,
  awaitingPlugins: new Map(),
  switchedOffPlugins: new Set(),

  loadPlugins: async (surface) => {
    // If already loading, mark a reload pending and return the existing
    // promise. A tab only ever mounts one surface, so the in-flight load's
    // surface matches the new request's.
    if (loadPromise) {
      reloadPending = true;
      return loadPromise;
    }
    set({ loading: true });
    loadPromise = (async () => {
      try {
        const { loadAllPlugins } = await import('@/lib/plugin-loader');
        let ok = await loadAllPlugins({ surface });
        // If a reload was requested during the load, run again to pick up
        // changes: the LAST run's outcome is what callers care about.
        if (reloadPending) {
          reloadPending = false;
          ok = await loadAllPlugins({ surface });
        }
        return ok;
      } catch (err) {
        log.error('Failed to load plugins:', err);
        return false;
      } finally {
        set({ loading: false, hasLoaded: true });
        loadPromise = null;
      }
    })();
    return loadPromise;
  },

  registerPlugin: (moduleType, component, manifest, configSection, stateProvider, searchStateKeys) => {
    set((state) => {
      const plugins = new Map(state.plugins);
      plugins.set(moduleType, { component, manifest, configSection, stateProvider, searchStateKeys });
      const errors = new Map(state.errors);
      errors.delete(manifest.id);
      return { plugins, errors };
    });
  },

  setPluginSettingsMap: (settings) => {
    set({ pluginSettings: settings });
  },

  setUnloadedPlugins: (installed) => {
    // Read by resolveModuleLabel, so a card whose plugin did not load keeps its name.
    setListedPluginNames(pluginListingNames(installed));
    const awaiting = awaitingPluginNames(installed.awaiting);
    const switchedOff = switchedOffPluginTypes(installed.plugins);
    const { awaitingPlugins, switchedOffPlugins } = get();
    const sameAwaiting = awaitingPlugins.size === awaiting.size && [...awaiting].every(([type, name]) => awaitingPlugins.get(type) === name);
    const sameSwitchedOff = switchedOffPlugins.size === switchedOff.size && [...switchedOff].every((type) => switchedOffPlugins.has(type));
    if (sameAwaiting && sameSwitchedOff) return;
    set({
      awaitingPlugins: sameAwaiting ? awaitingPlugins : awaiting,
      switchedOffPlugins: sameSwitchedOff ? switchedOffPlugins : switchedOff,
    });
  },

  unregisterPlugin: (moduleType) => {
    // Purge the plugin's shared-state keys so conditions on them go back to
    // "unknown" instead of holding a dead producer's last value.
    const manifest = get().plugins.get(moduleType)?.manifest;
    if (manifest) {
      sharedStateStore.clearKeysByPrefix(pluginStatePrefix(manifest.id));
      // Health entries have no TTL and no eviction, and the only thing that
      // clears one is an `{ok:true}` report from the plugin, which an
      // uninstalled plugin can never send. Uninstalling during an outage left
      // "service unreachable" next to those conditions permanently.
      providerHealthStore.clear(manifest.id);
    }
    unregisterModule(moduleType as ModuleType);
    set((state) => {
      const plugins = new Map(state.plugins);
      plugins.delete(moduleType);
      return { plugins };
    });
  },

  clearPlugins: (opts) => {
    const { plugins } = get();
    for (const [moduleType, entry] of plugins) {
      if (!opts?.preserveSharedState) {
        sharedStateStore.clearKeysByPrefix(pluginStatePrefix(entry.manifest.id));
        // Same reasoning as unregisterPlugin: nothing else ever evicts these.
        providerHealthStore.clear(entry.manifest.id);
      }
      unregisterModule(moduleType as ModuleType);
      deregisterFetchKey(moduleType);
    }
    set({ plugins: new Map(), errors: new Map() });
  },

  setError: (pluginId, error) => {
    set((state) => {
      const errors = new Map(state.errors);
      errors.set(pluginId, error);
      return { errors };
    });
  },
}));
