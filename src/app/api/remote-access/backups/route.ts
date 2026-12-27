import { NextResponse } from 'next/server';
import { parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { type AwayOverviewAnswer, awayOverview, prepareAwayBackups, removeAwayBackup, turnOffAwayBackups, turnOnAwayBackups } from '@/lib/away-backup';
import { refusal } from '@/lib/backup-staged-answer';
import { isBackupId } from '@/lib/remote-backup-service';
import { REMOTE_MIN_PASSWORD_LENGTH } from '@/lib/remote-password';
import { isRemoteRequest } from '@/lib/remote-request';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

/**
 * GET: backups kept away from home with Home Screens Plus, for Settings >
 * Backups & data: whether this hub is linked and the account subscribed,
 * whether sending is on and the backup password is fit for it, what the account keeps with the room it takes, and
 * whether the page is open from outside, where none of it can be changed.
 * Never the backup password or the recovery code.
 */
export const GET = remoteAccessRoute(async (request) => {
  return NextResponse.json({ ...(await awayOverview()), fromOutside: isRemoteRequest(request) } satisfies AwayOverviewAnswer, NO_STORE);
}, 'Failed to read the backups kept away from home');

const TURN_ON_REFUSALS: Record<string, [number, string]> = {
  'not-offered': [409, 'This hub cannot use Home Screens Plus.'],
  'not-linked': [409, 'Link this hub to your Home Screens Plus account first.'],
  'plus-needed': [409, 'Keeping backups away from home needs a Home Screens Plus subscription.'],
  unreachable: [503, 'Home Screens Plus could not be reached. Try again in a moment.'],
  'no-editor-password': [403, 'Set an editor password before keeping backups away from home.'],
  'no-password': [409, 'Choose a backup password first. Backups are locked with it before they leave home.'],
  'weak-password': [409, `Choose a longer backup password first: ${REMOTE_MIN_PASSWORD_LENGTH} characters or more, and not one that is easy to guess.`],
};

/**
 * PUT `{ on }`: start or stop sending each backup. `{ prepare: true }` runs
 * the checks for starting and switches nothing on. Both make the recovery
 * code when the hub has none and answer it in `recoveryCode` until sending
 * has been switched on once; after that it is never answered again. At home
 * only: the code opens every backup the account keeps.
 */
export const PUT = remoteAccessRoute(async (request) => {
  const body = await parseJsonBody<{ on?: unknown; prepare?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  const prepare = body.prepare === true;
  if (!prepare && typeof body.on !== 'boolean') return NextResponse.json({ error: 'on must be true or false.' }, { status: 400 });
  if (!prepare && !body.on) {
    await turnOffAwayBackups();
    audit({ action: 'auto_backup_away_switch', change: 'off' }, request);
    return NextResponse.json({ on: false }, NO_STORE);
  }
  const ready = prepare ? await prepareAwayBackups() : await turnOnAwayBackups();
  if (!ready.ok) {
    const [status, message] = TURN_ON_REFUSALS[ready.problem];
    return refusal(status, `awayBackup.${ready.problem.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())}`, message);
  }
  if (!prepare) audit({ action: 'auto_backup_away_switch', change: 'on' }, request);
  return NextResponse.json({ on: !prepare, ...(ready.recoveryCode ? { recoveryCode: ready.recoveryCode } : {}) }, NO_STORE);
}, 'Failed to change the backups kept away from home', { homeOnly: true });

/** DELETE `?id=`: delete one backup this hub sent. The service keeps its file a few days more before it goes for good. */
export const DELETE = remoteAccessRoute(async (request) => {
  const id = request.nextUrl.searchParams.get('id');
  if (!isBackupId(id)) return refusal(404, 'awayBackup.notFound', 'That backup is no longer kept.');
  const removed = await removeAwayBackup(id);
  if (!removed.ok) {
    return removed.problem === 'unreachable'
      ? refusal(503, 'awayBackup.unreachable', 'Home Screens Plus could not be reached. Try again in a moment.')
      : refusal(404, 'awayBackup.notFound', 'That backup is no longer kept, or another hub sent it.');
  }
  audit({ action: 'auto_backup_away_removed' }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to delete the backup');
