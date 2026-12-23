import { createJsonStore } from './json-store';
import type { TransactionChange } from './data-transaction';
import { isRecord } from './member-references/contract';
import { canAffordReward, goalsWithout, withGoals, type SavingsGoals } from '@/lib/reward-rules';
import { answerRequest, askForReward, settleRequests, validateRequests, withoutGoal, type AnswerOutcome, type RewardAnswer, type RewardRequest } from '@/lib/reward-requests';

// ── Types ────────────────────────────────────────────────────────────

export interface RewardDefinition {
  id: string;
  name: string;
  emoji: string;
  cost: number;
  description: string;
  memberIds: string[];   // empty = available to all
  enabled: boolean;
}

export interface RewardRedemption {
  id: string;
  rewardId: string;
  rewardName: string;    // denormalized snapshot
  memberId: string;
  memberName: string;    // denormalized snapshot
  cost: number;          // point value at time of redemption
  redeemedAt: string;    // ISO timestamp
}

/**
 * A grown-up giving or taking tickets by hand. Tickets from chores are not
 * rows here: they are read back from the completions, which already say what
 * was done and when. Only the moves nothing else records are kept.
 */
export interface RewardAdjustment {
  id: string;
  memberId: string;
  /** The change that actually applied: a take-away that hit zero records what came off, not what was asked. */
  delta: number;
  /** Why, in the grown-up's words. Absent on a quick +1 / -1. */
  reason?: string;
  /** When, as an ISO timestamp. */
  at: string;
}

export interface RewardData {
  rewards: RewardDefinition[];
  balances: Record<string, number>;  // memberId → lifetime point balance
  redemptions: RewardRedemption[];
  /** Each person's reward to save toward, by member id. Absent until someone picks one. */
  goals?: SavingsGoals;
  /** Hand adjustments, kept 90 days like redemptions. Absent until the first one. */
  adjustments?: RewardAdjustment[];
  /** "Ask a grown-up first". Absent is off: a reward is taken at once. */
  askFirst?: boolean;
  /** Rewards asked for while it is on. The tickets of a waiting one are already off the balance. */
  requests?: RewardRequest[];
}

// ── Store ────────────────────────────────────────────────────────────

const EMPTY: RewardData = { rewards: [], balances: {}, redemptions: [] };

/** Where rewards, balances and redemptions live, relative to the data root. */
export const REWARDS_FILE = 'data/rewards.json';

const store = createJsonStore<RewardData>({
  path: REWARDS_FILE,
  defaultValue: EMPTY,
  backup: true,
  errorHandling: 'throw-corrupt',
});

// ── Purge ────────────────────────────────────────────────────────────

const PURGE_DAYS = 90;

/** The file as it counts right now: requests that ran out give their tickets back, and old history goes. */
function current(data: RewardData): RewardData {
  return purgeOldRedemptions(settleRequests(data, Date.now()));
}

/** Redemptions and adjustments older than the window are dropped; the rest of the file is untouched. */
function purgeOldRedemptions(data: RewardData): RewardData {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - PURGE_DAYS);
  const cutoffMs = cutoff.getTime();
  const redemptions = data.redemptions.filter(
    (r) => new Date(r.redeemedAt).getTime() >= cutoffMs,
  );
  const adjustments = data.adjustments?.filter((a) => new Date(a.at).getTime() >= cutoffMs);
  const sameRedemptions = redemptions.length === data.redemptions.length;
  const sameAdjustments = !data.adjustments || adjustments!.length === data.adjustments.length;
  if (sameRedemptions && sameAdjustments) return data;
  return {
    ...data,
    redemptions: sameRedemptions ? data.redemptions : redemptions,
    ...(sameAdjustments ? {} : { adjustments }),
  };
}

/**
 * Every mutation goes through here so the clean-up above is actually persisted.
 * `readRewardData` only cleans the copy it hands back; a mutator that spread
 * the raw file wrote the expired rows straight back to disk, so the
 * 90-day window only ever held for `updateRewardDefinitions`.
 */
