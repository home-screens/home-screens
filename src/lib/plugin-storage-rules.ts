import { RefusalError } from './refusal';
import { isRecord } from './member-references/contract';

/**
 * What a plugin may keep on the hub: small facts as JSON, and pictures the
 * hub downloads for it. The limits, the shape of a key and the refusals, in
 * one place for the routes, the store and a backup restore.
 */

export const PLUGIN_STORAGE_LIMITS = {
  /** All of one plugin's data together, as JSON text. */
  dataBytes: 1024 * 1024,
  dataKeys: 1000,
  images: 500,
  imageBytes: 200 * 1024 * 1024,
  /** Every plugin's pictures together: ten plugins at their own limit would fill a small card. */
  allImageBytes: 1024 * 1024 * 1024,
  /** Data saves and removals in a minute, per plugin. Each one is a write to the SD card. */
  dataWritesPerMinute: 30,
  /** Pictures downloaded in a minute, per plugin. */
  imageSavesPerMinute: 20,
  /** Largest picture downloaded: a phone's own photo, before it is made smaller. */
  sourceBytes: 15 * 1024 * 1024,
  /** Largest picture unpacked. A 48 megapixel phone photo fits. */
  sourcePixels: 50_000_000,
  /** Longest side of a stored picture. */
  imageEdge: 2160,
} as const;

/** Room left on the card below which no more pictures are saved. */
export const IMAGE_FREE_SPACE_MARGIN = 500 * 1024 * 1024;

export type PluginStorageCode =
  | 'not-installed'
  | 'no-permission'
  | 'bad-key'
  | 'bad-value'
  | 'full'
  | 'conflict'
  | 'rate-limited'
  | 'not-a-picture'
  | 'too-big'
  | 'low-space'
  | 'secret-missing'
  | 'auth-expired'
  | 'fetch-failed';

const STATUS: Record<PluginStorageCode, number> = {
  'not-installed': 404,
  'no-permission': 403,
  'bad-key': 400,
  'bad-value': 400,
  full: 409,
  conflict: 409,
  'rate-limited': 429,
  'not-a-picture': 400,
  'too-big': 413,
  'low-space': 409,
  'secret-missing': 409,
  'auth-expired': 401,
  'fetch-failed': 502,
};

/** A refusal for the plugin's author. The SDK hands its code to the plugin; no family screen shows the sentence. */
export function pluginStorageError(code: PluginStorageCode, message: string, extra?: Record<string, unknown>): RefusalError {
  return new RefusalError(STATUS[code], code, message, extra ? { extra } : {});
}

const KEY = /^[A-Za-z0-9_.:-]{1,128}$/;
/** Names that mean something on every object. */
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

function isStorageKey(raw: unknown): raw is string {
  return typeof raw === 'string' && KEY.test(raw) && !RESERVED.has(raw);
}

export function requireStorageKey(raw: unknown): string {
  if (!isStorageKey(raw)) {
    throw pluginStorageError('bad-key', 'A key is 1 to 128 letters, digits, dots, colons, dashes or underscores.');
  }
  return raw;
}

// ── Stored shapes ────────────────────────────────────────────────────

export interface PluginDataFile {
  version: 1;
  entries: Record<string, unknown>;
}

export interface StoredPluginImage {
  /** Names the picture file (`<hash>.webp`). Two keys may share one file. */
  hash: string;
  width: number;
  height: number;
  bytes: number;
  savedAt: string;
}

export interface PluginImagesFile {
  version: 1;
  images: Record<string, StoredPluginImage>;
}

export const IMAGE_HASH_RE = /^[0-9a-f]{64}$/;

export function dataBytes(entries: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(entries));
}

/** Why these entries cannot be stored, or null. A save and a restore are held to the same rule. */
export function dataEntriesProblem(raw: unknown): string | null {
  if (!isRecord(raw)) return 'Plugin data must be an object of entries.';
  const keys = Object.keys(raw);
  if (keys.some((key) => !isStorageKey(key))) return 'Plugin data has a key that is not allowed.';
  if (keys.length > PLUGIN_STORAGE_LIMITS.dataKeys) return `A plugin can keep ${PLUGIN_STORAGE_LIMITS.dataKeys} keys.`;
  if (dataBytes(raw) > PLUGIN_STORAGE_LIMITS.dataBytes) return 'A plugin can keep 1 MB of data.';
  return null;
}

const isSize = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function imagesProblem(raw: unknown): string | null {
  if (!isRecord(raw)) return 'Plugin pictures must be an object of pictures.';
  for (const [key, image] of Object.entries(raw)) {
    if (!isStorageKey(key)) return 'Plugin pictures have a key that is not allowed.';
    if (!isRecord(image)
      || typeof image.hash !== 'string' || !IMAGE_HASH_RE.test(image.hash)
      || !isSize(image.width) || !isSize(image.height) || !isSize(image.bytes)
      || typeof image.savedAt !== 'string' || Number.isNaN(Date.parse(image.savedAt))) {
      return 'Plugin pictures have a picture that cannot be read.';
    }
  }
  return null;
}

/** What the pictures take on disk. A file two keys share counts once. */
export function imageBytes(images: Record<string, StoredPluginImage>): number {
  return [...new Map(Object.values(images).map((image) => [image.hash, image.bytes])).values()].reduce((sum, bytes) => sum + bytes, 0);
}
