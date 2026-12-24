/**
 * Opening a backup kept away from home once, and its keys with it.
 *
 * Such a backup has two locks: the whole file (`backup-seal.ts`), opened by
 * the backup password or the recovery code, and the keys section inside it,
 * locked with the backup password alone like the keys in every backup. So
 * that the recovery code gets the keys back too, the file carries a note
 * inside the outer lock: the backup password, locked with the recovery code
 * the same way the keys section is locked with the password. The service
 * that keeps the file never sees the note, and somebody holding the opened
 * file without the code can do nothing with it. Backups kept on the hub, in
 * the storage folder or saved as a file have no note.
 *
 * The note is the zip's own comment, the one part of a finished zip that can
 * be added without writing the file again: a backup with pictures is
 * streamed from disk and can be gigabytes. A hub that does not know the note
 * reads the zip as it always did.
 */
import { promises as fs } from 'fs';
import type { Readable } from 'stream';
import { Transform } from 'stream';
import { decryptCredentials, encryptCredentials } from './backup-crypto';
import { isEncryptedEnvelope } from './backup-credentials-types';
import { normalizeRecoveryCode } from './backup-recovery-code';
import type { OpenSecret } from './backup-seal';

/** The end of a zip with no comment: a fixed 22 bytes, the last two the comment's length. */
const ZIP_END_BYTES = 22;
const ZIP_END_MARK = 0x06054b50;
const LENGTH_BYTES = 2;
const MAX_COMMENT_BYTES = 0xffff;

export async function noteForRecoveryCode(backupPassword: string, recoveryCode: string): Promise<string> {
  const code = normalizeRecoveryCode(recoveryCode);
  if (!code) throw new Error('Unusable recovery code');
  return JSON.stringify(await encryptCredentials({ autoBackup: { backupPassword } }, code));
}

interface ZipSource {
  bytes: number;
  open(): Readable;
  /** The file it is read from, when it is one on disk. */
  file?: string;
}

/** The last bytes of a zip. */
async function endOf(source: ZipSource): Promise<Buffer> {
  if (source.file) {
    const handle = await fs.open(source.file, 'r');
    try {
      const end = Buffer.alloc(ZIP_END_BYTES);
      const { bytesRead } = await handle.read(end, 0, end.length, Math.max(0, source.bytes - ZIP_END_BYTES));
      return end.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }
  const chunks: Buffer[] = [];
  for await (const chunk of source.open()) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).subarray(-ZIP_END_BYTES);
}

/**
 * The same zip with `note` as its comment, its new size known up front. A
 * zip that does not end the way ours do is handed back as it was: a backup
 * whose keys need the password beats no backup.
 */
export async function zipWithNote<T extends ZipSource>(source: T, note: string): Promise<T> {
  const comment = Buffer.from(note, 'latin1');
  const end = await endOf(source);
  const plainEnd = end.length === ZIP_END_BYTES && end.readUInt32LE(0) === ZIP_END_MARK && end.readUInt16LE(ZIP_END_BYTES - LENGTH_BYTES) === 0;
  if (!plainEnd || comment.length > MAX_COMMENT_BYTES) return source;

  const length = Buffer.alloc(LENGTH_BYTES);
  length.writeUInt16LE(comment.length, 0);
  const keep = source.bytes - LENGTH_BYTES;
  return {
    ...source,
    bytes: source.bytes + comment.length,
    open: () => {
      let seen = 0;
      const plain = source.open();
      const noted = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          const room = Math.max(0, keep - seen);
          seen += chunk.length;
          callback(null, chunk.subarray(0, room));
        },
        flush(callback) {
          // A file that changed size since it was measured is caught by the sender, which counts the bytes.
          this.push(seen === source.bytes ? Buffer.concat([length, comment]) : null);
          callback();
        },
      });
      plain.on('error', (err) => noted.destroy(err));
      noted.on('close', () => plain.destroy());
      return plain.pipe(noted);
    },
  };
}

/**
 * The password that opens the keys section of a backup just opened with
 * `secret`, or null when that secret does not lead to one: a backup from
 * before the note, or one whose keys were locked with an earlier password.
 * Tried on the keys themselves, so an answer is always a password that works.
 */
export async function keysPasswordFor(credentials: unknown, comment: string, secret: OpenSecret): Promise<string | null> {
  if (!isEncryptedEnvelope(credentials)) return null;
  try {
    const password = 'password' in secret ? secret.password : await passwordFromNote(comment, secret.recoveryCode);
    if (!password) return null;
    await decryptCredentials(credentials, password);
    return password;
  } catch {
    return null;
  }
}

async function passwordFromNote(comment: string, recoveryCode: string): Promise<string | undefined> {
  const code = normalizeRecoveryCode(recoveryCode);
  const note: unknown = comment ? JSON.parse(comment) : null;
  if (!code || !isEncryptedEnvelope(note)) return undefined;
  return (await decryptCredentials(note, code)).autoBackup?.backupPassword;
}

// ── Between opening a backup and restoring it ────────────────────────

/** As long as a staged backup waits for its restore. */
const REMEMBER_MS = 15 * 60_000;

// On globalThis: the route that opens a backup and the one that restores it
// can hold separate copies of this module.
const key = Symbol.for('home-screens.backup-keys-password.v1');
const globals = globalThis as typeof globalThis & { [key]?: Map<string, { password: string; until: number }> };
const remembered = globals[key] ??= new Map();

/** Keep the password for the staged backup `id`, in memory only and never answered to a browser. */
export function rememberKeysPassword(id: string, password: string): void {
  remembered.set(id, { password, until: Date.now() + REMEMBER_MS });
  setTimeout(() => {
    if ((remembered.get(id)?.until ?? 0) <= Date.now()) remembered.delete(id);
  }, REMEMBER_MS + 1000).unref?.();
}

export function rememberedKeysPassword(id: unknown): string | undefined {
  const entry = typeof id === 'string' ? remembered.get(id) : undefined;
  return entry && entry.until > Date.now() ? entry.password : undefined;
}

export function forgetKeysPassword(id: unknown): void {
  if (typeof id === 'string') remembered.delete(id);
}
