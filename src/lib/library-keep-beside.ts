/**
 * What happens to a library file whose name a restored one is about to take:
 * it stays, under the next free name beside it (`beach.jpg` becomes
 * `beach-2.jpg`, the way an upload with a taken name is numbered). The copy
 * saved before a restore holds no pictures, so a file written over here would
 * be gone for good.
 */
import { constants, createReadStream, promises as fs } from 'fs';
import { createHash } from 'crypto';
import path from 'path';
import { crc32 } from 'zlib';
import { safeLibraryPath } from './library-files';
import { numberedName } from './library-uploads';
import { clipIndex, mediaKindOf } from './media-formats';
import { removeThumbnails } from './thumbnails';

/** Whether the file on disk is the one a zip holds, by its size and the checksum the zip keeps. */
export async function isSameAsZipped(file: string, zipped: { bytes: number; crc32: number }): Promise<boolean> {
  try {
    if ((await fs.stat(file)).size !== zipped.bytes) return false;
    let sum = 0;
    for await (const chunk of createReadStream(file)) sum = crc32(chunk as Buffer, sum);
    return sum === zipped.crc32;
  } catch {
    return false;
  }
}

async function digest(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function isSameFile(a: string, b: string): Promise<boolean> {
  const [one, other] = await Promise.all([fs.stat(a), fs.stat(b)]);
  return one.size === other.size && await digest(a) === await digest(b);
}

function exists(file: string): Promise<boolean> {
  return fs.access(file, constants.F_OK).then(() => true, () => false);
}

/**
 * Give the file at `from` the name `to` as well, never over another file. A
 * second name costs no room and leaves the first in place, so there is no
 * moment without the file, even if the power goes. Where the disk has no
 * second names the file moves instead, or is copied when it has to `stay`.
 * Answers how to take it back.
 */
async function alsoName(from: string, to: string, { stay = false } = {}): Promise<() => Promise<void>> {
  try {
    await fs.link(from, to);
    return () => fs.rm(to, { force: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EOPNOTSUPP' && code !== 'ENOSYS' && code !== 'EMLINK') throw err;
    if (await exists(to)) throw err;
    if (stay) {
      await fs.copyFile(from, to, constants.COPYFILE_EXCL);
      return () => fs.rm(to, { force: true });
    }
    await fs.rename(from, to);
    return () => fs.rename(to, from);
  }
}

export interface KeptBeside {
  /** The moving half of a Live Photo that went along with its picture, by library path. */
  clip: string | null;
  /** The restored file has the name now. */
  settle: () => Promise<void>;
  /** The restored file could not take the name: everything as it was. */
  undo: () => Promise<void>;
}

/**
 * Keep the file at `libraryPath` beside the one about to take its name.
 * Answers null when there is no file there to keep. A file already kept by an
 * earlier restore is not kept twice, so going back and forth between two
 * backups does not fill the library.
 *
 * A Live Photo keeps its movement: the clip gets the same number, and leaves
 * its old name unless the backup has a file of that name (`inBackup`), so the
 * restored picture never plays another picture's clip.
 */
export async function keepBeside(libraryPath: string, inBackup: ReadonlySet<string>): Promise<KeptBeside | null> {
  const abs = safeLibraryPath(libraryPath);
  if (!abs || !(await exists(abs))) return null;
  const dir = path.dirname(abs);
  const name = path.basename(abs);
  const folder = libraryPath.slice(0, libraryPath.length - name.length);
  const clipName = mediaKindOf(name) === 'image' ? clipIndex(await fs.readdir(dir))(name) : undefined;
  const clip = clipName ? folder + clipName : null;
  const clipLeaves = clip !== null && !inBackup.has(clip);
  const settle = async () => {
    if (!clipName || !clip || !clipLeaves) return;
    await fs.rm(path.join(dir, clipName), { force: true });
    await removeThumbnails(clip);
  };

  for (let n = 2; ; n++) {
    const to = path.join(dir, numberedName(name, n));
    const clipTo = clipName ? path.join(dir, numberedName(clipName, n)) : null;
    const [taken, clipTaken] = [await exists(to), clipTo !== null && await exists(clipTo)];
    if (taken && clipTaken === (clipTo !== null) && await isSameFile(abs, to) && (!clipTo || await isSameFile(path.join(dir, clipName!), clipTo))) {
      return { clip, settle, undo: async () => {} };
    }
    if (taken || clipTaken) continue;
    const takeBack = await alsoName(abs, to);
    let takeClipBack = async () => {};
    if (clipTo) {
      try {
        takeClipBack = await alsoName(path.join(dir, clipName!), clipTo, { stay: true });
      } catch (err) {
        await takeBack();
        throw err;
      }
    }
    return { clip, settle, undo: async () => { await takeClipBack(); await takeBack(); } };
  }
}
