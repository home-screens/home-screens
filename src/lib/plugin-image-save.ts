import { pluginAccountMember } from './plugin-account-request';
import { NextResponse } from 'next/server';
import { readBoundedBody } from './guarded-fetch';
import { volumeSpace } from './library-files';
import type { ProxyRequestBody } from './plugin-proxy';
import { createPluginRateLimit } from './plugin-rate-limit';
import { preparePluginRequest } from './plugin-request';
import { listPluginImages, requireStoragePlugin, storePluginImage } from './plugin-storage';
import { IMAGE_FREE_SPACE_MARGIN, PLUGIN_STORAGE_LIMITS, pluginStorageError, type StoredPluginImage } from './plugin-storage-rules';
import { resizeInTurn } from './thumbnails';

/**
 * Save a picture for a plugin: the hub downloads it under the rules of a
 * `pluginFetch`, converts it and keeps it, so it never travels through the
 * wall. The plugin's own bytes are never stored or served. Everything is
 * decoded and written again as WebP, because a web page dressed up as a
 * picture, answered from the hub's own address, would run as Home Screens.
 */

const saves = createPluginRateLimit();
/** One download per picture at a time: every wall runs the plugin and asks for the same ones. */
const inFlight = new Map<string, Promise<StoredPluginImage>>();

const ACCEPTED_FORMATS = new Set(['png', 'jpeg', 'webp', 'gif']);

/** The stored copy: upright, first frame only, no metadata (so no location), no larger than a wall needs. */
async function convertPluginImage(input: Uint8Array): Promise<{ data: Buffer; width: number; height: number }> {
  return resizeInTurn(async (sharp) => {
    const { imageEdge: edge, sourcePixels } = PLUGIN_STORAGE_LIMITS;
    const refuse = () => pluginStorageError('not-a-picture', 'Only PNG, JPEG, WebP and GIF pictures can be saved');
    // The format and size come from the bytes, before anything is unpacked: a
    // small file can claim a canvas that would take gigabytes on a Pi.
    const meta = await sharp(input, { limitInputPixels: false }).metadata().catch(() => { throw refuse(); });
    if (!meta.format || !ACCEPTED_FORMATS.has(meta.format) || !meta.width || !meta.height) throw refuse();
    if (meta.width * meta.height > sourcePixels) throw pluginStorageError('too-big', 'That picture has too many pixels to save');
    const { data, info } = await sharp(input, { limitInputPixels: sourcePixels })
      .rotate()
      .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true })
      .catch(() => { throw refuse(); });
    return { data, width: info.width, height: info.height };
  });
}

/** A request the plugin proxy would have turned down, as this store's own refusal. */
async function refusalOf(answer: Response): Promise<Error> {
  const body = await answer.json().catch(() => ({})) as { error?: unknown; message?: unknown };
  const reason = [body.message, body.error].find((text): text is string => typeof text === 'string') ?? 'The picture could not be downloaded';
  const code = body.error === 'secret_missing' ? 'secret-missing' : body.error === 'auth_expired' ? 'auth-expired' : 'fetch-failed';
  return pluginStorageError(code, reason);
}

export type SaveImageRequest = Pick<ProxyRequestBody, 'url' | 'headers' | 'secretInjections' | 'skipAuth' | 'memberId'>;

async function download(pluginId: string, request: SaveImageRequest): Promise<Uint8Array> {
  const manifest = await requireStoragePlugin(pluginId);
  const account = pluginAccountMember(manifest, request.memberId);
  if (account instanceof NextResponse) throw await refusalOf(account);
  const prepared = await preparePluginRequest(manifest, pluginId, {
    url: request.url,
    headers: request.headers,
    secretInjections: request.secretInjections,
    skipAuth: request.skipAuth,
    memberId: account.memberId,
    method: 'GET',
  });
  if (!prepared.ok) throw await refusalOf(prepared.error);
  const answer = await prepared.send();
  if (!answer.ok) throw await refusalOf(answer.error);
  if (!answer.response.ok) {
    await answer.response.body?.cancel().catch(() => {});
    throw pluginStorageError('fetch-failed', `The picture's address answered HTTP ${answer.response.status}`);
  }
  const bytes = await readBoundedBody(answer.response, PLUGIN_STORAGE_LIMITS.sourceBytes);
  if (!bytes) throw pluginStorageError('too-big', 'A picture can be up to 15 MB');
  return bytes;
}

/**
 * The picture under `key`, downloaded unless it is already here. A key keeps
 * its picture until it is removed or saved with `replace`, whatever address
 * is asked for: many services sign their addresses, so the same picture has a
 * new one every time.
 */
export async function savePluginImage(pluginId: string, key: string, request: SaveImageRequest, replace: boolean): Promise<StoredPluginImage> {
  // A replacement never joins a plain save, which may answer the old picture.
  const flight = `${pluginId}/${key}/${replace}`;
  const running = inFlight.get(flight);
  if (running) return running;
  const job = (async () => {
    const images = await listPluginImages(pluginId);
    if (!replace && Object.hasOwn(images, key)) return images[key];
    if (!saves.take(pluginId, PLUGIN_STORAGE_LIMITS.imageSavesPerMinute)) {
      throw pluginStorageError('rate-limited', `A plugin can save ${PLUGIN_STORAGE_LIMITS.imageSavesPerMinute} pictures a minute`);
    }
    const { freeBytes } = await volumeSpace();
    if (freeBytes !== undefined && freeBytes < IMAGE_FREE_SPACE_MARGIN) {
      throw pluginStorageError('low-space', 'There is too little space left on the hub to save pictures');
    }
    const { data, ...size } = await convertPluginImage(await download(pluginId, request));
    return storePluginImage(pluginId, key, data, size);
  })();
  inFlight.set(flight, job);
  try {
    return await job;
  } finally {
    inFlight.delete(flight);
  }
}
