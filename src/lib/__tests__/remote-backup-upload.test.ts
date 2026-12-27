import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Writable } from 'node:stream';
import { createOpenStream, type OpenSecret } from '../backup-seal';
import { generateRecoveryCode } from '../backup-recovery-code';
import { createRemoteBackupService } from '../remote-backup-service';
import {
  awayBackupsPastKeep, awayBackupsToMakeRoom, sendBackupAway, type AwaySource,
} from '../remote-backup-upload';
import { STAND_IN_HUB_KEY, STAND_IN_URL, standInBackupService } from './helpers/stand-in-backup-service';

const MB = 1024 * 1024;
const PASSWORD = 'correct horse battery staple';
/** The real settings take a second a slot; these keep the suite quick and are still inside the allowed range. */
const QUICK = { N: 1024, r: 8, p: 1, keylen: 32 as const };

function sourceOf(bytes: Buffer, pictures = false): AwaySource {
  return { bytes: bytes.length, pictures, madeAt: Date.parse('2026-12-21T09:00:00Z'), open: () => Readable.from([bytes]) };
}

async function opened(file: Uint8Array, secret: OpenSecret): Promise<Buffer> {
  const chunks: Buffer[] = [];
  await pipeline(Readable.from([Buffer.from(file)]), createOpenStream(secret), new Writable({
    write(chunk: Buffer, _encoding, done) {
      chunks.push(chunk);
      done();
    },
  }));
  return Buffer.concat(chunks);
}

function rig() {
  const standIn = standInBackupService();
  const service = createRemoteBackupService(STAND_IN_URL, standIn.fetch);
  const waits: number[] = [];
  const send = (source: AwaySource, recoveryCode?: string) => sendBackupAway({
    service,
    hubKey: STAND_IN_HUB_KEY,
    source,
    secrets: { password: PASSWORD, ...(recoveryCode ? { recoveryCode } : {}) },
    hubVersion: '1.17.0',
    wait: async (ms) => { waits.push(ms); },
    seal: { params: QUICK },
  });
  return { standIn, service, send, waits };
}

describe('sending a backup away', () => {
  it('sends a backup in the pieces the service asks for, and what arrives opens with the password or the code', async () => {
    const { standIn, send } = rig();
    const plain = crypto.randomBytes(2 * MB + 12_345);
    const code = generateRecoveryCode();
    const outcome = await send(sourceOf(plain, true), code);
    expect(outcome.ok).toBe(true);

    expect(standIn.calls.filter((call) => call.startsWith('PUT'))).toHaveLength(3);
    const [kept] = standIn.kept();
    expect(outcome).toMatchObject({ id: kept.id, size: kept.size });
    // Nothing readable left the hub.
    expect(Buffer.from(kept.file).includes(plain.subarray(0, 64))).toBe(false);
    expect((await opened(kept.file, { password: PASSWORD })).equals(plain)).toBe(true);
    expect((await opened(kept.file, { recoveryCode: code })).equals(plain)).toBe(true);
    await expect(opened(kept.file, { password: 'not the password' })).rejects.toThrow();
  });

  it('sends a backup that is exactly a whole number of pieces, and one smaller than a piece', async () => {
    const { standIn, send } = rig();
    for (const bytes of [200, MB, 3 * MB]) {
      const plain = crypto.randomBytes(bytes);
      expect((await send(sourceOf(plain))).ok).toBe(true);
      expect((await opened(standIn.kept().find((kept) => kept.size > bytes && kept.size < bytes + 4096)!.file, { password: PASSWORD })).equals(plain)).toBe(true);
    }
  });

  it('sends a piece again after a dropped connection', async () => {
    const { standIn, send, waits } = rig();
    const plain = crypto.randomBytes(MB + 500);
    standIn.dropPieces = 2;
    expect((await send(sourceOf(plain))).ok).toBe(true);
    expect(waits).toHaveLength(2);
    expect((await opened(standIn.kept()[0].file, { password: PASSWORD })).equals(plain)).toBe(true);
  });

  it('gives up after every try, says the service could not be reached and keeps nothing half sent', async () => {
    const { standIn, send } = rig();
    // One piece is tried four times.
    standIn.dropPieces = 4;
    expect(await send(sourceOf(crypto.randomBytes(500)))).toMatchObject({ ok: false, code: 'unreachable' });
    expect(standIn.kept()).toHaveLength(0);
    expect(standIn.calls.at(-1)).toMatch(/^DELETE /);
  });

  it('names a full account, an ended subscription and a hub the service no longer knows', async () => {
    const { standIn, service, send } = rig();
    standIn.limit = 100;
    expect(await send(sourceOf(crypto.randomBytes(500)))).toMatchObject({ ok: false, code: 'no-room' });
    standIn.subscribed = false;
    expect(await send(sourceOf(crypto.randomBytes(500)))).toMatchObject({ ok: false, code: 'plus-needed' });
    const stranger = await sendBackupAway({
      service, hubKey: `hsk_${'z'.repeat(32)}`, source: sourceOf(crypto.randomBytes(500)), secrets: { password: PASSWORD }, hubVersion: '', seal: { params: QUICK },
    });
    expect(stranger).toMatchObject({ ok: false, code: 'not-linked' });
    expect(standIn.calls.filter((call) => call.startsWith('PUT'))).toHaveLength(0);
  });

  it('fails, and frees the room, when the backup turns out bigger than it was measured', async () => {
    const { standIn, send } = rig();
    const plain = crypto.randomBytes(MB + 10);
    const outcome = await send({ ...sourceOf(plain), bytes: MB });
    expect(outcome).toMatchObject({ ok: false, code: 'failed' });
    expect(standIn.kept()).toHaveLength(0);
  });

  it('says so when the backup cannot be read', async () => {
    const { send } = rig();
    const broken: AwaySource = {
      bytes: 500, pictures: false, madeAt: 1,
      open: () => new Readable({ read() { this.destroy(new Error('disk went away')); } }),
    };
    expect(await send(broken)).toMatchObject({ ok: false, code: 'failed', detail: 'disk went away' });
  });
});

