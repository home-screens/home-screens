import crypto from 'crypto';
import { Readable, Writable } from 'stream';
import { pipeline } from 'stream/promises';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEAL_PIECE_BYTES,
  createOpenStream,
  createSealStream,
  isSealedBackup,
  sealedHeaderBytes,
  sealedSize,
  type OpenSecret,
} from '../backup-seal';
import { generateRecoveryCode, normalizeRecoveryCode } from '../backup-recovery-code';
import { BadPassphraseError, DEFAULT_SCRYPT_PARAMS, MalformedEnvelopeError } from '../backup-crypto';
import type { ScryptParams } from '../backup-credentials-types';

const PASSWORD = 'correct horse battery';
/** Quick settings so the suite does not spend its time in scrypt. */
const QUICK: ScryptParams = { N: 1024, r: 8, p: 1, keylen: 32 };
const PIECE = 1024;
const SEALED_PIECE = PIECE + 16;
/** Where the pieces start in a file locked with the password alone. */
const SEALED_PREAMBLE_BYTES = sealedHeaderBytes(1);
/** Where the first slot's scrypt N sits: after the start and the slot's kind byte. */
const SLOT_N_AT = 21 + 1;

async function collect(source: Readable, ...through: NodeJS.ReadWriteStream[]): Promise<Buffer> {
  const out: Buffer[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      out.push(chunk);
      cb();
    },
  });
  await pipeline([source, ...through, sink] as unknown as [Readable, Writable]);
  return Buffer.concat(out);
}

/** Feeds `data` in writes of `step` bytes, so piece edges fall mid-write. */
function inWrites(data: Buffer, step: number): Readable {
  const parts: Buffer[] = [];
  for (let i = 0; i < data.length; i += step) parts.push(data.subarray(i, i + step));
  return Readable.from(parts.length > 0 ? parts : [Buffer.alloc(0)]);
}

async function seal(plain: Buffer, step = 700, recoveryCode?: string): Promise<Buffer> {
  return collect(
    inWrites(plain, step),
    await createSealStream({ password: PASSWORD, recoveryCode }, { pieceBytes: PIECE, params: QUICK }),
  );
}

function open(sealed: Buffer, secret: string | OpenSecret = PASSWORD, step = 333): Promise<Buffer> {
  return collect(inWrites(sealed, step), createOpenStream(typeof secret === 'string' ? { password: secret } : secret));
}

describe('locking a whole backup', () => {
  it.each([0, 1, PIECE - 1, PIECE, PIECE + 1, PIECE * 3, PIECE * 3 + 17])(
    'gives back the same %i bytes',
    async (size) => {
      const plain = crypto.randomBytes(size);
      const sealed = await seal(plain);
      expect(sealed.length).toBe(sealedSize(size, { pieceBytes: PIECE }));
      expect(isSealedBackup(sealed)).toBe(true);
      expect((await open(sealed)).equals(plain)).toBe(true);
    },
  );

  it('opens the same however the bytes arrive', async () => {
    const plain = crypto.randomBytes(PIECE * 4 + 5);
    const sealed = await seal(plain, 1);
    for (const step of [1, 57, SEALED_PIECE, sealed.length]) {
      expect((await open(sealed, PASSWORD, step)).equals(plain)).toBe(true);
    }
  });

  it('never writes the same locked bytes twice', async () => {
    const plain = Buffer.from('the same backup');
    expect((await seal(plain)).equals(await seal(plain))).toBe(false);
  });

  it('does not leave the contents readable', async () => {
    const plain = Buffer.alloc(PIECE * 2, 'chores and notes ');
    expect((await seal(plain)).includes('chores and notes')).toBe(false);
  });

  it('refuses a password that is too short', async () => {
    await expect(createSealStream({ password: 'short' })).rejects.toThrow(/at least/);
  });

  it('says a plain backup is not a locked one', () => {
    expect(isSealedBackup(Buffer.from('{"version":1}'))).toBe(false);
    expect(isSealedBackup(Buffer.from('PK\u0003\u0004'))).toBe(false);
    expect(isSealedBackup(Buffer.alloc(0))).toBe(false);
  });
});

