import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { withPhoneAuth } from '@/lib/phone-auth';
import { RefusalError } from '@/lib/refusal';
import { answerRewardRequest } from '@/lib/reward-data';
import { isRewardAnswer } from '@/lib/reward-requests';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST `{ answer: 'yes' | 'notYet' }`: a grown-up answers from a notification
 * or the app. The first answer stands, whoever gave it, so a phone that sends
 * twice or answers after somebody else changes nothing.
 */
export const POST = withPhoneAuth<RouteContext>(async (request, _phone, { params }) => {
  const { id } = await params;
  const body = await parseJsonBody<{ answer?: unknown } | null>(request);
  if (body instanceof NextResponse) return body;
  const answer = body?.answer;
  if (!isRewardAnswer(answer)) throw new RefusalError(400, 'phone.badRequest', 'The answer is either yes or not yet.');

  const { outcome, request: answered } = await answerRewardRequest(id, answer);
  if (!answered) throw new RefusalError(404, 'phone.requestGone', 'Nobody is asking for that any more.');
  const said = { id: answered.id, status: answered.status };
  if (outcome === 'other') throw new RefusalError(409, 'phone.alreadyAnswered', 'Somebody already answered this.', { extra: { request: said } });
  return NextResponse.json({ request: said });
}, 'Failed to save the answer');
