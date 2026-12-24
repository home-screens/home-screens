import { NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import { parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { ArchiveTooLargeError, openStagedLockedArchive, stagedArchiveIsLocked, stagedArchivePath } from '@/lib/backup-archive';
import { BadPassphraseError, MalformedEnvelopeError } from '@/lib/backup-crypto';
import { RESTORE_FREE_SPACE_MARGIN } from '@/lib/backup-pictures';
import {
  answerStagedArchive, noRoomOnHub, notABackup, refusal, secretsFromBody, wrongBackupSecret, type OpenBody,
} from '@/lib/backup-staged-answer';
import { volumeSpace } from '@/lib/library-files';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

/**
 * Open a staged locked backup with the backup password or the recovery
 * code. Answers what `POST /api/backup/upload` answers for a plain zip, under
 * a new id; a wrong secret answers `backup.wrongSecret` and keeps the staged
 * file, so trying again costs no second upload.
 *
 * Beside the other Home Screens Plus routes while those are held back; a
 * locked file is only ever made by a hub that sends backups there.
 */
export const POST = remoteAccessRoute(async (request) => {
  const body = await parseJsonBody<OpenBody & { id?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const file = stagedArchivePath(body.id);
  const gone = () => refusal(404, 'backup.stagedGone', 'That backup is no longer waiting on the hub. Choose the file again.');
  if (!file) return gone();
  try {
    if (!(await stagedArchiveIsLocked(file))) return notABackup();
  } catch {
    return gone();
  }
  const secrets = await secretsFromBody(body);
  if (secrets === null) return NextResponse.json({ error: 'Send password, recoveryCode or useSaved.' }, { status: 400 });

  const { freeBytes } = await volumeSpace();
  const cap = freeBytes === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, freeBytes - RESTORE_FREE_SPACE_MARGIN);
  for (const secret of secrets) {
    try {
      return await answerStagedArchive(await openStagedLockedArchive(file, secret, cap), secret);
    } catch (err) {
      if (err instanceof BadPassphraseError) continue;
      if (err instanceof ArchiveTooLargeError) return noRoomOnHub();
      if (err instanceof MalformedEnvelopeError) {
        await fs.rm(file, { force: true }).catch(() => {});
        return refusal(400, 'backup.damaged', 'This backup is damaged and cannot be opened.');
      }
      throw err;
    }
  }
  return wrongBackupSecret();
}, 'Failed to open the backup');