function updateRewards(mutator: (data: RewardData) => RewardData): Promise<RewardData> {
  return store.updateAtomic((data) => mutator(current(data)));
}

// ── Validation ───────────────────────────────────────────────────────

/**
 * Why a reward list cannot be written, or null when every reward is well
 * formed. The reward save and a backup restore both ask this, so a restored
 * list is one every later save would accept too.
 */
export function validateRewardList(rewards: unknown): string | null {
  if (!Array.isArray(rewards)) return 'Rewards need a list of choices.';
  for (const reward of rewards) {
    if (!isRecord(reward) || typeof reward.id !== 'string' || !reward.id || typeof reward.name !== 'string') return 'Each reward needs an id and a name.';
    if (!Array.isArray(reward.memberIds) || reward.memberIds.some((id) => typeof id !== 'string')) return 'Each reward needs a member list.';
    if (typeof reward.cost !== 'number' || !Number.isFinite(reward.cost) || reward.cost < 0) return 'A reward must cost 0 or more tickets.';
  }
  return null;
}

/** Why a whole rewards file cannot be written, or null. Only a backup restore writes the file whole. */
export function validateRewardData(raw: unknown): string | null {
  if (!isRecord(raw)) return 'Rewards need choices, balances and history.';
  const list = validateRewardList(raw.rewards);
  if (list) return list;
  if (!isRecord(raw.balances) || Object.values(raw.balances).some((balance) => typeof balance !== 'number' || !Number.isFinite(balance))) {
    return 'Each ticket balance must be a number.';
  }
  if (!Array.isArray(raw.redemptions) || raw.redemptions.some((redemption) => !isRecord(redemption) || typeof redemption.redeemedAt !== 'string')) {
    return 'Each reward in the history needs the time it was redeemed.';
  }
  if (raw.goals !== undefined && (!isRecord(raw.goals) || Object.values(raw.goals).some((rewardId) => typeof rewardId !== 'string'))) {
    return 'Each savings goal must name a reward.';
  }
  if (raw.adjustments !== undefined && (!Array.isArray(raw.adjustments) || raw.adjustments.some((adjustment) => !isRecord(adjustment)
    || typeof adjustment.memberId !== 'string' || typeof adjustment.delta !== 'number' || !Number.isFinite(adjustment.delta) || typeof adjustment.at !== 'string'))) {
    return 'Each hand-given ticket change needs the person, the amount and the time.';
  }
  if (raw.askFirst !== undefined && typeof raw.askFirst !== 'boolean') return 'Asking a grown-up first must be on or off.';
  return validateRequests(raw.requests);
}

// ── Public API ───────────────────────────────────────────────────────

export async function readRewardData(): Promise<RewardData> {
  return current(await store.read());
}

/**
 * Replace reward definitions atomically (preserves balances/redemptions).
 * A goal pointing at a reward that is no longer in the list goes with it.
 */
export function updateRewardDefinitions(rewards: RewardDefinition[]): Promise<RewardData> {
  return updateRewards((data) => {
    const ids = new Set(rewards.map((r) => r.id));
    return withGoals({ ...data, rewards }, goalsWithout(data.goals, (_member, rewardId) => !ids.has(rewardId)));
  });
}

/** Pick, or with `null` clear, the reward this person is saving toward. */
export function setSavingsGoal(memberId: string, rewardId: string | null): Promise<RewardData> {
  return updateRewards((data) => {
    if (rewardId === null) return withGoals(data, goalsWithout(data.goals, (member) => member === memberId));
    if (data.goals?.[memberId] === rewardId) return data;
    return { ...data, goals: { ...data.goals, [memberId]: rewardId } };
  });
}

/**
 * A grown-up gives (`delta` above zero) or takes tickets by hand. Taking
 * floors the balance at zero, as it always has, and the row records what
 * actually came off so the ledger adds up to the balance. A move that
 * changes nothing (taking from zero) writes nothing.
 */
