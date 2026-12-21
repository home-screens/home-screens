import { describe, it, expect, beforeEach } from 'vitest';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import {
  checkPinnedHelper, fetchPinnedHelper, hasHelperSecret, helperSecretPath, pinnedHelperPath, remoteHelperDir,
  removeHelperSecret, removeRemoteHelperDir, saveHelperSecret, type HelperFetch,
} from '../remote-helper-file';
import type { PinnedHelper } from '../remote-helper-release';

const BYTES = Buffer.from('#!/bin/sh\necho the real helper\n'.repeat(400));
const HELPER: PinnedHelper = {
  kind: 'pinned', version: '9.9.9', asset: 'cloudflared-linux-arm64',
  url: 'https://github.com/cloudflare/cloudflared/releases/download/9.9.9/cloudflared-linux-arm64',
  size: BYTES.length, sha256: createHash('sha256').update(BYTES).digest('hex'),
};
const ASSET_HOST = 'https://release-assets.githubusercontent.com/asset/1';

const mode = async (file: string) => (await fs.stat(file)).mode & 0o777;
const inDir = async () => (await fs.readdir(remoteHelperDir()).catch(() => [])).sort();

/** A made-up GitHub: the release address sends the hub on, and the second address sends the bytes. */
function github(body: Buffer | (() => ReadableStream<Uint8Array>), over: { redirect?: string; status?: number; length?: number | null } = {}) {
  const asked: string[] = [];
  const fetchImpl: HelperFetch = async (url, init) => {
    asked.push(url);
    expect(init.redirect).toBe('manual');
    if (url === HELPER.url) return new Response(null, { status: 302, headers: { location: over.redirect ?? ASSET_HOST } });
    const length = over.length === undefined && Buffer.isBuffer(body) ? body.length : over.length;
    return new Response(typeof body === 'function' ? body() : new Uint8Array(body), {
      status: over.status ?? 200,
      headers: length == null ? {} : { 'content-length': String(length) },
    });
  };
  return { fetchImpl, asked };
}

/** Sends some bytes, then breaks. */
function breaksAfter(bytes: Buffer): () => ReadableStream<Uint8Array> {
  return () => new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes));
      controller.error(new Error('connection reset'));
    },
  });
}

function sends(...chunks: Buffer[]): () => ReadableStream<Uint8Array> {
  return () => new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
      controller.close();
    },
  });
}

beforeEach(async () => {
  await fs.rm(remoteHelperDir(), { recursive: true, force: true });
});

