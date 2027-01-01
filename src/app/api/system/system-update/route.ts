import { NextResponse, type NextRequest } from 'next/server';
import { NO_COPY_CODE } from '@/lib/backup-restore-flow';
import { withAuth, parseJsonBody, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { hostUnavailableBody } from '@/lib/host-capabilities';
import { requireSudo } from '@/lib/sudo-grant';
import { UPGRADE_RUNNING_CODE } from '@/lib/upgrade-refusal';
import { describeSystemUpdate, startSystemUpdate, stopSystemUpdate } from '@/lib/system-update';
import {
  SYSTEM_UPDATING_CODE, canUpdateSystem, forgetSystemUpdateRun, isSystemUpdateActive, readSystemUpdateLog,
} from '@/lib/system-update-state';

export const dynamic = 'force-dynamic';

const LOG_TAIL_BYTES = 8 * 1024;

/** How the Raspberry Pi update stands; `?log=1` adds the end of its log. */
export const GET = withAuth(async (request: NextRequest) => {
  const answer = await describeSystemUpdate();
  const log = answer.supported && request.nextUrl.searchParams.get('log') === '1' ? await readSystemUpdateLog(LOG_TAIL_BYTES) : undefined;
  return NextResponse.json({ ...answer, ...(log !== undefined ? { log } : {}) });
}, 'Failed to read the Raspberry Pi update');

const busy = () => NextResponse.json({ error: 'The Raspberry Pi is being updated', code: SYSTEM_UPDATING_CODE }, { status: 409 });

/** Body: { action: "start" | "stop" | "dismiss", withoutCopy?: true } */
export const POST = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ action?: unknown; withoutCopy?: unknown } | null>(request, { maxBytes: SMALL_BODY_BYTES });
  if (body instanceof NextResponse) return body;
  if (!canUpdateSystem()) return NextResponse.json(hostUnavailableBody(), { status: 409 });

  switch (body?.action) {
    case 'start': {
      const sudo = await requireSudo();
      if (sudo) return sudo;
      const outcome = await startSystemUpdate({ withoutCopy: body.withoutCopy === true });
      if (outcome === 'started') return NextResponse.json({ ok: true });
      if (outcome === 'running') return busy();
      if (outcome === 'no-copy') return NextResponse.json({ error: 'A copy could not be saved first', code: NO_COPY_CODE }, { status: 409 });
      if (outcome === 'app-update') {
        return NextResponse.json({ error: 'A Home Screens update is running', code: UPGRADE_RUNNING_CODE }, { status: 409 });
      }
      return NextResponse.json({ error: 'The update could not be started' }, { status: 500 });
    }
    case 'stop':
      return await stopSystemUpdate() ? NextResponse.json({ ok: true }) : busy();
    case 'dismiss':
      if (await isSystemUpdateActive()) return busy();
      await forgetSystemUpdateRun();
      return NextResponse.json({ ok: true });
    default:
      return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  }
}, 'Raspberry Pi update failed');
