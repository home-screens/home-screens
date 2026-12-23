import { NextResponse } from 'next/server';
import { parseJsonBody, withAuth } from '@/lib/api-utils';
import { requireGrownUp } from '@/lib/grown-up-gate';
import { RefusalError } from '@/lib/refusal';
import { answerRewardRequest } from '@/lib/reward-data';
import { isRewardAnswer } from '@/lib/reward-requests';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ id: string }> };

/**
 * POST `{ answer: 'yes' | 'notYet' }`: a grown-up answers somebody who asked
 * for a reward, from the family's phone page or the editor. The first answer
 * stands: the same one again is fine, a different one is a 409 that says what
 * was answered. Every answer carries the tickets as they are now, so the page
 * shows them without another read. (The phone app answers at
 * `/api/phone/requests/[id]`.)
 */
export const POST = withAuth<RouteContext>(async (request, { params }) => {
  const { id } = await params;
  const body = await parseJsonBody<{ answer?: unknown } | null>(request);
  if (body instanceof NextResponse) return body;
  const answer = body?.answer;
  if (!isRewardAnswer(answer)) throw new RefusalError(400, 'rewards.badRequest', 'The answer is either yes or not yet.');

  // On a hub with no password this page is open to a child too.
  const grownUp = await requireGrownUp(request, 'redeem');
  if (grownUp) return grownUp;

  const { data, outcome, request: answered } = await answerRewardRequest(id, answer);
  const now = {
    balances: data.balances,
    redemptions: data.redemptions,
    goals: data.goals ?? {},
    requests: data.requests ?? [],
  };
  if (outcome === 'gone') throw new RefusalError(404, 'rewards.requestGone', 'Nobody is asking for that any more.', { extra: now });
  if (outcome === 'other') throw new RefusalError(409, 'rewards.alreadyAnswered', 'Somebody already answered this.', { extra: { request: answered, ...now } });
  return NextResponse.json({ request: answered, ...now });
}, 'Failed to save the answer');
