import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { withPhoneAuth } from '@/lib/phone-auth';
import { oncePerClientId } from '@/lib/phone-once';
import { isTimerAction, pressPhoneTimer } from '@/lib/phone-timer';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

/**
 * POST `{ id, action, clientId }`: pause, resume, one more minute or stop, for
 * the timer the phone was showing. Answers the timer as it is afterwards.
 */
export const POST = withPhoneAuth(async (request, phone) => {
  const body = await parseJsonBody<{ id?: unknown; action?: unknown; clientId?: unknown } | null>(request);
  if (body instanceof NextResponse) return body;
  const { id, action, clientId } = body ?? {};
  if (typeof id !== 'string' || !id || !isTimerAction(action)) {
    throw new RefusalError(400, 'phone.badRequest', 'Say which timer, and whether to pause, resume, add a minute or stop.');
  }
  const timer = await oncePerClientId(phone.id, 'timer', clientId, () => pressPhoneTimer(id, action));
  return NextResponse.json({ timer });
}, 'Failed to change the timer');