describe('fetching the remote access helper', () => {
  it('puts the real file in place, in a folder of the hub\'s own', async () => {
    const { fetchImpl, asked } = github(BYTES);
    expect(await fetchPinnedHelper(HELPER, fetchImpl)).toEqual({ ok: true, path: pinnedHelperPath(HELPER) });
    expect(asked).toEqual([HELPER.url, ASSET_HOST]);
    expect(remoteHelperDir()).toBe(path.join(process.cwd(), 'data', 'remote-helper'));
    expect(await fs.readFile(pinnedHelperPath(HELPER))).toEqual(BYTES);
    expect(await mode(remoteHelperDir())).toBe(0o700);
    expect(await mode(pinnedHelperPath(HELPER))).toBe(0o755);
    expect(await inDir()).toEqual(['cloudflared-linux-arm64-9.9.9']);
    expect(await checkPinnedHelper(HELPER)).toBe('real');
  });

  it('throws away a file with the wrong digest and says it is not the real one', async () => {
    const wrong = Buffer.from(BYTES);
    wrong[100] ^= 1;
    const { fetchImpl } = github(wrong);
    expect(await fetchPinnedHelper(HELPER, fetchImpl)).toEqual({ ok: false, problem: 'notReal' });
    expect(await inDir()).toEqual([]);
  });

  it('calls a download that stopped part way a download problem, and leaves nothing', async () => {
    const { fetchImpl } = github(breaksAfter(BYTES.subarray(0, 500)), { length: BYTES.length });
    expect(await fetchPinnedHelper(HELPER, fetchImpl)).toEqual({ ok: false, problem: 'download' });
    expect(await inDir()).toEqual([]);
    const short = github(sends(BYTES.subarray(0, 500)), { length: null });
    expect(await fetchPinnedHelper(HELPER, short.fetchImpl)).toEqual({ ok: false, problem: 'download' });
    expect(await inDir()).toEqual([]);
  });

  it('refuses a file that says up front it is some other size, without keeping any of it', async () => {
    const { fetchImpl } = github(sends(BYTES), { length: BYTES.length + 1 });
    expect(await fetchPinnedHelper(HELPER, fetchImpl)).toEqual({ ok: false, problem: 'notReal' });
    expect(await inDir()).toEqual([]);
  });

  it('stops reading a file that runs past the size it should be', async () => {
    const { fetchImpl } = github(sends(BYTES, Buffer.alloc(4096, 'x'), Buffer.alloc(4096, 'y')), { length: null });
    expect(await fetchPinnedHelper(HELPER, fetchImpl)).toEqual({ ok: false, problem: 'notReal' });
    expect(await inDir()).toEqual([]);
  });

  it('will not follow GitHub to another host, and asks that host nothing', async () => {
    for (const elsewhere of ['https://evil.example/cloudflared', 'http://release-assets.githubusercontent.com/asset/1', 'https://github.com.evil.example/x']) {
      const { fetchImpl, asked } = github(BYTES, { redirect: elsewhere });
      expect(await fetchPinnedHelper(HELPER, fetchImpl), elsewhere).toEqual({ ok: false, problem: 'download' });
      expect(asked, elsewhere).toEqual([HELPER.url]);
    }
    expect(await inDir()).toEqual([]);
  });

  it('gives up on being sent round and round', async () => {
    const asked: string[] = [];
    const fetchImpl: HelperFetch = async (url) => {
      asked.push(url);
      return new Response(null, { status: 302, headers: { location: `${ASSET_HOST}?hop=${asked.length}` } });
    };
    expect(await fetchPinnedHelper(HELPER, fetchImpl)).toEqual({ ok: false, problem: 'download' });
    expect(asked.length).toBe(4);
  });

  it('calls a refusal and no answer at all a download problem', async () => {
    expect(await fetchPinnedHelper(HELPER, github(BYTES, { status: 404 }).fetchImpl)).toEqual({ ok: false, problem: 'download' });
    expect(await fetchPinnedHelper(HELPER, async () => { throw new Error('offline'); })).toEqual({ ok: false, problem: 'download' });
    expect(await inDir()).toEqual([]);
  });

  it('clears out an older helper and a download a power cut left behind', async () => {
    await fs.mkdir(remoteHelperDir(), { recursive: true });
    await fs.writeFile(path.join(remoteHelperDir(), 'cloudflared-linux-arm64-1.0.0'), 'old');
    const leftBehind = path.join(remoteHelperDir(), '.arriving-abc');
    await fs.writeFile(leftBehind, 'half');
    const yesterday = new Date(Date.now() - 24 * 60 * 60_000);
    await fs.utimes(leftBehind, yesterday, yesterday);
    await saveHelperSecret('kept-secret-kept-secret');
    await fetchPinnedHelper(HELPER, github(BYTES).fetchImpl);
    expect(await inDir()).toEqual(['cloudflared-linux-arm64-9.9.9', 'secret']);
  });

  it('leaves another download that is still going alone, so both can finish', async () => {
    await fs.mkdir(remoteHelperDir(), { recursive: true });
    await fs.writeFile(path.join(remoteHelperDir(), '.arriving-other'), 'part of another download');
    expect(await fetchPinnedHelper(HELPER, github(BYTES).fetchImpl)).toMatchObject({ ok: true });
    expect(await inDir()).toEqual(['.arriving-other', 'cloudflared-linux-arm64-9.9.9']);
  });

  it('gives up and leaves nothing behind when the turn-on it was for is cancelled', async () => {
    const stop = new AbortController();
    stop.abort();
    const fetchImpl: typeof fetch = async (_url, init) => {
      init?.signal?.throwIfAborted();
      return new Response(BYTES);
    };
    expect(await fetchPinnedHelper(HELPER, fetchImpl as never, stop.signal)).toEqual({ ok: false, problem: 'download' });
    expect(await inDir()).toEqual([]);
  });
});