describe('opening a locked backup that is not right', () => {
  it('tells a wrong password before giving anything back', async () => {
    const sealed = await seal(crypto.randomBytes(PIECE * 3));
    const opener = createOpenStream({ password: 'not the password' });
    let gave = 0;
    opener.on('data', (chunk: Buffer) => {
      gave += chunk.length;
    });
    await expect(pipeline(inWrites(sealed, 500), opener)).rejects.toBeInstanceOf(BadPassphraseError);
    expect(gave).toBe(0);
  });

  it('treats a password that differs only in how a letter is written as the same', async () => {
    const sealed = await collect(
      Readable.from([Buffer.from('hello')]),
      await createSealStream({ password: 'caf\u00e9 au lait' }, { pieceBytes: PIECE, params: QUICK }),
    );
    expect((await open(sealed, 'cafe\u0301 au lait')).toString()).toBe('hello');
  });

  it('notices one changed byte in any piece', async () => {
    const sealed = await seal(crypto.randomBytes(PIECE * 3 + 100));
    for (const at of [
      SEALED_PREAMBLE_BYTES,
      SEALED_PREAMBLE_BYTES + SEALED_PIECE + 5,
      SEALED_PREAMBLE_BYTES + SEALED_PIECE * 2 - 1,
      sealed.length - 1,
    ]) {
      const damaged = Buffer.from(sealed);
      damaged[at] ^= 0x01;
      await expect(open(damaged)).rejects.toBeInstanceOf(MalformedEnvelopeError);
    }
  });

  it('notices a file cut short, on a piece edge or inside a piece', async () => {
    const sealed = await seal(crypto.randomBytes(PIECE * 3));
    const edge = SEALED_PREAMBLE_BYTES + SEALED_PIECE * 2;
    for (const length of [edge, edge - 40, sealed.length - 1, SEALED_PREAMBLE_BYTES, 10, 0]) {
      await expect(open(sealed.subarray(0, length))).rejects.toBeInstanceOf(MalformedEnvelopeError);
    }
  });

  it('notices pieces put in another order', async () => {
    const sealed = await seal(crypto.randomBytes(PIECE * 3));
    const first = sealed.subarray(SEALED_PREAMBLE_BYTES, SEALED_PREAMBLE_BYTES + SEALED_PIECE);
    const second = sealed.subarray(SEALED_PREAMBLE_BYTES + SEALED_PIECE, SEALED_PREAMBLE_BYTES + SEALED_PIECE * 2);
    const swapped = Buffer.concat([
      sealed.subarray(0, SEALED_PREAMBLE_BYTES),
      second,
      first,
      sealed.subarray(SEALED_PREAMBLE_BYTES + SEALED_PIECE * 2),
    ]);
    await expect(open(swapped)).rejects.toBeInstanceOf(MalformedEnvelopeError);
  });

  it('notices a piece taken out and bytes added after the end', async () => {
    const sealed = await seal(crypto.randomBytes(PIECE * 3));
    const dropped = Buffer.concat([
      sealed.subarray(0, SEALED_PREAMBLE_BYTES),
      sealed.subarray(SEALED_PREAMBLE_BYTES + SEALED_PIECE),
    ]);
    await expect(open(dropped)).rejects.toBeInstanceOf(MalformedEnvelopeError);
    await expect(open(Buffer.concat([sealed, Buffer.from('more')]))).rejects.toBeInstanceOf(MalformedEnvelopeError);
  });

  it('does not accept the pieces of one locked file inside another', async () => {
    const a = await seal(crypto.randomBytes(PIECE * 2));
    const b = await seal(crypto.randomBytes(PIECE * 2));
    const mixed = Buffer.concat([a.subarray(0, SEALED_PREAMBLE_BYTES), b.subarray(SEALED_PREAMBLE_BYTES)]);
    await expect(open(mixed)).rejects.toBeInstanceOf(MalformedEnvelopeError);
  });

  it('refuses a header edited to claim weaker or absurd settings', async () => {
    const sealed = await seal(crypto.randomBytes(100));
    const weaker = Buffer.from(sealed);
    weaker.writeUInt32BE(512, SLOT_N_AT);
    await expect(open(weaker)).rejects.toBeInstanceOf(BadPassphraseError);

    const huge = Buffer.from(sealed);
    huge.writeUInt32BE(1 << 30, SLOT_N_AT);
    await expect(open(huge)).rejects.toBeInstanceOf(MalformedEnvelopeError);

    const bigPieces = Buffer.from(sealed);
    bigPieces.writeUInt32BE(1 << 30, 9);
    await expect(open(bigPieces)).rejects.toBeInstanceOf(MalformedEnvelopeError);

    const newer = Buffer.from(sealed);
    newer[8] = 2;
    await expect(open(newer)).rejects.toBeInstanceOf(MalformedEnvelopeError);

    for (const slots of [0, 5]) {
      const wrongCount = Buffer.from(sealed);
      wrongCount[20] = slots;
      await expect(open(wrongCount)).rejects.toBeInstanceOf(MalformedEnvelopeError);
    }
  });

  it('refuses a file that is not a locked backup', async () => {
    await expect(open(Buffer.alloc(500, 'x'))).rejects.toBeInstanceOf(MalformedEnvelopeError);
  });
});

