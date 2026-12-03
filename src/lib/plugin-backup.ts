/**
 * The plugins in a backup, as the browser reads them: which ones a saved
 * bundle lists without their files, and how much room they take, for the
 * backup page. No server imports (`backup-plugins.ts` is the hub's half).
 */
import type { EditorFetchInit } from './editor-fetch';

type FetchFn = (url: string, options?: EditorFetchInit) => Promise<Response>;

/** Past this the backup page says how much the plugins add; under it, it is not worth a line. */
export const PLUGIN_BACKUP_NOTE_BYTES = 10 * 1024 * 1024;

/**
 * The names of the plugins a bundle lists without their files: the ones
 * that did not fit, or could not be read. After a restore they would have
 * to be installed again, so every surface that saves a backup says so.
 */
export function pluginsLeftOut(bundle: unknown): string[] {
  const list = (bundle as { plugins?: { plugins?: unknown } } | null)?.plugins?.plugins;
  if (!Array.isArray(list)) return [];
  return (list as { name?: unknown; id?: unknown; archive?: unknown }[])
    .filter((plugin) => plugin && typeof plugin === 'object' && !plugin.archive)
    .map((plugin) => (typeof plugin.name === 'string' && plugin.name ? plugin.name : String(plugin.id ?? '')))
    .filter(Boolean);
}

/** Count and size of the installed plugins; null when the hub could not say. */
export async function fetchPluginBackupSummary(fetchFn: FetchFn): Promise<{ count: number; bytes: number } | null> {
  try {
    const res = await fetchFn('/api/backup/plugins');
    if (!res.ok) return null;
    const summary = (await res.json()) as { count?: unknown; bytes?: unknown } | null;
    return summary && typeof summary.count === 'number' && typeof summary.bytes === 'number'
      ? { count: summary.count, bytes: summary.bytes }
      : null;
  } catch {
    return null;
  }
}