describe('checking the helper before it runs', () => {
  it('says absent when there is none', async () => {
    expect(await checkPinnedHelper(HELPER)).toBe('absent');
  });

  it('deletes a file that has been changed since it was fetched', async () => {
    await fetchPinnedHelper(HELPER, github(BYTES).fetchImpl);
    await fs.appendFile(pinnedHelperPath(HELPER), 'x');
    expect(await checkPinnedHelper(HELPER)).toBe('notReal');
    expect(await inDir()).toEqual([]);
    expect(await checkPinnedHelper(HELPER)).toBe('absent');
  });

  it('deletes a file of the right size with one byte changed', async () => {
    await fetchPinnedHelper(HELPER, github(BYTES).fetchImpl);
    const changed = Buffer.from(BYTES);
    changed[0] ^= 1;
    await fs.writeFile(pinnedHelperPath(HELPER), changed);
    expect(await checkPinnedHelper(HELPER)).toBe('notReal');
  });

  it('makes a real file that lost its mode runnable again', async () => {
    await fetchPinnedHelper(HELPER, github(BYTES).fetchImpl);
    await fs.chmod(pinnedHelperPath(HELPER), 0o600);
    expect(await checkPinnedHelper(HELPER)).toBe('real');
    expect(await mode(pinnedHelperPath(HELPER))).toBe(0o755);
  });
});

describe('the helper\'s secret', () => {
  it('is kept in a file only the hub can read', async () => {
    expect(await hasHelperSecret()).toBe(false);
    await saveHelperSecret('eyJhIjoic2VjcmV0In0');
    expect(await hasHelperSecret()).toBe(true);
    expect((await fs.readFile(helperSecretPath(), 'utf8')).trim()).toBe('eyJhIjoic2VjcmV0In0');
    expect(await mode(helperSecretPath())).toBe(0o600);
    expect(await mode(remoteHelperDir())).toBe(0o700);
    expect(await inDir()).toEqual(['secret']);
  });

  it('is replaced whole by a newer one', async () => {
    await saveHelperSecret('first-secret-first-secret');
    await saveHelperSecret('second-secret-second-secret');
    expect((await fs.readFile(helperSecretPath(), 'utf8')).trim()).toBe('second-secret-second-secret');
    expect(await mode(helperSecretPath())).toBe(0o600);
  });

  it('goes when it is removed, and with the folder on stop and remove', async () => {
    await saveHelperSecret('first-secret-first-secret');
    await removeHelperSecret();
    expect(await hasHelperSecret()).toBe(false);
    await saveHelperSecret('first-secret-first-secret');
    await fetchPinnedHelper(HELPER, github(BYTES).fetchImpl);
    await removeRemoteHelperDir();
    await expect(fs.stat(remoteHelperDir())).rejects.toThrow();
    await removeRemoteHelperDir();
  });
});

describe('the helper folder and a backup', () => {
  it('is in no backup: no section names it, and nothing that makes or restores a backup reaches into it', async () => {
    const { BACKUP_SECTIONS } = await import('../backup-sections');
    expect(JSON.stringify(BACKUP_SECTIONS)).not.toContain('remote-helper');
    const lib = path.join(__dirname, '..');
    const backupCode = (await fs.readdir(lib)).filter((name) => /backup/i.test(name) && name.endsWith('.ts'));
    expect(backupCode.length).toBeGreaterThan(3);
    for (const name of backupCode) {
      expect(await fs.readFile(path.join(lib, name), 'utf8'), name).not.toMatch(/remote-helper|remoteHelperDir|helperSecretPath/);
    }
  });
});
