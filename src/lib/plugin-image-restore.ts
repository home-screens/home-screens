import sharp from 'sharp';
import { Readable } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { openArchiveEntry, type ArchivePluginImageEntry } from './backup-archive';
import { RESTORE_FREE_SPACE_MARGIN } from './backup-pictures';
import { volumeSpace } from './library-files';
import { logger } from './logger';
import { pluginImageHash, writePluginImageFile, type PluginStorageBackup } from './plugin-storage';
import { PLUGIN_STORAGE_LIMITS } from './plugin-storage-rules';

const log = logger('backup');

/** Larger than any picture the store writes at its own size and quality. */
const MAX_STORED_IMAGE_BYTES = 15 * 1024 * 1024;

/** Whether these are bytes the store could have written: the content its name says, and a WebP no larger than we make. */
async function isStoredPicture(data: Buffer, hash: string): Promise<boolean> {
  if (pluginImageHash(data) !== hash) return false;
  const { format, width = Infinity, height = Infinity } = await sharp(data).metadata();
  return format === 'webp' && Math.max(width, height) <= PLUGIN_STORAGE_LIMITS.imageEdge;
}

/**
 * Write the pictures of a backup's plugins ahead of the lists that name them.
 * Only pictures the backup's own section names are taken. One that is damaged
 * is left out, and its key is then not listed. False when they do not fit.
 */
export async function stagePluginImages(archive: string, entries: readonly ArchivePluginImageEntry[], backup: PluginStorageBackup): Promise<boolean> {
  const named = new Map(Object.entries(backup.plugins).map(([id, saved]) => [id, new Set(Object.values(saved.images).map((image) => image.hash))]));
  const wanted = entries.filter((entry) => named.get(entry.pluginId)?.has(entry.hash) && entry.bytes <= MAX_STORED_IMAGE_BYTES);
  const { freeBytes } = await volumeSpace();
  if (freeBytes !== undefined && wanted.reduce((sum, entry) => sum + entry.bytes, 0) > freeBytes - RESTORE_FREE_SPACE_MARGIN) return false;
  for (const { entryName, pluginId, hash } of wanted) {
    const chunks: Buffer[] = [];
    try {
      // The zip reader refuses an entry longer than the size checked above.
      for await (const chunk of Readable.fromWeb(await openArchiveEntry(archive, entryName) as WebStream)) chunks.push(chunk as Buffer);
      const data = Buffer.concat(chunks);
      if (!(await isStoredPicture(data, hash))) throw new Error('not a picture this hub saved');
      await writePluginImageFile(pluginId, hash, data);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw error;
      log.warn(`Left out a damaged plugin picture (${entryName})`, error);
    }
  }
  return true;
}
