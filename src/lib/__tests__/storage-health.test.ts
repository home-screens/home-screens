import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

let root: string;

vi.mock('../data-transaction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data-transaction')>()),
  getDataRoot: () => root,
}));

import { checkStorage, classifyWriteError, getStorageStatus, isThrowawayMount, resetStorageHealthForTests, storageRefusal } from '../storage-health';

const fsError = (code: string, file: string) => Object.assign(new Error(`${code}: ${file}`), { code, path: file });

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'hs-storage-'));
  resetStorageHealthForTests();
});

afterEach(async () => {
  await fs.chmod(path.join(root, 'data'), 0o755).catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
});

describe('storage health', () => {
  it('is ok when both folders take a file, and leaves nothing behind', async () => {
    await checkStorage();
    expect(await getStorageStatus()).toBe('ok');
    expect(await fs.readdir(path.join(root, 'data'))).toEqual([]);
    expect(await fs.readdir(path.join(root, 'public/backgrounds'))).toEqual([]);
  });

  it('says so when the data folder refuses a file', async () => {
    await fs.mkdir(path.join(root, 'data'));
    await fs.chmod(path.join(root, 'data'), 0o555);
    await checkStorage();
    expect(await getStorageStatus()).toBe('cannot-write');
  });

  it('clears by itself once the folder is fixed, without a restart', async () => {
    await fs.mkdir(path.join(root, 'data'));
    await fs.chmod(path.join(root, 'data'), 0o555);
    await checkStorage();
    await fs.chmod(path.join(root, 'data'), 0o755);
    vi.useFakeTimers({ now: Date.now() + 31_000, toFake: ['Date'] });
    try {
      expect(await getStorageStatus()).toBe('ok');
    } finally {
      vi.useRealTimers();
    }
  });

  it('turns a failed save under the data folder into a refusal and remembers it', async () => {
    const refusal = storageRefusal(fsError('ENOSPC', path.join(root, 'data/config.json.tmp')));
    expect(refusal).toMatchObject({ status: 507, code: 'storage.full' });
    expect(refusal!.message).not.toContain(root);
    expect(await getStorageStatus()).toBe('full');
  });

  it('leaves alone an error that is not about its own folders', () => {
    expect(classifyWriteError(fsError('EACCES', '/usr/bin/sudo'))).toBeNull();
    expect(classifyWriteError(fsError('ENOENT', path.join(root, 'data/x.json')))).toBeNull();
    expect(classifyWriteError(new Error('boom'))).toBeNull();
    expect(storageRefusal(new Error('boom'))).toBeNull();
  });
});

describe('a failed save, as a route answers it', () => {
  it('names the storage problem instead of a generic failure', async () => {
    const { errorResponse, publicErrorResponse } = await import('../api-utils');
    const failed = fsError('EACCES', path.join(root, 'data/config.json.tmp'));
    for (const respond of [errorResponse, publicErrorResponse]) {
      const res = respond(failed, 'Failed to save');
      expect(res.status).toBe(507);
      const body = await res.json();
      expect(body.code).toBe('storage.cannotWrite');
      expect(JSON.stringify(body)).not.toContain(root);
    }
  });
});

describe('isThrowawayMount', () => {
  // Lines as a real container prints them, shortened after the mount point.
  const made = '651 645 253:4 /var/lib/containers/storage/volumes/536c727593ec9af3f2e51af8aaad287d83f717f65bde3996b4d57fb249a9c766/_data /app/data rw,nosuid - xfs /dev/vda4 rw';
  const named = '725 719 253:4 /var/lib/docker/volumes/home-screens_data/_data /app/data rw,nosuid - ext4 /dev/sda1 rw';
  const bound = '797 793 0:44 /home/sam/home-screens/data /app/data rw,relatime - virtiofs abc rw';
  const other = '659 645 253:4 /var/lib/docker/volumes/19ac65f02a484d5607f00cbe1ccefa7231caa0d1238f9e903f8c600183839346/_data /app/public/backgrounds rw - xfs /dev/vda4 rw';

  it('knows a volume Docker made up by its 64 random characters', () => {
    expect(isThrowawayMount(`${other}\n${made}`, '/app/data')).toBe(true);
  });

  it('trusts a named volume and a folder from the computer', () => {
    expect(isThrowawayMount(`${other}\n${named}`, '/app/data')).toBe(false);
    expect(isThrowawayMount(`${other}\n${bound}`, '/app/data')).toBe(false);
  });

  it('counts no mount at all as throwaway: the files live inside the container', () => {
    expect(isThrowawayMount(other, '/app/data')).toBe(true);
  });
});
