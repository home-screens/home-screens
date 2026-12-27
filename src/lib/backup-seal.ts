/**
 * Locks a whole backup file, as a stream, so that it opens with the backup
 * password or with the family's recovery code.
 *
 * `backup-crypto.ts` seals the keys section, a small JSON value held in
 * memory. A whole backup can be a zip of several gigabytes of pictures, so
 * this one works a piece at a time and never holds the file.
 *
 * The file is locked with a random key made for that file alone. The key is
 * stored in the header once per way of opening (a "slot"), each time wrapped
 * under a key derived from that secret by scrypt, with the settings written
 * in the slot (the keys section's for the recovery code, costlier ones for
 * the password):
 *
 *   start    magic (8) | version (1) | piece size (4) | nonce prefix (7)
 *            | slot count (1)                                    21 bytes
 *   slot     kind (1) | N (4) | r (1) | p (1) | salt (16)
 *            | wrap nonce (12) | wrapped key (32) | tag (16)     83 bytes each
 *   pieces   ciphertext | tag (16), one after another
 *
 * Each piece is AES-256-GCM under the file key with the nonce
 * `prefix | piece number (4) | kind (1)` and the whole header, slots
 * included, as additional authenticated data. Every piece but the last holds
 * exactly `piece size` bytes and has kind 0; the last holds 0 to `piece size`
 * bytes and has kind 1. That is what makes the damage below detectable:
 *
 * - a changed byte fails that piece's tag,
 * - pieces swapped or dropped fail because the number is in the nonce,
 * - a file cut short fails because its last piece was not sealed as the last,
 * - a slot swapped in from elsewhere, or a header edited in any way, fails
 *   every piece.
 *
 * A wrong password fails at its slot, before a single byte is given back,
 * so it can be told apart from a damaged file.
 *
 * Opening is a stream too, so bytes come out before the end of the file has
 * been checked. A caller must not act on them until the stream finishes
 * without an error: write to a scratch file, then use it.
 */

import crypto from 'crypto';
import { Transform, type TransformCallback } from 'stream';
import type { ScryptParams } from './backup-credentials-types';
import { MIN_PASSPHRASE_LENGTH } from './backup-credentials-types';
import {
  BadPassphraseError,
  DEFAULT_SCRYPT_PARAMS,
  MalformedEnvelopeError,
  deriveKey,
  validateParams,
} from './backup-crypto';
import { normalizeRecoveryCode } from './backup-recovery-code';

const MAGIC = Buffer.from('HSBKSEAL', 'ascii');
const VERSION = 1;
const NONCE_PREFIX_BYTES = 7;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const WRAP_NONCE_BYTES = 12;

const START_BYTES = MAGIC.length + 1 + 4 + NONCE_PREFIX_BYTES + 1;
/** The part of a slot that says how its key is derived; bound into the wrap. */
const SLOT_HEAD_BYTES = 1 + 4 + 1 + 1 + SALT_BYTES;
const SLOT_BYTES = SLOT_HEAD_BYTES + WRAP_NONCE_BYTES + KEY_BYTES + TAG_BYTES;
const MAX_SLOTS = 4;

export const DEFAULT_SEAL_PIECE_BYTES = 1024 * 1024;
/** A sealed file is untrusted input and the piece size is a memory multiplier. */
const MIN_PIECE_BYTES = 1024;
const MAX_PIECE_BYTES = 8 * 1024 * 1024;

const KIND_MORE = 0;
const KIND_LAST = 1;
const MAX_PIECES = 0xffffffff;

const SLOT_PASSWORD = 1;
const SLOT_RECOVERY_CODE = 2;

/**
 * A password is the one way in that a person made up, so each guess at it
 * costs twice the memory and time of the settings the keys in a backup use.
 * The recovery code is random and long and gains nothing from more. Every
 * slot names its own settings, so a file locked before this still opens.
 */
const SEAL_PASSWORD_SCRYPT_PARAMS: ScryptParams = { ...DEFAULT_SCRYPT_PARAMS, N: 65536 };

/** What a backup is locked with. The recovery code is a second way in. */
export interface SealSecrets {
  password: string;
  recoveryCode?: string;
}

/** What someone opening a backup has in hand: one or the other. */
export type OpenSecret = { password: string } | { recoveryCode: string };

export interface SealOptions {
  pieceBytes?: number;
  params?: ScryptParams;
}

