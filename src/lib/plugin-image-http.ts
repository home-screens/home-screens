import { mintWindowedMediaToken } from './media-token';
import type { StoredPluginImage } from './plugin-storage-rules';

/** A plugin's picture as the SDK hands it over. */
export interface PluginImage {
  key: string;
  /** For an `<img>`. Signed for some hours, so a plugin keeps the key and asks again, never the address. */
  url: string;
  width: number;
  height: number;
  bytes: number;
  savedAt: string;
}

/** What a picture address is signed for: one plugin's pictures, all of them. */
export const pluginImageResource = (pluginId: string): string => `plugin-images:${pluginId}`;

function answer(pluginId: string, token: string | null, key: string, { hash, ...image }: StoredPluginImage): PluginImage {
  const url = `/api/plugins/images/${encodeURIComponent(pluginId)}/serve?h=${hash}${token ? `&mt=${encodeURIComponent(token)}` : ''}`;
  return { key, url, ...image };
}

export async function pluginImageUrls(pluginId: string, images: Record<string, StoredPluginImage>): Promise<PluginImage[]> {
  const token = await mintWindowedMediaToken(pluginImageResource(pluginId));
  return Object.entries(images).map(([key, image]) => answer(pluginId, token, key, image));
}

export async function pluginImageAnswer(pluginId: string, key: string, image: StoredPluginImage): Promise<PluginImage> {
  return answer(pluginId, await mintWindowedMediaToken(pluginImageResource(pluginId)), key, image);
}
