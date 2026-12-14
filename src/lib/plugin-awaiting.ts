import type { AwaitingPlugin, InstalledPlugin, InstalledPluginListing } from '@/types/plugins';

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

/**
 * Every plugin name an `/api/plugins/installed` answer knows, by module type
 * ("plugin:<type>"): the installed plugins' own (read from their manifests,
 * so a plugin that will not start or is switched off still has one) and the
 * awaiting ones a backup named. Lets the editor call a card whose plugin is
 * not loaded by its name rather than its type.
 */
export function pluginListingNames(installed: { awaiting?: unknown; plugins?: unknown }): Map<string, string> {
  const names = new Map<string, string>();
  for (const [type, name] of awaitingPluginNames(installed.awaiting)) if (name) names.set(type, name);
  if (Array.isArray(installed.plugins)) {
    for (const plugin of installed.plugins as Partial<InstalledPluginListing>[]) {
      if (typeof plugin?.moduleType === 'string' && plugin.moduleType && typeof plugin.name === 'string' && plugin.name) {
        names.set(`plugin:${plugin.moduleType}`, plugin.name);
      }
    }
  }
  return names;
}

/**
 * The module types ("plugin:<type>") of the installed plugins that are
 * switched off, from the `plugins` list of the same answer. Their cards stay
 * on the screens with nothing to draw them.
 */
export function switchedOffPluginTypes(plugins: unknown): Set<string> {
  const types = new Set<string>();
  if (!Array.isArray(plugins)) return types;
  for (const plugin of plugins as Partial<InstalledPlugin>[]) {
    if (plugin?.enabled === false && typeof plugin.moduleType === 'string' && plugin.moduleType) types.add(`plugin:${plugin.moduleType}`);
  }
  return types;
}
