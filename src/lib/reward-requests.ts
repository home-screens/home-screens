/**
 * Asking for a reward: what a household with "Ask a grown-up first" switched
 * on keeps in place of a redemption until a grown-up answers. Pure, so the
 * store, the restore and the surfaces share one reading of a request.
 *
 * The tickets are HELD by taking them off the balance when somebody asks.
 * Every surface, rule and refusal already reads the balance, so held tickets
 * cannot be spent twice anywhere without a second number to remember:
 *
 * - asking takes the cost off the balance;
 * - "yes" adds the redemption and moves no tickets;
 * - "not yet", or seven days with no answer, puts the cost back.
 *
 * Unticking a chore meanwhile takes its tickets off the balance as it always
 * has, below zero if need be, and leaves the request alone: the grown-up sees
 * what is left and decides. A grown-up taking tickets by hand can take only
 * what is not held.
 */
import type { RewardData, RewardDefinition, RewardRedemption } from './reward-data';
import { goalsWithout, withGoals } from './reward-rules';

/** What a grown-up can say to a request. */
const REWARD_ANSWERS = ['yes', 'notYet'] as const;
export type RewardAnswer = (typeof REWARD_ANSWERS)[number];

export function isRewardAnswer(value: unknown): value is RewardAnswer {
  return (REWARD_ANSWERS as readonly unknown[]).includes(value);
}

export interface RewardRequest {
  id: string;
  rewardId: string;
  /** The reward as it was when it was asked for; a later price or name changes nothing here. */
  rewardName: string;
  emoji: string;
  cost: number;
  memberId: string;
  memberName: string;
  /** ISO timestamp. */
  askedAt: string;
  status: 'waiting' | RewardAnswer;
  /** ISO timestamp, once answered. */
  answeredAt?: string;
  /** The person was saving for this reward. Asking clears the goal, and tickets given back bring it back. */
  wasGoal?: boolean;
}

/** How long a request waits, and how long an answered one is remembered for a phone that answers late. */
const REQUEST_DAYS = 7;
const REQUEST_MS = REQUEST_DAYS * 24 * 60 * 60 * 1000;
/** How long the kids' page keeps saying "not yet". */
const NOT_YET_SHOWN_MS = 24 * 60 * 60 * 1000;

const isWaiting = (request: RewardRequest) => request.status === 'waiting';

/** An instant that cannot be read counts as long ago, so a damaged row lets go of its tickets. */
function olderThan(at: string | undefined, ms: number, now: number): boolean {
  const then = at ? Date.parse(at) : NaN;
  return !(now - then < ms);
}

/** The requests nobody has answered, oldest first: the order a grown-up is shown them in. */
export function waitingRequests(requests: readonly RewardRequest[] | undefined): RewardRequest[] {
  return (requests ?? []).filter(isWaiting).sort((a, b) => a.askedAt.localeCompare(b.askedAt));
}

/** This person's own request for this reward that is still waiting. */
export function waitingRequestFor(requests: readonly RewardRequest[] | undefined, memberId: string, rewardId: string): RewardRequest | undefined {
  return requests?.find((r) => isWaiting(r) && r.memberId === memberId && r.rewardId === rewardId);
}

/** What to tell a person about what they asked for: everything waiting, and a recent "not yet" they have not asked again since. */
export function requestNewsFor(requests: readonly RewardRequest[] | undefined, memberId: string, now: number): RewardRequest[] {
  const own = (requests ?? []).filter((r) => r.memberId === memberId);
  const askedAgain = (r: RewardRequest) => own.some((other) => other.rewardId === r.rewardId && other.askedAt > r.askedAt);
  return own
    .filter((r) => isWaiting(r) || (r.status === 'notYet' && !olderThan(r.answeredAt, NOT_YET_SHOWN_MS, now) && !askedAgain(r)))
    .sort((a, b) => a.askedAt.localeCompare(b.askedAt));
}

/** Everything a person has, held tickets included: the number a grown-up weighs a request against. */
export function ticketsWithHeld(data: { balances: Record<string, number>; requests?: readonly RewardRequest[] }, memberId: string): number {
  return (data.requests ?? [])
    .filter((r) => isWaiting(r) && r.memberId === memberId)
    .reduce((sum, r) => sum + r.cost, data.balances[memberId] ?? 0);
}

function withRequests(data: RewardData, requests: RewardRequest[]): RewardData {
  if (requests.length > 0) return { ...data, requests };
  const { requests: _none, ...rest } = data;
  return rest;
}

/** `data` with a request's tickets back on the balance, and the goal it cleared unless there is a new one. */
function givenBack(data: RewardData, request: RewardRequest): RewardData {
  const { memberId, rewardId, cost } = request;
  const goalBack = request.wasGoal && !data.goals?.[memberId] && data.rewards.some((r) => r.id === rewardId);
  return {
    ...data,
    balances: { ...data.balances, [memberId]: (data.balances[memberId] ?? 0) + cost },
    ...(goalBack ? { goals: { ...data.goals, [memberId]: rewardId } } : {}),
  };
}

