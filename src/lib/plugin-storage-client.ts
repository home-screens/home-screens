import { DISPLAY_FETCH_LONG_TIMEOUT_MS, displayFetch, type DisplayFetchInit } from './display-fetch';
import type { PluginImage } from './plugin-image-http';
import type { PluginDataEntry } from './plugin-storage';
import type { SaveImageRequest } from './plugin-image-save';

/**
 * What a plugin calls to keep things on the hub, on the wall and in the
 * editor. A save or a removal answers `{ ok: false, code }` when it did not
 * happen, so a full store never breaks a card. A read rejects instead: a
 * plugin that took a lost connection for "nothing saved" would start again
 * from empty and save that over what is there.
 */

export type StorageFailure = { ok: false; code: string; message: string };
export type { PluginDataEntry, PluginImage };

const address = (kind: 'data' | 'images', pluginId: string, query: Record<string, string> = {}): string => {
  const params = new URLSearchParams(query).toString();
  return `/api/plugins/${kind}/${encodeURIComponent(pluginId)}${params ? `?${params}` : ''}`;
};

async function read<T>(url: string): Promise<T> {
  const res = await displayFetch(url);
  if (!res.ok) throw new Error(await res.json().then((body: { error?: string }) => body.error, () => undefined) ?? `The hub answered HTTP ${res.status}`);
  return await res.json() as T;
}

/** `code` is `offline` when the hub could not be reached and `failed` for a failure it gave no reason for. */
async function change<T>(url: string, init: DisplayFetchInit): Promise<{ ok: true; body: T } | (StorageFailure & { current?: PluginDataEntry | null })> {
  try {
    const res = await displayFetch(url, init);
    const body = await res.json();
    if (res.ok) return { ok: true, body: body as T };
    return {
      ok: false,
      code: typeof body.code === 'string' ? body.code : 'failed',
      message: typeof body.error === 'string' ? body.error : `The hub answered HTTP ${res.status}`,
      ...(body.current !== undefined ? { current: body.current } : {}),
    };
  } catch (error) {
    return { ok: false, code: 'offline', message: error instanceof Error ? error.message : String(error) };
  }
}

const json = (method: string, body: unknown): DisplayFetchInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const pluginStorageClient = {
  getData: async (pluginId: string, key: string): Promise<PluginDataEntry | null> =>
    (await read<{ entry: PluginDataEntry | null }>(address('data', pluginId, { key }))).entry,

  listData: async (pluginId: string, prefix = ''): Promise<Array<PluginDataEntry & { key: string }>> =>
    (await read<{ entries: Array<PluginDataEntry & { key: string }> }>(address('data', pluginId, prefix ? { prefix } : {}))).entries,

  setData: async (
    pluginId: string,
    key: string,
    value: unknown,
    options: { ifRevision?: string | null } = {},
  ): Promise<{ ok: true; revision: string } | (StorageFailure & { current?: PluginDataEntry | null })> => {
    const result = await change<{ revision: string }>(address('data', pluginId), json('PUT', { key, value, ifRevision: options.ifRevision }));
    return result.ok ? { ok: true, revision: result.body.revision } : result;
  },

  removeData: async (pluginId: string, key: string): Promise<{ ok: true } | StorageFailure> => {
    const result = await change(address('data', pluginId, { key }), { method: 'DELETE' });
    return result.ok ? { ok: true } : result;
  },

  saveImage: async (
    pluginId: string,
    key: string,
    source: SaveImageRequest & { replace?: boolean },
  ): Promise<{ ok: true; image: PluginImage } | StorageFailure> => {
    const result = await change<{ image: PluginImage }>(address('images', pluginId), {
      ...json('POST', { ...source, key }),
      // The hub downloads the picture and makes it smaller before it answers.
      timeoutMs: DISPLAY_FETCH_LONG_TIMEOUT_MS,
    });
    return result.ok ? { ok: true, image: result.body.image } : result;
  },

  listImages: async (pluginId: string): Promise<PluginImage[]> =>
    (await read<{ images: PluginImage[] }>(address('images', pluginId))).images,

  removeImage: async (pluginId: string, key: string): Promise<{ ok: true } | StorageFailure> => {
    const result = await change(address('images', pluginId, { key }), { method: 'DELETE' });
    return result.ok ? { ok: true } : result;
  },
};
