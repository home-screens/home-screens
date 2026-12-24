/**
 * Recipe photos from Mealie, fetched by the hub. The wall never asks Mealie
 * itself: a display-only Pi may not reach the address the hub uses. Copies are
 * kept under `data/thumbnails/mealie/`, named by recipe, size and version, so a
 * wall reload or a second wall costs Mealie nothing; like every thumbnail they
 * are rebuilt on demand and never backed up.
 */
import { promises as fs } from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { getDataRoot } from './data-root';
import { fetchMealieImage, MealieError, type MealieImageSize } from './mealie';
import { THUMBNAIL_DIR } from './thumbnails';

/** Mealie's own copies are small WebPs; anything bigger is not a recipe photo. */
const MAX_BYTES = 8 * 1024 * 1024;

function cacheDir(): string {
  return path.join(getDataRoot(), THUMBNAIL_DIR, 'mealie');
}

/** The WebP, or null when the recipe has none. Throws a `MealieError` when Mealie does not answer. */
export async function readMealiePhoto(recipeId: string, size: MealieImageSize, version: string): Promise<Uint8Array | null> {
  const prefix = `${recipeId.toLowerCase()}-${size}-`;
  const name = `${prefix}${createHash('sha1').update(version).digest('hex').slice(0, 12)}.webp`;
  const file = path.join(cacheDir(), name);

  try {
    return await fs.readFile(file);
  } catch {
    // Not kept yet: ask Mealie.
  }

  const res = await fetchMealieImage(recipeId, size);
  if (!res.ok) return null;
  // Reading the body can fail too (Mealie dropping the connection under
  // load): that is Mealie not answering, not a fault on the hub.
  const buf = new Uint8Array(await res.arrayBuffer().catch(() => {
    throw new MealieError('unreachable', 'Mealie did not answer');
  }));
  if (buf.byteLength === 0 || buf.byteLength > MAX_BYTES) return null;

  try {
    await fs.mkdir(cacheDir(), { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await fs.writeFile(tmp, buf);
    await fs.rename(tmp, file);
    // The same recipe's older photo at this size is no longer named by anything.
    for (const other of await fs.readdir(cacheDir())) {
      if (other.startsWith(prefix) && other !== name && other.endsWith('.webp')) await fs.rm(path.join(cacheDir(), other), { force: true });
    }
  } catch {
    // A full or read-only disk only costs the next request another fetch.
  }
  return buf;
}
