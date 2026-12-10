import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

let root: string;

vi.mock('../data-transaction', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data-transaction')>()),
  getDataRoot: () => root,
}));

import { checkStorage, classifyWriteError, getStorageStatus, resetStorageHealthForTests, storageRefusal } from '../storage-health';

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
