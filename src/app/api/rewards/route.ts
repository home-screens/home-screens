import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { publicErrorResponse, SMALL_BODY_BYTES } from '@/lib/api-utils';
import { readRewardData, redeemReward, requestReward, type RewardData } from '@/lib/reward-data';
import { ticketsWithHeld, waitingRequestFor, type RewardRequest } from '@/lib/reward-requests';
import type { PhoneNews } from '@/lib/phone-news';
import { tellPhones } from '@/lib/tell-phones';
import { hasSignedInSession } from '@/lib/auth';
import { contentRevision } from '@/lib/content-revision';
import { readFamilyData } from '@/lib/family-data';
import { withFamilyWrite } from '@/lib/family-api';
import { isRewardEligibleFor, canAffordReward } from '@/lib/reward-rules';
import { withDataTransaction } from '@/lib/data-transaction';
import { householdToday } from '@/lib/household-day';
import { rewardsEtag } from '@/lib/chore-revisions';
import { holdsEtag, revalidatedHeaders } from '@/lib/file-etag';
import { requireGrownUp } from '@/lib/grown-up-gate';

export const dynamic = 'force-dynamic';

// Public on the LAN: no auth wrapper. The /chores route is the unauthenticated
// kid view and needs to read balances/rewards (GET) and redeem (POST).
// Admin-only mutations (editing rewards, manual balance adjust) live at
// /api/rewards/data and are still gated by withAuth.

/**
 * GET: returns rewards, balances, and recent redemptions (display polls this),
 * plus the revision a whole-list save of the rewards has to quote back. An
 * unchanged answer is a bodiless 304 (see `chore-revisions`).
 */
export const GET = async (request: NextRequest) => {
  try {
    // One pass through the coordinator, so the ETag names the bytes it is sent with.
    return await withDataTransaction(async () => {
      const etag = await rewardsEtag(await householdToday());
      if (holdsEtag(request, etag)) return new NextResponse(null, { status: 304, headers: revalidatedHeaders(etag) });
      const data = await readRewardData();
      return NextResponse.json({ ...data, revision: contentRevision(data.rewards) }, { headers: revalidatedHeaders(etag) });
    });
  } catch (error) {
    return publicErrorResponse(error, 'Failed to read rewards');
  }
};

/** What every yes and every "the tickets moved" carries: the numbers a screen adopts at once. */
const numbersOf = (data: RewardData) => ({
  balances: data.balances,
  redemptions: data.redemptions,
  // Goals too: redeeming the reward someone was saving for clears their goal.
  goals: data.goals ?? {},
  requests: data.requests ?? [],
});

const askedAnswer = (data: RewardData, request: RewardRequest) => NextResponse.json({ asked: { id: request.id }, ...numbersOf(data) });

/**
 * POST: redeem a reward for a member.
 *
 * With "Ask a grown-up first" on, somebody who is not signed in asks for it
 * instead: the answer carries `asked`, the tickets are held and nothing is
 * redeemed until a grown-up says yes (`/api/rewards/requests/[id]`).
 */
export const POST = async (request: NextRequest) => {
  try {
    let news: PhoneNews | null = null;
    const response = await withFamilyWrite<{ rewardId?: string; memberId?: string; expectedBalance?: unknown }, Response>(request, { maxBytes: SMALL_BODY_BYTES }, async (body) => {
    const { rewardId, memberId, expectedBalance } = body;

    if (!rewardId || !memberId) {
      return NextResponse.json(
        { error: 'Missing rewardId or memberId' },
        { status: 400 },
      );
    }

    const rewardData = await readRewardData();
    const reward = rewardData.rewards.find((r) => r.id === rewardId);

    if (!reward || !reward.enabled) {
      return NextResponse.json(
        { error: 'Reward not found or disabled' },
        { status: 404 },
      );
    }

    // Checked apart from `enabled` above so the two answer differently: a
    // disabled reward is "no such reward", an ineligible one is "not yours".
    if (!isRewardEligibleFor(reward, memberId)) {
      return NextResponse.json(
        { error: 'Member is not eligible for this reward' },
        { status: 403 },
      );
    }

    const asksFirst = rewardData.askFirst === true && !(await hasSignedInSession(request));
    // Already asked for: the same answer again, before the balance is looked
    // at. Its tickets are held, so a double tap would read as "not enough".
    const waiting = asksFirst ? waitingRequestFor(rewardData.requests, memberId, rewardId) : undefined;
    if (waiting) return askedAnswer(rewardData, waiting);

    // Check balance
    const balance = rewardData.balances[memberId] ?? 0;
    // The balance the sheet was built from. When it has moved since (the kid
    // redeemed this at the tablet while the parent's phone still said "has
    // enough"), the tap is refused with the real numbers rather than charging
    // twice: the small everyday rewards are exactly the ones a kid can still
    // afford a second time.
    if (typeof expectedBalance === 'number' && expectedBalance !== balance) {
      return NextResponse.json({
        error: 'The tickets changed since this was opened. Have another look.',
        reason: 'balance',
        ...numbersOf(rewardData),
      }, { status: 409 });
    }
    if (!canAffordReward(balance, reward)) {
      return NextResponse.json(
        { error: 'Insufficient point balance' },
        { status: 400 },
      );
    }

    // Spending tickets may need the grown-up code: asked last, so a redeem
    // that would fail anyway says why instead of asking for the code first.
    // Asking spends nothing, and the grown-up is the answer itself.
    const grownUp = asksFirst ? null : await requireGrownUp(request, 'redeem');
    if (grownUp) return grownUp;

    // Look up member name for denormalized snapshot
    const family = await readFamilyData();
    const member = family.members.find((m) => m.id === memberId);
    if (!member) return NextResponse.json({ error: 'This person was removed. Refresh and choose again.' }, { status: 409 });
    const memberName = member.name;

    if (asksFirst) {
      const { data, request: asked, isNew } = await requestReward(reward, memberId, memberName);
      if (isNew) news = { kind: 'reward', request: asked, balance: ticketsWithHeld(data, memberId) };
      return askedAnswer(data, asked);
    }

    let result;
    try {
      result = await redeemReward(reward, memberId, memberName);
    } catch (err) {
      if (err instanceof Error && err.message === 'Insufficient balance') {
        return NextResponse.json({ error: 'Insufficient point balance' }, { status: 400 });
      }
      throw err;
    }
    return NextResponse.json(numbersOf(result));
    });
    if (news) tellPhones(news, request);
    return response;
  } catch (error) {
    return publicErrorResponse(error, 'Failed to redeem reward');
  }
};
