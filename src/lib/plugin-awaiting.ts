import type { AwaitingPlugin } from '@/types/plugins';

/**
 * The `awaiting` list of an `/api/plugins/installed` answer as the store
 * keeps it: module type ("plugin:<type>") to the plugin's name, '' when the
 * backup did not know it.
 */
export function awaitingPluginNames(awaiting: unknown): Map<string, string> {
  const names = new Map<string, string>();
  if (!Array.isArray(awaiting)) return names;
  for (const row of awaiting as Partial<AwaitingPlugin>[]) {
    if (typeof row?.moduleType !== 'string' || !row.moduleType) continue;
    names.set(`plugin:${row.moduleType}`, typeof row.name === 'string' ? row.name : '');
  }
  return names;
}
