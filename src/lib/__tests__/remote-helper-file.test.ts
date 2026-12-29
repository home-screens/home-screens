import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { gzipSync } from 'zlib';
import {
  checkPinnedHelper, fetchPinnedHelper, helperSecretPath, pinnedHelperPath, relayLinePath, remoteHelperDir, removeConnector,
  removeRemoteHelperDir, saveConnector, savedConnectorKind, savedRelayConnector, writeHelperFile, type HelperFetch,
} from '../remote-helper-file';
import type { PinnedHelper } from '../remote-helper-release';
import { RELAY_AUTHORITY } from './helpers/remote-access-rig';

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
    await saveConnector({ kind: 'cloudflared', token: 'kept-secret-kept-secret' });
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
    expect(await savedConnectorKind()).toBeNull();
    await saveConnector({ kind: 'cloudflared', token: 'eyJhIjoic2VjcmV0In0' });
    expect(await savedConnectorKind()).toBe('cloudflared');
    expect((await fs.readFile(helperSecretPath(), 'utf8')).trim()).toBe('eyJhIjoic2VjcmV0In0');
    expect(await mode(helperSecretPath())).toBe(0o600);
    expect(await mode(remoteHelperDir())).toBe(0o700);
    expect(await inDir()).toEqual(['secret']);
  });

  it('is on the card before it takes the place of the one before, for a power cut', async () => {
    const write = vi.spyOn(fs, 'writeFile');
    await saveConnector({ kind: 'cloudflared', token: 'first-secret-first-secret' });
    expect(write).toHaveBeenCalledWith(expect.stringMatching(/\.new$/), expect.any(String), expect.objectContaining({ flush: true }));
    write.mockRestore();
  });

  it('is replaced whole by a newer one', async () => {
    await saveConnector({ kind: 'cloudflared', token: 'first-secret-first-secret' });
    await saveConnector({ kind: 'cloudflared', token: 'second-secret-second-secret' });
    expect((await fs.readFile(helperSecretPath(), 'utf8')).trim()).toBe('second-secret-second-secret');
    expect(await mode(helperSecretPath())).toBe(0o600);
  });

  it('goes when it is removed, and with the folder on stop and remove', async () => {
    await saveConnector({ kind: 'cloudflared', token: 'first-secret-first-secret' });
    await removeConnector();
    expect(await savedConnectorKind()).toBeNull();
    await saveConnector({ kind: 'cloudflared', token: 'first-secret-first-secret' });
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

describe('a helper that comes in an archive', () => {
  const block = (name: string, body: Buffer) => {
    const head = Buffer.alloc(512);
    head.write(name, 0);
    head.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    return Buffer.concat([head, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
  };
  const FOLDER = 'frp_9.9.9_linux_arm64';
  const archive = (program: Buffer) => gzipSync(Buffer.concat([
    block(`${FOLDER}/`, Buffer.alloc(0)), block(`${FOLDER}/frps`, Buffer.alloc(70_000, 'x')), block(`${FOLDER}/frpc`, program), block(`${FOLDER}/LICENSE`, Buffer.from('words')), Buffer.alloc(1024),
  ]));
  const packed = (bytes: Buffer): PinnedHelper => ({
    ...HELPER, asset: 'frpc-linux-arm64', packed: { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), member: `${FOLDER}/frpc` },
  });

  it('is unpacked into place, beside the other one, with nothing left over', async () => {
    await writeHelperFile(pinnedHelperPath(HELPER), 'the other helper').catch(async () => { await fs.mkdir(remoteHelperDir(), { recursive: true }); await writeHelperFile(pinnedHelperPath(HELPER), 'the other helper'); });
    await fs.writeFile(path.join(remoteHelperDir(), 'frpc-linux-arm64-9.9.8'), 'an older one');
    const bytes = archive(BYTES);
    const helper = packed(bytes);
    expect(await fetchPinnedHelper(helper, github(bytes).fetchImpl)).toEqual({ ok: true, path: pinnedHelperPath(helper) });
    expect(await fs.readFile(pinnedHelperPath(helper))).toEqual(BYTES);
    expect(await mode(pinnedHelperPath(helper))).toBe(0o755);
    expect(await checkPinnedHelper(helper)).toBe('real');
    expect(await inDir()).toEqual(['cloudflared-linux-arm64-9.9.9', 'frpc-linux-arm64-9.9.9']);
  });

  it('is refused when the archive is not the real one, before anything in it is read', async () => {
    const bytes = archive(BYTES);
    const other = Buffer.from(bytes);
    other[other.length - 1] ^= 1;
    expect(await fetchPinnedHelper(packed(bytes), github(other).fetchImpl)).toEqual({ ok: false, problem: 'notReal' });
    expect(await inDir()).toEqual([]);
  });

  it('is refused when the program inside is not the pinned one', async () => {
    const bytes = archive(Buffer.from('something else'));
    expect((await fetchPinnedHelper(packed(bytes), github(bytes).fetchImpl)).ok).toBe(false);
    expect(await inDir()).toEqual([]);
  });
});

describe('what the hub was handed for the relays', () => {
  const RELAY = { kind: 'frp', join: 'join.us-1.relay.example', host: 'smith.example', hub: 'hub-12345', passes: { '203.0.113.1': `v1.${'c'.repeat(20)}.${'d'.repeat(20)}` }, pass: `v1.${'a'.repeat(20)}.${'b'.repeat(20)}`, relayAuthority: RELAY_AUTHORITY, passUntil: 9e12 } as const;

  it('takes the place of the other secret, and the other way round, in a file only the hub can read', async () => {
    await saveConnector({ kind: 'cloudflared', token: 'first-secret-first-secret' });
    await saveConnector(RELAY);
    expect(await savedConnectorKind()).toBe('frp');
    expect(await savedRelayConnector()).toEqual(RELAY);
    expect(await inDir()).toEqual(['relay.json']);
    expect(await mode(path.join(remoteHelperDir(), 'relay.json'))).toBe(0o600);
    await saveConnector({ kind: 'cloudflared', token: 'first-secret-first-secret' });
    expect(await savedConnectorKind()).toBe('cloudflared');
    expect(await inDir()).toEqual(['secret']);
  });

  it('goes with every settings file that holds the pass, and leaves the certificate', async () => {
    await saveConnector(RELAY);
    await writeHelperFile(relayLinePath('203.0.113.1'), RELAY.pass);
    await writeHelperFile(path.join(remoteHelperDir(), 'relay-key.pem'), 'key');
    await removeConnector();
    expect(await savedConnectorKind()).toBeNull();
    expect(await inDir()).toEqual(['relay-key.pem']);
  });
});
