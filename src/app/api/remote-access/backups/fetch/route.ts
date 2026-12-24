import { NextResponse } from 'next/server';
import { parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { fetchAwayBackup } from '@/lib/away-backup';
import { sweepStagedArchives } from '@/lib/backup-archive';
import {
  answerStagedArchive, noRoomOnHub, refusal, secretsFromBody, wrongBackupSecret, type OpenBody,
} from '@/lib/backup-staged-answer';
import { isBackupId } from '@/lib/remote-backup-service';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

/**
 * POST `{ id, password | recoveryCode | useSaved }`: bring one backup back
 * from Home Screens Plus, open it and stage it for `POST /api/backup`.
 * Answers what `POST /api/backup/upload` answers for a zip: the staged id
 * and what the backup holds. Nothing on the hub changes until the restore
 * itself is asked for.
 */
export const POST = remoteAccessRoute(async (request) => {
  const body = await parseJsonBody<OpenBody & { id?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  if (!isBackupId(body.id)) return refusal(404, 'awayBackup.notFound', 'That backup is no longer kept.');
  const secrets = await secretsFromBody(body);
  if (secrets === null) return NextResponse.json({ error: 'Send password, recoveryCode or useSaved.' }, { status: 400 });

  await sweepStagedArchives();
  const fetched = await fetchAwayBackup(body.id, secrets);
  if (fetched.ok) return answerStagedArchive(fetched.id, fetched.openedWith);
  switch (fetched.problem) {
    case 'wrong-secret': return wrongBackupSecret();
    case 'damaged': return refusal(400, 'backup.damaged', 'This backup is damaged and cannot be opened.');
    case 'no-room-here': return noRoomOnHub();
    case 'not-found': return refusal(404, 'awayBackup.notFound', 'That backup is no longer kept.');
    case 'not-linked': return refusal(409, 'awayBackup.notLinked', 'Link this hub to your Home Screens Plus account first.');
    default: return refusal(503, 'awayBackup.unreachable', 'Home Screens Plus could not be reached. Try again in a moment.');
  }
}, 'Failed to bring the backup back');
