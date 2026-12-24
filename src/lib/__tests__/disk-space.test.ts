import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({ statfs: vi.fn(), df: '' as string | Error, asked: [] as string[][] }));
vi.mock('fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('fs')>();
  return { ...real, promises: { ...real.promises, statfs: mocks.statfs } };
});
vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  execFile: (_cmd: string, args: string[], _opts: unknown, done: (error: Error | null, stdout: string) => void) => {
    mocks.asked.push(args);
    if (mocks.df instanceof Error) done(mocks.df, '');
    else done(null, mocks.df);
  },
}));

import { diskSpace } from '../disk-space';

beforeEach(() => {
  mocks.asked = [];
  mocks.df = new Error('no df');
});
afterEach(() => vi.clearAllMocks());

describe('room on a disk', () => {
  it('counts in the disk\'s blocks on an ordinary disk, and asks nobody else', async () => {
    mocks.statfs.mockResolvedValue({ bsize: 4096, blocks: 1000, bavail: 250 });
    expect(await diskSpace('/app/data')).toEqual({ totalBytes: 4096 * 1000, freeBytes: 4096 * 250 });
    expect(mocks.asked).toEqual([]);
  });

  it('is not fooled by a folder a Mac shares with a container, where 1 MiB is the read size', async () => {
    // What Node and df answered for the same folder.
    mocks.statfs.mockResolvedValue({ bsize: 1048576, blocks: 242837545, bavail: 143427056 });
    mocks.df = 'Filesystem 1024-blocks Used Available Capacity Mounted on\nshare       971350180 397641956 573708224      41% /app/data\n';
    expect(await diskSpace('/app/data')).toEqual({ totalBytes: 971350180 * 1024, freeBytes: 573708224 * 1024 });
  });

  it('believes the block size where Node says it', async () => {
    mocks.statfs.mockResolvedValue({ bsize: 1048576, frsize: 4096, blocks: 1000, bavail: 250 });
    expect(await diskSpace('/app/data')).toEqual({ totalBytes: 4096 * 1000, freeBytes: 4096 * 250 });
  });

  it('gives no number rather than a wrong one when nobody can say', async () => {
    mocks.statfs.mockResolvedValue({ bsize: 1048576, blocks: 242837545, bavail: 143427056 });
    expect(await diskSpace('/app/data')).toBeNull();
    mocks.statfs.mockRejectedValue(new Error('gone'));
    expect(await diskSpace('/app/data')).toBeNull();
  });

  it('reads df with spaces in the names, and nothing below zero', async () => {
    mocks.statfs.mockResolvedValue({ bsize: 1048576, blocks: 1, bavail: 1 });
    mocks.df = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n//nas/our things 100 40 60 40% /mnt/the pictures\n';
    expect(await diskSpace('/mnt/the pictures')).toEqual({ totalBytes: 100 * 1024, freeBytes: 60 * 1024 });
    mocks.df = 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda1 100 105 -5 100% /\n';
    expect((await diskSpace('/'))?.freeBytes).toBe(0);
    mocks.df = 'df: no such folder';
    expect(await diskSpace('/')).toBeNull();
  });
});