/** Whether these first bytes of a file say it is a locked backup. */
export function isSealedBackup(firstBytes: Uint8Array): boolean {
  return (
    firstBytes.length >= MAGIC.length &&
    Buffer.from(firstBytes.buffer, firstBytes.byteOffset, MAGIC.length).equals(MAGIC)
  );
}

/** How many bytes sit in front of the first piece. */
export function sealedHeaderBytes(slots: number): number {
  return START_BYTES + slots * SLOT_BYTES;
}

/** How big a file of `plainBytes` is once locked. */
export function sealedSize(
  plainBytes: number,
  { slots = 1, pieceBytes = DEFAULT_SEAL_PIECE_BYTES }: { slots?: number; pieceBytes?: number } = {},
): number {
  const pieces = Math.max(1, Math.ceil(plainBytes / pieceBytes));
  return sealedHeaderBytes(slots) + plainBytes + pieces * TAG_BYTES;
}

function pieceNonce(prefix: Buffer, counter: number, kind: number): Buffer {
  const out = Buffer.alloc(12);
  prefix.copy(out, 0);
  out.writeUInt32BE(counter, NONCE_PREFIX_BYTES);
  out[11] = kind;
  return out;
}

async function makeSlot(kind: number, secret: string, fileKey: Buffer, params: ScryptParams): Promise<Buffer> {
  const slot = Buffer.alloc(SLOT_BYTES);
  let at = slot.writeUInt8(kind, 0);
  at = slot.writeUInt32BE(params.N, at);
  at = slot.writeUInt8(params.r, at);
  at = slot.writeUInt8(params.p, at);
  const salt = crypto.randomBytes(SALT_BYTES);
  at += salt.copy(slot, at);
  const nonce = crypto.randomBytes(WRAP_NONCE_BYTES);
  at += nonce.copy(slot, at);

  const wrapKey = await deriveKey(secret, salt, params);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrapKey, nonce);
  cipher.setAAD(slot.subarray(0, SLOT_HEAD_BYTES));
  at += Buffer.concat([cipher.update(fileKey), cipher.final()]).copy(slot, at);
  cipher.getAuthTag().copy(slot, at);
  return slot;
}

/** The file key out of one slot, or null when this secret does not open it. */
async function openSlot(slot: Buffer, secret: string): Promise<Buffer | null> {
  const params: ScryptParams = {
    N: slot.readUInt32BE(1),
    r: slot.readUInt8(5),
    p: slot.readUInt8(6),
    keylen: 32,
  };
  const salt = slot.subarray(7, SLOT_HEAD_BYTES);
  const nonce = slot.subarray(SLOT_HEAD_BYTES, SLOT_HEAD_BYTES + WRAP_NONCE_BYTES);
  const wrapped = slot.subarray(SLOT_HEAD_BYTES + WRAP_NONCE_BYTES, SLOT_BYTES - TAG_BYTES);

  const wrapKey = await deriveKey(secret, salt, params);
  const decipher = crypto.createDecipheriv('aes-256-gcm', wrapKey, nonce);
  decipher.setAAD(slot.subarray(0, SLOT_HEAD_BYTES));
  decipher.setAuthTag(slot.subarray(SLOT_BYTES - TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(wrapped), decipher.final()]);
  } catch {
    return null;
  }
}

function slotParamsAreSafe(slot: Buffer): void {
  const kind = slot.readUInt8(0);
  if (kind !== SLOT_PASSWORD && kind !== SLOT_RECOVERY_CODE) throw new MalformedEnvelopeError();
  validateParams({ N: slot.readUInt32BE(1), r: slot.readUInt8(5), p: slot.readUInt8(6), keylen: 32 });
}

/**
 * Gathers written bytes and hands back pieces of a set size, always keeping
 * at least one byte behind until the end, so the piece that turns out to be
 * the last one is never given out as an ordinary one.
 */
class PieceBuffer {
  private parts: Buffer[] = [];
  private total = 0;

  get length(): number {
    return this.total;
  }

  push(chunk: Buffer): void {
    if (chunk.length === 0) return;
    this.parts.push(chunk);
    this.total += chunk.length;
  }

