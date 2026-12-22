import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { withAuth } from '@/lib/api-utils';
import { volumeSpace } from '@/lib/library-files';
import {
  ArchiveTooLargeError,
  stageRestoreArchive,
  stagedArchiveIsLocked,
  stagedArchivePath,
  sweepStagedArchives,
} from '@/lib/backup-archive';
import { RESTORE_FREE_SPACE_MARGIN } from '@/lib/backup-pictures';
import { answerStagedArchive, noRoomOnHub } from '@/lib/backup-staged-answer';

export const dynamic = 'force-dynamic';

/**
 * Stage a zip backup for `POST /api/backup`. The whole archive lands on the
 * hub in this one request; the answer tells the editor or the phone what
 * the backup holds, so they can run the same prompts they run for a JSON
 * backup (the password, the missing icons, the plaintext keys) without
 * downloading the bundle, and then post a tiny `{ _archive: id }` body. A
 * wrong password costs a re-post, never a re-upload.
 *
 * A locked backup (one downloaded from Home Screens Plus) is staged the
 * same way and answered as `{ id, locked: true }`: nothing in it can be read
 * until `POST /api/remote-access/backups/open` opens it with the backup password or
 * the recovery code.
 */
export const POST = withAuth(async (request: NextRequest) => {
  await sweepStagedArchives();
  // The archive needs room on the volume the library sits on, plus a margin
  // for the pictures to be copied out of it.
  const { freeBytes } = await volumeSpace();
  const cap = freeBytes === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, freeBytes - RESTORE_FREE_SPACE_MARGIN);
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > cap) return noRoomOnHub();

  let id: string;
  try {
    id = await stageRestoreArchive(request.body, cap);
  } catch (err) {
    if (err instanceof ArchiveTooLargeError) return noRoomOnHub();
    throw err;
  }
  if (await stagedArchiveIsLocked(stagedArchivePath(id)!)) return NextResponse.json({ id, locked: true });
  return answerStagedArchive(id);
}, 'Failed to read the backup');
