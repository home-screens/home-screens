/**
 * What the hub answers once a backup is staged for a restore, wherever it
 * came from: a zip posted from a browser, a locked file opened with its
 * password, or a backup fetched from Home Screens Plus. The editor and the
 * phone run the same prompts from it (the keys' password, the missing
 * icons) and then post `{ _archive: id }`.
 */
import { promises as fs } from 'fs';
import { NextResponse } from 'next/server';
import { inspectRestoreArchive, stagedArchivePath } from './backup-archive';
import { MAX_RESTORE_BYTES } from './backup-limits';
import { summarizeBundle } from './backup-summary';
import { RefusalError, refusalBody } from './refusal';
import { readAutoBackupSecrets } from './auto-backup-secrets';
import type { OpenSecret } from './backup-seal';
import { keysPasswordFor, rememberKeysPassword } from './backup-key-note';

export function refusal(status: number, code: string, message: string): NextResponse {
  return NextResponse.json(refusalBody(new RefusalError(status, code, message)), { status });
}

export const notABackup = () => refusal(400, 'backup.notABackup', 'That file is not a Home Screens backup.');
export const noRoomOnHub = () => refusal(413, 'backup.noRoom', 'Not enough space on the hub for this backup.');
export const wrongBackupSecret = () => refusal(400, 'backup.wrongSecret', 'That password or recovery code does not open this backup.');

/**
 * `{ id, ...what it holds }` for a staged zip, or the refusal for a file that
 * is not a backup (which is removed). `openedWith` is what just opened a
 * locked one: when it opens the keys inside too, the hub remembers that for
 * the restore and answers `keysUnlocked`, so nobody is asked a second time.
 */
export async function answerStagedArchive(id: string, openedWith?: OpenSecret): Promise<NextResponse> {
  const file = stagedArchivePath(id)!;
  const inspected = await inspectRestoreArchive(file, MAX_RESTORE_BYTES);
  let bundle: Record<string, unknown> | null = null;
  if (inspected) {
    try {
      const parsed: unknown = JSON.parse(inspected.bundleText);
      if (parsed && typeof parsed === 'object' && (parsed as { _type?: unknown })._type === 'home-screens-backup') {
        bundle = parsed as Record<string, unknown>;
      }
    } catch { /* answered below */ }
  }
  if (!inspected || !bundle) {
    await fs.rm(file, { force: true }).catch(() => {});
    return notABackup();
  }
  const summary = summarizeBundle(bundle, inspected);
  if (!openedWith || !summary.credentialsEncrypted) return NextResponse.json({ id, ...summary });
  const password = await keysPasswordFor(bundle.credentials, inspected.comment, openedWith);
  if (password) rememberKeysPassword(id, password);
  return NextResponse.json({ id, ...summary, keysUnlocked: password !== null });
}

/** How a request says what to open a locked backup with. */
export interface OpenBody {
  password?: unknown;
  recoveryCode?: unknown;
  /** Try what this hub has saved: its backup password, then its recovery code. */
  useSaved?: unknown;
}

const MAX_SECRET = 500;

/** What the body offers to open a locked backup with, in the order to try them, or null when it offers nothing usable. */
export async function secretsFromBody(body: OpenBody): Promise<OpenSecret[] | null> {
  if (typeof body.password === 'string' && body.password && body.password.length <= MAX_SECRET) return [{ password: body.password }];
  if (typeof body.recoveryCode === 'string' && body.recoveryCode && body.recoveryCode.length <= MAX_SECRET) return [{ recoveryCode: body.recoveryCode }];
  if (body.useSaved === true) {
    const saved = await readAutoBackupSecrets();
    return [
      ...(saved.backupPassword ? [{ password: saved.backupPassword }] : []),
      ...(saved.recoveryCode ? [{ recoveryCode: saved.recoveryCode }] : []),
    ];
  }
  return null;
}
