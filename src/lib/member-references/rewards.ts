import { FamilyError } from '@/lib/family-errors';
import { validFamilyId } from '@/lib/family-merge';
import { validateRequests, type RewardRequest } from '@/lib/reward-requests';
import { HISTORICAL_ORPHANS_POLICY } from './chore-completions';
import { checkedIds, isRecord, recordLabel, rows, stripIds, withoutKeys, type Doc, type MemberReferenceDomain, type RestorePlan } from './contract';

const REWARD_REPAIR_POLICY = 'remove-missing-members-disable-if-none-remain';
const GOAL_REPAIR_POLICY = 'drop-goal-without-member-or-reward';
const REQUEST_REPAIR_POLICY = 'drop-request-without-member-and-return-its-tickets';

/**
 * Rewards: `memberIds` on a reward says who may redeem it (empty means
 * everyone), `balances` holds each person's points, `goals` names the reward
 * each person is saving toward, `requests` are rewards waiting for a
 * grown-up's answer, and `redemptions` and `adjustments` are history with the
 * person's id copied in.
 *
 * Removal takes the person off every reward and drops their balance, their
 * goal and whatever they asked for, so nobody is left answering for somebody
 * who is gone; redemptions and adjustments keep their ids because they are facts
 * about the past. A reward that was only theirs is disabled, as on restore:
 * an empty `memberIds` means everyone, so stripping the last name alone
 * would hand one child's private reward to the whole family.
 *
 * Restore repairs eligibility a failed legacy deletion left behind: missing
 * people come off a reward, and a reward left with nobody is disabled rather
 * than widened to everyone. A goal whose person or reward is missing is
 * dropped and recorded; a goal is a wish, not history. So is a request whose
 * person is missing, and the tickets it held go back to their balance.
 * Orphaned balances are kept as a ledger and recorded, like chore history.
 */
export const rewardReferences: MemberReferenceDomain = {
  path: 'data/rewards.json',
  unreadable: 'refuse',
  removeMembers(doc, removed) {
    const next = structuredClone(doc);
    if (!Array.isArray(next.rewards)) throw new FamilyError('family.dataInvalid', 'The saved rewards are invalid.', { status: 409 });
    next.balances = withoutKeys(next.balances, removed);
    if (next.goals !== undefined) {
      const goals = withoutKeys(next.goals, removed);
      if (Object.keys(goals).length > 0) next.goals = goals;
      else delete next.goals;
    }
    if (next.requests !== undefined) {
      const requests = rows(next.requests, 'Reward requests').filter((request) => !removed.has(request.memberId as string));
      if (requests.length > 0) next.requests = requests;
      else delete next.requests;
    }
    next.rewards = next.rewards.map((reward: Doc) => {
      const memberIds = stripIds(reward.memberIds, removed);
      const leftWithNobody = Array.isArray(reward.memberIds) && reward.memberIds.length > 0 && memberIds.length === 0;
      return { ...reward, memberIds, ...(leftWithNobody ? { enabled: false } : {}) };
    });
    return next;
  },
  planRestore(doc, members): RestorePlan {
    const repairs: { before: Doc; removedMemberIds: string[]; disabled: boolean }[] = [];
    const rewards = rows(doc.rewards, 'Rewards').map((reward, index) => {
      const ids = checkedIds(reward.memberIds, `${recordLabel('data/rewards.json', `rewards[${index}]`, reward)}, memberIds`);
      const removedMemberIds = [...new Set(ids.filter((id) => !members.has(id)))];
      if (removedMemberIds.length === 0) return reward;
      const memberIds = ids.filter((id) => members.has(id));
      const disabled = memberIds.length === 0;
      repairs.push({ before: reward, removedMemberIds, disabled });
      return { ...reward, memberIds, ...(disabled ? { enabled: false } : {}) };
    });
    if (!isRecord(doc.balances)) throw new Error('Reward balances must be a member mapping.');
    const invalidRequests = validateRequests(doc.requests);
    if (invalidRequests) throw new Error(invalidRequests);
    const requests = (doc.requests ?? []) as RewardRequest[];
    const lostRequests = requests.filter((request) => !members.has(request.memberId));
    let balances: Doc = doc.balances;
    for (const { memberId, cost, status } of lostRequests) {
      if (status === 'waiting') balances = { ...balances, [memberId]: Number(balances[memberId] ?? 0) + cost };
    }
    const orphanedBalances: Record<string, number> = {};
    for (const [id, balance] of Object.entries(balances)) {
      if (!validFamilyId(id)) throw new Error('A reward balance needs a valid member identity.');
      if (typeof balance !== 'number' || !Number.isFinite(balance)) throw new Error('A reward balance must be a finite number.');
      if (!members.has(id)) orphanedBalances[id] = balance;
    }
    rows(doc.redemptions, 'Reward redemptions');
    if (doc.adjustments !== undefined) rows(doc.adjustments, 'Reward adjustments');

    const goalRepairs: { memberId: string; rewardId: string; missing: 'member' | 'reward' }[] = [];
    let goals: Doc | undefined;
    if (doc.goals !== undefined) {
      if (!isRecord(doc.goals)) throw new Error('Reward goals must be a member mapping.');
      const rewardIds = new Set(rewards.map((reward) => reward.id));
      goals = {};
      for (const [memberId, rewardId] of Object.entries(doc.goals)) {
        if (!validFamilyId(memberId)) throw new Error('A reward goal needs a valid member identity.');
        if (typeof rewardId !== 'string' || !rewardId) throw new Error('A reward goal must name a reward.');
        if (!members.has(memberId)) goalRepairs.push({ memberId, rewardId, missing: 'member' });
        else if (!rewardIds.has(rewardId)) goalRepairs.push({ memberId, rewardId, missing: 'reward' });
        else goals[memberId] = rewardId;
      }
    }

    const evidence: RestorePlan['evidence'] = {};
    if (Object.keys(orphanedBalances).length > 0) evidence.historicalOrphans = { policy: HISTORICAL_ORPHANS_POLICY, balances: orphanedBalances };
    if (repairs.length > 0) evidence.rewardAssignmentRepairs = { policy: REWARD_REPAIR_POLICY, records: repairs };
    if (goalRepairs.length > 0) evidence.savingsGoalRepairs = { policy: GOAL_REPAIR_POLICY, records: goalRepairs };

    if (lostRequests.length > 0) evidence.rewardRequestRepairs = { policy: REQUEST_REPAIR_POLICY, records: lostRequests };

    const changed = repairs.length > 0 || goalRepairs.length > 0 || lostRequests.length > 0;
    if (!changed) return { missing: [], evidence };
    const { goals: _dropped, requests: _requests, ...rest } = doc;
    const keptRequests = requests.filter((request) => !lostRequests.includes(request));
    const repaired: Doc = { ...rest, rewards, balances, ...(keptRequests.length > 0 ? { requests: keptRequests } : {}), ...(goals && Object.keys(goals).length > 0 ? { goals } : {}) };
    return { doc: repaired, missing: [], evidence };
  },
};