  private joined(): Buffer {
    return this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts, this.total);
  }

  private keep(rest: Buffer): void {
    this.parts = rest.length > 0 ? [rest] : [];
    this.total = rest.length;
  }

  /** Every whole piece that is certainly not the last. */
  takeWhole(size: number): Buffer[] {
    if (this.total <= size) return [];
    let all = this.joined();
    const out: Buffer[] = [];
    while (all.length > size) {
      out.push(all.subarray(0, size));
      all = all.subarray(size);
    }
    this.keep(all);
    return out;
  }

  /** The first `n` bytes without taking them, or null when fewer are held. */
  peek(n: number): Buffer | null {
    if (this.total < n) return null;
    const all = this.joined();
    this.keep(all);
    return all.subarray(0, n);
  }

  /** The first `n` bytes, or null when fewer are held. */
  takeExactly(n: number): Buffer | null {
    const front = this.peek(n);
    if (!front) return null;
    this.keep(this.joined().subarray(n));
    return front;
  }

  takeRest(): Buffer {
    const all = this.joined();
    this.keep(Buffer.alloc(0));
    return all;
  }
}

function asError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * A stream that takes a backup file and gives back the locked file.
 * Resolves once the keys are derived, which takes a moment on a Pi.
 */
export async function createSealStream(secrets: SealSecrets, options: SealOptions = {}): Promise<Transform> {
  if (secrets.password.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSPHRASE_LENGTH} characters`);
  }
  let recoveryCode: string | null = null;
  if (secrets.recoveryCode !== undefined) {
    recoveryCode = normalizeRecoveryCode(secrets.recoveryCode);
    if (!recoveryCode) throw new Error('Unusable recovery code');
  }
  const pieceBytes = options.pieceBytes ?? DEFAULT_SEAL_PIECE_BYTES;
  if (!Number.isInteger(pieceBytes) || pieceBytes < MIN_PIECE_BYTES || pieceBytes > MAX_PIECE_BYTES) {
    throw new Error('Unusable piece size');
  }
  const passwordParams = options.params ?? SEAL_PASSWORD_SCRYPT_PARAMS;
  const codeParams = options.params ?? DEFAULT_SCRYPT_PARAMS;
  validateParams(passwordParams);
  validateParams(codeParams);

  const fileKey = crypto.randomBytes(KEY_BYTES);
  const prefix = crypto.randomBytes(NONCE_PREFIX_BYTES);
  const slots = [await makeSlot(SLOT_PASSWORD, secrets.password, fileKey, passwordParams)];
  if (recoveryCode) slots.push(await makeSlot(SLOT_RECOVERY_CODE, recoveryCode, fileKey, codeParams));

  const start = Buffer.alloc(START_BYTES);
  let at = MAGIC.copy(start, 0);
  at = start.writeUInt8(VERSION, at);
  at = start.writeUInt32BE(pieceBytes, at);
  at += prefix.copy(start, at);
  start.writeUInt8(slots.length, at);
  const header = Buffer.concat([start, ...slots]);

  const held = new PieceBuffer();
  let counter = 0;
  let wroteHeader = false;

  // Given out as two writes, body then tag, to save copying every piece once more.
  const sealPiece = (out: Transform, plain: Buffer, kind: number): void => {
    if (counter >= MAX_PIECES) throw new Error('This backup is too big to lock');
    const cipher = crypto.createCipheriv('aes-256-gcm', fileKey, pieceNonce(prefix, counter, kind));
    counter += 1;
    cipher.setAAD(header);
    if (plain.length > 0) out.push(cipher.update(plain));
    cipher.final();
    out.push(cipher.getAuthTag());
  };

  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      try {
        if (!wroteHeader) {
          this.push(header);
          wroteHeader = true;
        }
        held.push(chunk);
        for (const piece of held.takeWhole(pieceBytes)) sealPiece(this, piece, KIND_MORE);
        callback();
      } catch (err) {
        callback(asError(err));
      }
    },
    flush(callback: TransformCallback) {
      try {
        if (!wroteHeader) this.push(header);
        sealPiece(this, held.takeRest(), KIND_LAST);
        callback();
      } catch (err) {
        callback(asError(err));
      }
    },
  });
}

interface OpenState {
  fileKey: Buffer;
  header: Buffer;
  prefix: Buffer;
  pieceBytes: number;
}

/** How long the header is, from its first bytes; null until enough arrived. */
function headerLength(held: PieceBuffer): number | null {
  const start = held.peek(START_BYTES);
  if (!start) return null;
  if (!isSealedBackup(start) || start.readUInt8(MAGIC.length) !== VERSION) throw new MalformedEnvelopeError();
  const slots = start.readUInt8(START_BYTES - 1);
  if (slots < 1 || slots > MAX_SLOTS) throw new MalformedEnvelopeError();
  return sealedHeaderBytes(slots);
}

async function readHeader(header: Buffer, secret: OpenSecret): Promise<OpenState> {
  const pieceBytes = header.readUInt32BE(MAGIC.length + 1);
  if (pieceBytes < MIN_PIECE_BYTES || pieceBytes > MAX_PIECE_BYTES) throw new MalformedEnvelopeError();
  const prefix = header.subarray(MAGIC.length + 5, MAGIC.length + 5 + NONCE_PREFIX_BYTES);

  const slots: Buffer[] = [];
  for (let at = START_BYTES; at < header.length; at += SLOT_BYTES) slots.push(header.subarray(at, at + SLOT_BYTES));
  // Every slot is checked before any key is derived: the settings are a
  // memory multiplier whichever slot they sit in.
  slots.forEach(slotParamsAreSafe);

  let wantKind: number;
  let value: string | null;
  if ('password' in secret) {
    wantKind = SLOT_PASSWORD;
    value = secret.password;
  } else {
    wantKind = SLOT_RECOVERY_CODE;
    value = normalizeRecoveryCode(secret.recoveryCode);
  }
  if (value !== null) {
    for (const slot of slots) {
      if (slot.readUInt8(0) !== wantKind) continue;
      const fileKey = await openSlot(slot, value);
      if (fileKey) return { fileKey, header, prefix: Buffer.from(prefix), pieceBytes };
    }
  }
  // A wrong secret, a backup with no slot of that kind and an edited slot
  // all look the same here, as they do for the keys section.
  throw new BadPassphraseError();
}

/** The most bytes the part in front of the first piece can take: enough of a file to try a secret on. */
export const SEALED_START_MAX_BYTES = START_BYTES + MAX_SLOTS * SLOT_BYTES;

/**
 * Try a secret on the start of a locked file, before the rest of it is
 * fetched or read. Throws `BadPassphraseError` when the secret does not
 * open it and `MalformedEnvelopeError` when these bytes are not the start
 * of a locked backup.
 */
export async function checkSealedSecret(firstBytes: Uint8Array, secret: OpenSecret): Promise<void> {
  const held = new PieceBuffer();
  held.push(Buffer.from(firstBytes.buffer, firstBytes.byteOffset, firstBytes.byteLength));
  const length = headerLength(held);
  const header = length === null ? null : held.takeExactly(length);
  if (!header) throw new MalformedEnvelopeError();
  await readHeader(Buffer.from(header), secret);
}

/**
 * A stream that takes a locked file and gives back the backup inside.
 * Fails with `BadPassphraseError` before giving anything back when the
 * password or recovery code is wrong, and with `MalformedEnvelopeError` when
 * the file is damaged, cut short or not a locked backup at all.
 */
export function createOpenStream(secret: OpenSecret): Transform {
  const held = new PieceBuffer();
  let state: OpenState | null = null;
  let counter = 0;

  const openPiece = (sealed: Buffer, kind: number): Buffer => {
    const s = state as OpenState;
    if (sealed.length < TAG_BYTES || counter >= MAX_PIECES) throw new MalformedEnvelopeError();
    const body = sealed.subarray(0, sealed.length - TAG_BYTES);
    const decipher = crypto.createDecipheriv('aes-256-gcm', s.fileKey, pieceNonce(s.prefix, counter, kind));
    counter += 1;
    decipher.setAAD(s.header);
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    try {
      const plain = decipher.update(body);
      decipher.final();
      return plain;
    } catch {
      throw new MalformedEnvelopeError();
    }
  };

  return new Transform({
    transform(chunk: Buffer, _encoding, callback: TransformCallback) {
      (async () => {
        held.push(chunk);
        if (!state) {
          const length = headerLength(held);
          const header = length === null ? null : held.takeExactly(length);
          if (!header) return;
          state = await readHeader(Buffer.from(header), secret);
        }
        for (const piece of held.takeWhole(state.pieceBytes + TAG_BYTES)) {
          this.push(openPiece(piece, KIND_MORE));
        }
      })().then(() => callback(), (err) => callback(asError(err)));
    },
    flush(callback: TransformCallback) {
      try {
        if (!state) throw new MalformedEnvelopeError();
        this.push(openPiece(held.takeRest(), KIND_LAST));
        callback();
      } catch (err) {
        callback(asError(err));
      }
    },
  });
}
