'use client';

import { useUpdateBadgesStore } from '@/stores/update-badges-store';
import { usePolledFetch } from '@/hooks/usePolledFetch';
import { editorFetch } from '@/lib/editor-fetch';
import { pluginsWithUpdate } from '@/lib/plugin-versions';
import type { InstalledPluginListing, PluginRegistry } from '@/types/plugins';

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION;

/**
 * Counts the installed plugins that have a newer version, when the editor
 * opens and once an hour after, for the badge on the Plugins button. The badge
 * always shows: "Notify me when an update is available" is only for the
 * pop-up notice. Renders nothing.
 */
export default function UpdateBadgeWatcher() {
  const setPluginUpdates = useUpdateBadgesStore((s) => s.setPluginUpdates);

  usePolledFetch(
    async (isMounted) => {
      try {
        const [regRes, instRes] = await Promise.all([
          editorFetch('/api/plugins/registry'),
          editorFetch('/api/plugins/installed'),
        ]);
        // A list that could not be read says nothing either way: keep the
        // count that is showing.
        if (!regRes.ok || !instRes.ok) return;
        const registry = ((await regRes.json()) as PluginRegistry).plugins ?? [];
        const installed: InstalledPluginListing[] = (await instRes.json()).plugins ?? [];
        if (isMounted()) setPluginUpdates(pluginsWithUpdate(installed, registry, APP_VERSION).length);
      } catch {
        // Not critical
      }
    },
    [setPluginUpdates],
    { intervalMs: 3_600_000, pauseWhenHidden: true },
  );

  return null;
}
