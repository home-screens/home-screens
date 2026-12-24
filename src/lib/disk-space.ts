/**
 * How much room there is on the disk a folder is on.
 *
 * `fs.statfs` answers a count of blocks and a `bsize`, and the two do not
 * always go together: the count is in the disk's own small blocks (`frsize`),
 * while `bsize` is the size it likes to be read in. On an ordinary disk they
 * are the same number. On a folder a Mac shares with a container, and on ZFS,
 * `bsize` is far bigger, and multiplying by it turned 500 GB of room into
 * 136 TB. Node 22 leaves `frsize` out (the newest ones answer it), so where
 * the two could differ `df` is asked, which reads the right one.
 */
import { promises as fs } from 'fs';
import { execFile } from 'child_process';

export interface DiskSpace {
  freeBytes: number;
  totalBytes: number;
}

/** Block sizes up to this are the disk's own: ext4, XFS, btrfs and APFS all answer 4096. */
const ORDINARY_BLOCK_BYTES = 4096;
/** A network folder whose server has gone can leave `df` waiting for good. */
const DF_TIMEOUT_MS = 2_000;

/**
 * The sizes out of `df -Pk`, whose last line is "disk, size, used, free,
 * percent, folder" in KiB. Read from the numbers and not by counting words,
 * since the names of the disk and the folder may have spaces in them.
 */
function parseDf(output: string): DiskSpace | null {
  const found = /\s(\d+)\s+\d+\s+(-?\d+)\s+(?:\d+%|-)\s/.exec(output.trimEnd().split('\n').at(-1) ?? '');
  if (!found) return null;
  return { totalBytes: Number(found[1]) * 1024, freeBytes: Math.max(0, Number(found[2]) * 1024) };
}

function askDf(folder: string): Promise<DiskSpace | null> {
  return new Promise((resolve) => {
    execFile('df', ['-Pk', folder], { timeout: DF_TIMEOUT_MS }, (error, stdout) => resolve(error ? null : parseDf(stdout)));
  });
}

/** Null when the disk cannot say, which is never a reason to fail: no number is better than a wrong one. */
export async function diskSpace(folder: string): Promise<DiskSpace | null> {
  try {
    const stats: Awaited<ReturnType<typeof fs.statfs>> & { frsize?: number } = await fs.statfs(folder);
    const block = stats.frsize || (stats.bsize <= ORDINARY_BLOCK_BYTES ? stats.bsize : null);
    if (block === null) return await askDf(folder);
    return { freeBytes: block * stats.bavail, totalBytes: block * stats.blocks };
  } catch {
    return null;
  }
}
