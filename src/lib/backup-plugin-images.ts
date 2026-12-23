import { isRecord } from './member-references/contract';
import { PLUGIN_ID_PATTERN } from './plugin-id';
import { IMAGE_HASH_RE, imagesProblem, type StoredPluginImage } from './plugin-storage-rules';

/**
 * The pictures plugins saved, in a backup made with pictures: one zip entry
 * each, beside the library's `pictures/`, named by plugin and content. Which
 * key holds which picture is in the bundle's `pluginStorage` section.
 */

export const PLUGIN_IMAGES_PREFIX = 'plugin-images/';

export interface PluginImageRef {
  pluginId: string;
  hash: string;
}

/** The picture files a bundle's section names, each once, with their sizes. */
export function pluginImagesInBundle(bundle: unknown): Array<PluginImageRef & { bytes: number }> {
  const section = isRecord(bundle) ? bundle.pluginStorage : undefined;
  if (!isRecord(section) || !isRecord(section.plugins)) return [];
  return Object.entries(section.plugins).flatMap(([pluginId, saved]) => {
    if (!PLUGIN_ID_PATTERN.test(pluginId) || !isRecord(saved) || imagesProblem(saved.images)) return [];
    const images = Object.values(saved.images as Record<string, StoredPluginImage>);
    return [...new Map(images.map(({ hash, bytes }) => [hash, { pluginId, hash, bytes }])).values()];
  });
}

/** The picture a zip entry holds, or null for a name that is not exactly one of ours. */
export function pluginImageEntry(entryName: string): PluginImageRef | null {
  if (!entryName.startsWith(PLUGIN_IMAGES_PREFIX)) return null;
  const [pluginId, file, ...rest] = entryName.slice(PLUGIN_IMAGES_PREFIX.length).split('/');
  if (rest.length > 0 || !PLUGIN_ID_PATTERN.test(pluginId) || !file?.endsWith('.webp')) return null;
  const hash = file.slice(0, -'.webp'.length);
  return IMAGE_HASH_RE.test(hash) ? { pluginId, hash } : null;
}
