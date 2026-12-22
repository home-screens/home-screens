import { NextResponse } from 'next/server';
import { createRateLimiter, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { isAuthEnabled, verifyPassword } from '@/lib/auth';
import { readAutoBackupSecrets } from '@/lib/auto-backup-secrets';
import { refusal } from '@/lib/backup-staged-answer';
import { guessKey } from '@/lib/guess-key';
import { remoteAccessRoute } from '@/lib/route-factories';

export const dynamic = 'force-dynamic';

const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };
// The same few tries as changing the password: the code opens every backup the account keeps.
const limiter = createRateLimiter(5, 15 * 60 * 1000);

/**
 * POST `{ password }`: the recovery code, to somebody already signed in who
 * types the password they sign in with once more. A sign-in left open on a
 * screen is not enough to read it. Answered 400, never 401, for a wrong
 * password, since the editor reads a 401 as a sign-in that ran out. At home
 * only.
 */
export const POST = remoteAccessRoute(async (request) => {
  const guesser = guessKey(request);
  if (limiter.isLimited(guesser)) {
    const minutes = Math.max(1, Math.ceil(limiter.retryAfterMs(guesser) / 60_000));
    return NextResponse.json({ error: 'Too many failed attempts. Try again later.', code: 'too_many_tries', retryAfterMinutes: minutes }, { status: 429 });
  }
  const body = await parseJsonBody<{ password?: unknown }>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  if (!(await isAuthEnabled())) return refusal(403, 'awayBackup.noEditorPassword', 'Set an editor password before reading the recovery code.');
  if (typeof body.password !== 'string' || !(await verifyPassword(body.password))) {
    limiter.recordFailure(guesser);
    return NextResponse.json({ error: 'That password is not right.', code: 'wrong_password' }, { status: 400 });
  }
  limiter.clear(guesser);
  const { recoveryCode } = await readAutoBackupSecrets();
  if (!recoveryCode) return refusal(404, 'awayBackup.noRecoveryCode', 'This hub has no recovery code yet.');
  audit({ action: 'auto_backup_recovery_code_read' }, request);
  return NextResponse.json({ recoveryCode }, NO_STORE);
}, 'Failed to read the recovery code', { homeOnly: true });