/** `data` with nobody saving for this reward as this person; the key goes with the last goal. */
export function withoutGoal(data: RewardData, memberId: string, rewardId: string): RewardData {
  return withGoals(data, goalsWithout(data.goals, (member, reward) => member === memberId && reward === rewardId));
}

/**
 * Lets go of what is over: a request nobody answered in seven days gives its
 * tickets back, and one answered that long ago is forgotten. Hands back the
 * same object when there is nothing to do.
 */
export function settleRequests(data: RewardData, now: number): RewardData {
  const requests = data.requests;
  if (!requests) return data;
  const over = requests.filter((r) => olderThan(isWaiting(r) ? r.askedAt : r.answeredAt, REQUEST_MS, now));
  if (over.length === 0) return data;
  const settled = over.filter(isWaiting).reduce(givenBack, data);
  return withRequests(settled, requests.filter((r) => !over.includes(r)));
}

/**
 * Asks for a reward, holding its tickets. Asking again for one that is still
 * waiting is the same request, so a double tap or a second screen holds
 * nothing twice. The caller has checked that the balance covers it.
 */
export function askForReward(
  data: RewardData,
  { id, reward, memberId, memberName, now }: { id: string; reward: RewardDefinition; memberId: string; memberName: string; now: number },
): { data: RewardData; request: RewardRequest; isNew: boolean } {
  const already = waitingRequestFor(data.requests, memberId, reward.id);
  if (already) return { data, request: already, isNew: false };
  const request: RewardRequest = {
    id,
    rewardId: reward.id,
    rewardName: reward.name,
    // A list written by hand may leave the icon out.
    emoji: reward.emoji ?? '',
    cost: reward.cost,
    memberId,
    memberName,
    askedAt: new Date(now).toISOString(),
    status: 'waiting',
    ...(data.goals?.[memberId] === reward.id ? { wasGoal: true } : {}),
  };
  const held = withoutGoal(data, memberId, reward.id);
  return {
    data: {
      ...held,
      balances: { ...held.balances, [memberId]: (held.balances[memberId] ?? 0) - reward.cost },
      requests: [...(held.requests ?? []), request],
    },
    request,
    isNew: true,
  };
}

export type AnswerOutcome =
  /** This answer counted. */
  | 'answered'
  /** Somebody had already said the same: nothing left to do. */
  | 'same'
  /** Somebody had already said the other thing, and theirs stands. */
  | 'other'
  /** No such request: it ended, or its person left the family. */
  | 'gone';

/**
 * A grown-up's answer. The first one stands, whoever gives it: run inside the
 * store's own queue, two answers at once are one answer and one "already".
 */
export function answerRequest(
  data: RewardData,
  id: string,
  answer: RewardAnswer,
  { now, redemptionId }: { now: number; redemptionId: string },
): { data: RewardData; outcome: AnswerOutcome; request: RewardRequest | null } {
  const before = data.requests?.find((r) => r.id === id);
  if (!before) return { data, outcome: 'gone', request: null };
  if (before.status !== 'waiting') return { data, outcome: before.status === answer ? 'same' : 'other', request: before };

  const at = new Date(now).toISOString();
  const request: RewardRequest = { ...before, status: answer, answeredAt: at };
  const answered: RewardData = { ...data, requests: data.requests!.map((r) => (r === before ? request : r)) };
  if (answer === 'notYet') return { data: givenBack(answered, before), outcome: 'answered', request };
  const redemption: RewardRedemption = {
    id: redemptionId,
    rewardId: before.rewardId,
    rewardName: before.rewardName,
    memberId: before.memberId,
    memberName: before.memberName,
    cost: before.cost,
    redeemedAt: at,
  };
  // Picked again as a goal while it waited: it is theirs now, as with any redemption.
  return { data: withoutGoal({ ...answered, redemptions: [...answered.redemptions, redemption] }, before.memberId, before.rewardId), outcome: 'answered', request };
}

/** Why saved requests cannot be used, or null. For a backup being restored. */
export function validateRequests(raw: unknown): string | null {
  if (raw === undefined) return null;
  const text = (value: unknown) => typeof value === 'string' && value !== '';
  const ok = Array.isArray(raw) && raw.every((r: Partial<RewardRequest> | null) => !!r && typeof r === 'object'
    && text(r.id) && text(r.rewardId) && text(r.memberId) && text(r.askedAt)
    && typeof r.rewardName === 'string' && typeof r.emoji === 'string' && typeof r.memberName === 'string'
    && typeof r.cost === 'number' && Number.isFinite(r.cost) && r.cost >= 0
    && (r.status === 'waiting' || isRewardAnswer(r.status)));
  return ok ? null : 'Each reward somebody asked for needs an id, a person, a reward and a cost.';
}
