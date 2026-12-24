import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeBackupArchive, inspectRestoreArchive } from '../backup-archive';
import { encryptCredentials } from '../backup-crypto';
import { forgetKeysPassword, keysPasswordFor, noteForRecoveryCode, rememberKeysPassword, rememberedKeysPassword, zipWithNote } from '../backup-key-note';
import { generateRecoveryCode } from '../backup-recovery-code';

const PASSWORD = 'correct horse battery staple';
const BUNDLE = { _type: 'home-screens-backup', config: { screens: [] } };
const LIMIT = 1024 * 1024;

async function bytesOf(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
/** The same bytes in pieces of `size`, the way a disk hands them over. */
const pieces = (bytes: Buffer, size: number) => () => Readable.from(
  Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.subarray(i * size, (i + 1) * size)),
);
async function inspect(bytes: Buffer) {
  const file = path.join(process.cwd(), 'data', 'noted.zip');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return inspectRestoreArchive(file, LIMIT);
}

afterEach(() => { vi.useRealTimers(); });

describe('zipWithNote', () => {
  it.each([1, 7, 64 * 1024])('adds the note, sized up front, to a zip that still reads the same (pieces of %i)', async (size) => {
    const zip = await bytesOf(composeBackupArchive(BUNDLE, []));
    const noted = await zipWithNote({ bytes: zip.length, open: pieces(zip, size) }, 'a note');
    const bytes = await bytesOf(noted.open());
    expect(bytes.length).toBe(noted.bytes);
    const read = await inspect(bytes);
    expect(read?.comment).toBe('a note');
    expect(JSON.parse(read!.bundleText)).toEqual(BUNDLE);
  });

  it('reads only the end of a zip on disk to add it', async () => {
    const zip = await bytesOf(composeBackupArchive(BUNDLE, []));
    const file = path.join(process.cwd(), 'data', 'plain.zip');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, zip);
    const open = vi.fn(pieces(zip, 100));
    const noted = await zipWithNote({ bytes: zip.length, file, open }, 'a note');
    expect(open).not.toHaveBeenCalled();
    expect((await inspect(await bytesOf(noted.open())))?.comment).toBe('a note');
  });

  it('leaves alone what does not end like one of our zips', async () => {
    const source = { bytes: 40, open: pieces(Buffer.alloc(40, 1), 40) };
    expect(await zipWithNote(source, 'a note')).toBe(source);
  });
});

describe('keysPasswordFor', () => {
  it('finds the password through the code, however the code is typed, and through nothing else', async () => {
    const code = generateRecoveryCode();
    const keys = await encryptCredentials({ autoBackup: { backupPassword: PASSWORD } }, PASSWORD);
    const note = await noteForRecoveryCode(PASSWORD, code);
    // Whoever holds the opened file without the code learns nothing from the note.
    expect(note).not.toContain(PASSWORD);

    expect(await keysPasswordFor(keys, note, { recoveryCode: code.toLowerCase().replace(/-/g, ' ') })).toBe(PASSWORD);
    expect(await keysPasswordFor(keys, note, { password: PASSWORD })).toBe(PASSWORD);
    expect(await keysPasswordFor(keys, note, { recoveryCode: generateRecoveryCode() })).toBeNull();
    expect(await keysPasswordFor(keys, note, { password: 'not it' })).toBeNull();
  });

  it('is null for a backup from before the note, a damaged note, and keys locked with another password', async () => {
    const code = generateRecoveryCode();
    const keys = await encryptCredentials({ autoBackup: { backupPassword: 'an earlier one' } }, 'an earlier one');
    expect(await keysPasswordFor(keys, '', { recoveryCode: code })).toBeNull();
    expect(await keysPasswordFor(keys, 'not json', { recoveryCode: code })).toBeNull();
    expect(await keysPasswordFor(keys, await noteForRecoveryCode(PASSWORD, code), { recoveryCode: code })).toBeNull();
  });
});

describe('remembering it for the restore', () => {
  it('lasts until the restore or a quarter of an hour, for that one backup', () => {
    vi.useFakeTimers();
    rememberKeysPassword('one', PASSWORD);
    expect(rememberedKeysPassword('one')).toBe(PASSWORD);
    expect(rememberedKeysPassword('two')).toBeUndefined();
    expect(rememberedKeysPassword({ id: 'one' })).toBeUndefined();
    forgetKeysPassword('one');
    expect(rememberedKeysPassword('one')).toBeUndefined();

    rememberKeysPassword('one', PASSWORD);
    vi.advanceTimersByTime(16 * 60_000);
    expect(rememberedKeysPassword('one')).toBeUndefined();
  });
});
