import { create } from 'zustand';

interface UpdateBadgesState {
  /** The Home Screens version waiting to be installed ("1.18.0"), or null. */
  hubUpdateVersion: string | null;
  /** How many installed plugins have a newer version. */
  pluginUpdates: number;
  setHubUpdateVersion: (version: string | null) => void;
  setPluginUpdates: (count: number) => void;
}

/**
 * What the editor's update badges show: the count on the toolbar's Plugins
 * and Settings buttons and on the System row of the Settings sidebar.
 *
 * A store, not a hook per badge, so one check feeds every badge. The update
 * toast (hub) and `UpdateBadgeWatcher` (plugins) fill it from the editor
 * layout, and the plugin window writes its own count the moment an update is
 * installed, so the button never lags the Updates tab.
 */
export const useUpdateBadgesStore = create<UpdateBadgesState>((set) => ({
  hubUpdateVersion: null,
  pluginUpdates: 0,
  setHubUpdateVersion: (hubUpdateVersion) => set({ hubUpdateVersion }),
  setPluginUpdates: (pluginUpdates) => set({ pluginUpdates }),
}));