describe('the recovery code', () => {
  it('opens a backup locked with one, and so does the password', async () => {
    const code = generateRecoveryCode();
    const plain = crypto.randomBytes(PIECE * 2 + 9);
    const sealed = await seal(plain, 700, code);
    expect(sealed.length).toBe(sealedSize(plain.length, { slots: 2, pieceBytes: PIECE }));
    expect((await open(sealed)).equals(plain)).toBe(true);
    expect((await open(sealed, { recoveryCode: code })).equals(plain)).toBe(true);
  });

  it('opens however a person types it', async () => {
    const code = generateRecoveryCode();
    const sealed = await seal(Buffer.from('hello'), 700, code);
    const typed = `  ${code.toLowerCase().replace(/-/g, ' ')} `;
    expect((await open(sealed, { recoveryCode: typed })).toString()).toBe('hello');
  });

  it('refuses another code, the password typed as a code, and the code typed as the password', async () => {
    const code = generateRecoveryCode();
    const sealed = await seal(Buffer.from('hello'), 700, code);
    await expect(open(sealed, { recoveryCode: generateRecoveryCode() })).rejects.toBeInstanceOf(BadPassphraseError);
    await expect(open(sealed, { recoveryCode: PASSWORD })).rejects.toBeInstanceOf(BadPassphraseError);
    await expect(open(sealed, { password: code })).rejects.toBeInstanceOf(BadPassphraseError);
  });

  it('does not open a backup that was locked without one', async () => {
    const sealed = await seal(Buffer.from('hello'));
    await expect(open(sealed, { recoveryCode: generateRecoveryCode() })).rejects.toBeInstanceOf(BadPassphraseError);
  });

  it('cannot be added to a backup afterwards by someone holding only the file', async () => {
    const plain = crypto.randomBytes(PIECE);
    const sealed = await seal(plain, 700, generateRecoveryCode());
    const theirCode = generateRecoveryCode();
    const theirs = await seal(plain, 700, theirCode);
    const one = sealedHeaderBytes(1);
    const two = sealedHeaderBytes(2);
    const swapped = Buffer.concat([sealed.subarray(0, one), theirs.subarray(one, two), sealed.subarray(two)]);
    await expect(open(swapped)).rejects.toBeInstanceOf(MalformedEnvelopeError);
    await expect(open(swapped, { recoveryCode: theirCode })).rejects.toBeInstanceOf(MalformedEnvelopeError);
  });

  it('refuses to lock with something that is not a recovery code', async () => {
    await expect(createSealStream({ password: PASSWORD, recoveryCode: 'abc' })).rejects.toThrow(/recovery code/);
  });

  it('is five groups of five with no letter that looks like a digit', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const code = generateRecoveryCode();
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
      expect(normalizeRecoveryCode(code)).toBe(code);
      seen.add(code);
    }
    expect(seen.size).toBe(200);
  });

  it('reads look-alike letters as the digits they resemble and refuses the rest', () => {
    expect(normalizeRecoveryCode('oOiIl-00000-00000-00000-00000')).toBe('00111-00000-00000-00000-00000');
    expect(normalizeRecoveryCode('0000000000000000000000000')).toBe('00000-00000-00000-00000-00000');
    expect(normalizeRecoveryCode('00000-00000-00000-00000-0000')).toBeNull();
    expect(normalizeRecoveryCode('00000-00000-00000-00000-0000U')).toBeNull();
    expect(normalizeRecoveryCode('')).toBeNull();
  });
});

describe('a large backup', () => {
  it('goes through at the real settings a piece at a time', async () => {
    const total = 96 * 1024 * 1024;
    const block = crypto.randomBytes(64 * 1024);
    const hashIn = crypto.createHash('sha256');
    const hashOut = crypto.createHash('sha256');
    let sent = 0;
    const source = new Readable({
      read() {
        if (sent >= total) return void this.push(null);
        sent += block.length;
        hashIn.update(block);
        this.push(block);
      },
    });
    let largest = 0;
    let received = 0;
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        largest = Math.max(largest, chunk.length);
        received += chunk.length;
        hashOut.update(chunk);
        cb();
      },
    });
    await pipeline(source, await createSealStream({ password: PASSWORD }), createOpenStream({ password: PASSWORD }), sink);

    expect(received).toBe(total);
    expect(hashOut.digest('hex')).toBe(hashIn.digest('hex'));
    expect(largest).toBeLessThanOrEqual(DEFAULT_SEAL_PIECE_BYTES);
  }, 60_000);

  // A password is what somebody holding the file would guess at.
  it('makes a guess at the password cost more than the keys in a backup do, and still opens a file locked the earlier way', async () => {
    const plain = Buffer.from('a backup');
    const code = generateRecoveryCode();
    const sealed = await collect(Readable.from([plain]), await createSealStream({ password: PASSWORD, recoveryCode: code }));
    expect(sealed.readUInt32BE(SLOT_N_AT)).toBe(65536);
    expect(sealed.readUInt32BE(SLOT_N_AT + sealedHeaderBytes(2) - sealedHeaderBytes(1))).toBe(DEFAULT_SCRYPT_PARAMS.N);
    await expect(open(sealed)).resolves.toEqual(plain);
    await expect(open(sealed, { recoveryCode: code })).resolves.toEqual(plain);

    const earlier = await collect(Readable.from([plain]), await createSealStream({ password: PASSWORD }, { params: DEFAULT_SCRYPT_PARAMS }));
    expect(earlier.readUInt32BE(SLOT_N_AT)).toBe(32768);
    await expect(open(earlier)).resolves.toEqual(plain);
  });
});