describe('which backups a hub deletes', () => {
  const list = [
    { id: 'a', mine: true }, { id: 'x', mine: false }, { id: 'b', mine: true }, { id: 'c', mine: true }, { id: 'y', mine: false },
  ];

  it('keeps its newest and never names another hub\'s', () => {
    expect(awayBackupsPastKeep(list, 2).map((b) => b.id)).toEqual(['c']);
    expect(awayBackupsPastKeep(list, 7)).toEqual([]);
    expect(awayBackupsPastKeep(list, 0).map((b) => b.id)).toEqual(['b', 'c']);
  });

  describe('to make room', () => {
    // Newest first, 10 bytes each: this hub's are a, b, c and d.
    const backups = [
      { id: 'a', mine: true, size: 10 }, { id: 'x', mine: false, size: 10 }, { id: 'b', mine: true, size: 10 },
      { id: 'c', mine: true, size: 10 }, { id: 'd', mine: true, size: 10 }, { id: 'y', mine: false, size: 10 },
    ];
    const ids = (limit: number, size: number, most = 3, kept = backups) =>
      awayBackupsToMakeRoom({ used: kept.reduce((sum, b) => sum + b.size, 0), limit, backups: kept }, size, most)?.map((b) => b.id) ?? null;

    it('names its oldest, and only as many as it takes', () => {
      expect(ids(60, 10)).toEqual(['d']);
      expect(ids(60, 20)).toEqual(['d', 'c']);
      expect(ids(60, 30)).toEqual(['d', 'c', 'b']);
    });

    it('names none when the account already shows room', () => {
      expect(ids(70, 10)).toEqual([]);
    });

    it('names none at all when deleting cannot make the room', () => {
      // Its newest and the other hub's stay, so 30 of 60 is the most it can free.
      expect(ids(60, 31)).toBeNull();
      // Three would do it, but not within the most it may delete for one backup.
      expect(ids(60, 30, 2)).toBeNull();
      expect(ids(15, 10, 3, [{ id: 'a', mine: true, size: 10 }, { id: 'x', mine: false, size: 10 }])).toBeNull();
      expect(ids(5, 10, 3, [])).toBeNull();
    });
  });
});

describe('what the service says about the pieces', () => {
  const start = (partBytes: number, size: number) => createRemoteBackupService(STAND_IN_URL, async () => new Response(
    JSON.stringify({ id: '00000000-0000-4000-8000-000000000001', partBytes, parts: Math.ceil(size / partBytes) }),
    { status: 200 },
  )).start(STAND_IN_HUB_KEY, { size, pictures: false, hubVersion: '1.0.0', madeAt: 1 });

  // One piece is held in memory while it is sent.
  it('is not believed when a piece would be bigger than the service ever asks for', async () => {
    expect(await start(32 * MB, 100 * MB)).toMatchObject({ ok: true, partBytes: 32 * MB, parts: 4 });
    expect(await start(64 * MB, 100 * MB)).toEqual({ ok: false, reason: 'unreachable' });
  });
});