export function adjustPoints(memberId: string, delta: number, reason?: string): Promise<RewardData> {
  return updateRewards((data) => {
    const before = data.balances[memberId] ?? 0;
    const after = Math.max(0, before + delta);
    if (after === before) return data;
    const adjustment: RewardAdjustment = {
      id: crypto.randomUUID(),
      memberId,
      delta: after - before,
      ...(reason ? { reason } : {}),
      at: new Date().toISOString(),
    };
    return {
      ...data,
      balances: { ...data.balances, [memberId]: after },
      adjustments: [...(data.adjustments ?? []), adjustment],
    };
  });
}

/** Record a redemption and debit the cost from the member's balance. */
export function redeemReward(
  reward: RewardDefinition,
  memberId: string,
  memberName: string,
): Promise<RewardData> {
  return updateRewards((data) => {
    const balance = data.balances[memberId] ?? 0;
    if (!canAffordReward(balance, reward)) throw new Error('Insufficient balance');

    const redemption: RewardRedemption = {
      id: crypto.randomUUID(),
      rewardId: reward.id,
      rewardName: reward.name,
      memberId,
      memberName,
      cost: reward.cost,
      redeemedAt: new Date().toISOString(),
    };

    // The reward they were saving for is theirs now; the bar starts over.
    return withoutGoal({
      ...data,
      balances: {
        ...data.balances,
        [memberId]: balance - reward.cost,
      },
      redemptions: [...data.redemptions, redemption],
    }, memberId, reward.id);
  });
}

/** Switch "Ask a grown-up first" on or off. Requests already waiting still wait for their answer. */
export function setAskFirst(on: boolean): Promise<RewardData> {
  return updateRewards((data) => {
    if ((data.askFirst ?? false) === on) return data;
    const { askFirst: _was, ...rest } = data;
    return on ? { ...rest, askFirst: true } : rest;
  });
}

/** Ask for a reward and hold its tickets (`askForReward`). `isNew` is false when it was already asked for. */
export async function requestReward(
  reward: RewardDefinition,
  memberId: string,
  memberName: string,
): Promise<{ data: RewardData; request: RewardRequest; isNew: boolean }> {
  let asked: ReturnType<typeof askForReward> | undefined;
  const data = await updateRewards((before) => {
    asked = askForReward(before, { id: crypto.randomUUID(), reward, memberId, memberName, now: Date.now() });
    return asked.data;
  });
  return { ...asked!, data };
}

/**
 * Give a request its answer (`answerRequest`). The store runs one change at a
 * time, so of two grown-ups answering at once the first is the answer and the
 * second is told what it was.
 */
export async function answerRewardRequest(
  id: string,
  answer: RewardAnswer,
): Promise<{ data: RewardData; outcome: AnswerOutcome; request: RewardRequest | null }> {
  let answered: ReturnType<typeof answerRequest> | undefined;
  const data = await updateRewards((before) => {
    answered = answerRequest(before, id, answer, { now: Date.now(), redemptionId: crypto.randomUUID() });
    return answered.data;
  });
  return { ...answered!, data };
}

export interface PlannedPointsMove {
  /** Null when nothing changed; otherwise hand it to `commitDataTransaction`. */
  change: TransactionChange | null;
  data: RewardData;
  /**
   * Balance after the move. Negative is real accounting: a chore undo may take
   * the balance below zero, while a hand adjustment (`adjustPoints`) floors at zero.
   */
  balance: number;
  wentNegative: boolean;
}

/**
 * Plan a `delta`-point move for one member WITHOUT publishing the write, so the
 * chore completion that caused it can be committed in the same transaction.
 * A chore toggle used to write completions and rewards as two independent
 * durable writes, so losing power between them recorded the chore and credited
 * nothing. A chore undo may take the balance below zero; only a hand
 * adjustment (`adjustPoints`) floors at zero.
 */
export function planPointsMove(memberId: string, delta: number): Promise<PlannedPointsMove> {
  let balance = 0;
  return store
    .planUpdate((stored) => {
      const data = current(stored);
      balance = (data.balances[memberId] ?? 0) + delta;
      return { ...data, balances: { ...data.balances, [memberId]: balance } };
    })
    .then(({ change, result }) => ({ change, data: result, balance, wentNegative: balance < 0 }));
}
