import { describe, expect, it } from 'vitest';
import type { RewardData } from '@/lib/reward-data';
import { answerRequest, askForReward, requestNewsFor, settleRequests, ticketsWithHeld, validateRequests, waitingRequests } from '@/lib/reward-requests';

const NOW = Date.parse('2026-12-22T18:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const trip = { id: 'trip', name: 'Ice cream trip', emoji: '🍦', cost: 25, description: '', memberIds: [], enabled: true };
const film = { id: 'film', name: 'Pick the film', emoji: '🎬', cost: 5, description: '', memberIds: [], enabled: true };
const start = (overrides: Partial<RewardData> = {}): RewardData => ({ rewards: [trip, film], balances: { mia: 31, noah: 4 }, redemptions: [], ...overrides });
const ask = (data: RewardData, reward = trip, id = 'q1', now = NOW) => askForReward(data, { id, reward, memberId: 'mia', memberName: 'Mia', now });
const answer = (data: RewardData, said: 'yes' | 'notYet', id = 'q1', now = NOW + 1000) => answerRequest(data, id, said, { now, redemptionId: 'red1' });

describe('asking for a reward', () => {
  it('holds the tickets, so what is left is what can still be spent', () => {
    const { data, request, isNew } = ask(start());
    expect(isNew).toBe(true);
    expect(request).toMatchObject({ rewardId: 'trip', rewardName: 'Ice cream trip', cost: 25, memberName: 'Mia', status: 'waiting' });
    expect(data.balances).toEqual({ mia: 6, noah: 4 });
    expect(data.redemptions).toEqual([]);
    expect(ticketsWithHeld(data, 'mia')).toBe(31);
  });

  it('is one request however often it is asked, and another reward is another', () => {
    const once = ask(start()).data;
    const again = ask(once, trip, 'q2');
    expect(again).toMatchObject({ isNew: false, data: once, request: { id: 'q1' } });
    const both = ask(once, film, 'q3').data;
    expect(both.balances.mia).toBe(1);
    expect(waitingRequests(both.requests).map((r) => r.id)).toEqual(['q1', 'q3']);
    expect(ticketsWithHeld(both, 'mia')).toBe(31);
  });
});

describe('answering', () => {
  it('yes makes the redemption at the price that was asked, and moves no more tickets', () => {
    const asked = ask(start()).data;
    const dearer = { ...asked, rewards: [{ ...trip, cost: 40, name: 'Gelato' }] };
    const { data, outcome } = answer(dearer, 'yes');
    expect(outcome).toBe('answered');
    expect(data.balances.mia).toBe(6);
    expect(data.redemptions).toEqual([{ id: 'red1', rewardId: 'trip', rewardName: 'Ice cream trip', memberId: 'mia', memberName: 'Mia', cost: 25, redeemedAt: new Date(NOW + 1000).toISOString() }]);
  });

  it('not yet gives the tickets back and redeems nothing', () => {
    const { data } = answer(ask(start()).data, 'notYet');
    expect(data.balances.mia).toBe(31);
    expect(data.redemptions).toEqual([]);
  });

  it('counts the first answer only: the same again is fine, another is told what stands', () => {
    const said = answer(ask(start()).data, 'yes').data;
    expect(answer(said, 'yes')).toMatchObject({ outcome: 'same', data: said, request: { status: 'yes' } });
    expect(answer(said, 'notYet')).toMatchObject({ outcome: 'other', data: said, request: { status: 'yes' } });
    expect(answer(said, 'yes', 'nobody')).toMatchObject({ outcome: 'gone', request: null });
  });

  it('still works when a chore was unticked meanwhile, as an unticked chore may go below zero anywhere', () => {
    const asked = ask(start()).data;
    const { data } = answer({ ...asked, balances: { ...asked.balances, mia: -2 } }, 'yes');
    expect(data.balances.mia).toBe(-2);
    expect(data.redemptions).toHaveLength(1);
  });

  it('works for a reward that is no longer on the list', () => {
    const { data } = answer({ ...ask(start()).data, rewards: [] }, 'yes');
    expect(data.redemptions[0].rewardName).toBe('Ice cream trip');
  });
});

describe('what somebody is saving for', () => {
  it('is over when they ask, and is back when the answer is not yet', () => {
    const asked = ask(start({ goals: { mia: 'trip', noah: 'film' } })).data;
    expect(asked.goals).toEqual({ noah: 'film' });
    expect(answer(asked, 'notYet').data.goals).toEqual({ mia: 'trip', noah: 'film' });
    expect(answer(asked, 'yes').data.goals).toEqual({ noah: 'film' });
  });

  it('never replaces a new pick, and never brings back a reward that is gone', () => {
    const asked = ask(start({ goals: { mia: 'trip' } })).data;
    expect(asked).not.toHaveProperty('goals');
    expect(answer({ ...asked, goals: { mia: 'film' } }, 'notYet').data.goals).toEqual({ mia: 'film' });
    expect(answer({ ...asked, rewards: [film] }, 'notYet').data).not.toHaveProperty('goals');
  });
});

describe('time passing', () => {
  it('gives the tickets back after seven days with no answer, and not a moment before', () => {
    const asked = ask(start({ goals: { mia: 'trip' } })).data;
    expect(settleRequests(asked, NOW + 7 * DAY - 1)).toBe(asked);
    const over = settleRequests(asked, NOW + 7 * DAY);
    expect(over).toMatchObject({ balances: { mia: 31 }, goals: { mia: 'trip' }, redemptions: [] });
    expect(over).not.toHaveProperty('requests');
  });

  it('forgets an answered one a week later without touching tickets', () => {
    const said = answer(ask(start()).data, 'yes').data;
    expect(settleRequests(said, NOW + 2 * DAY)).toBe(said);
    const later = settleRequests(said, NOW + 8 * DAY);
    expect(later.balances.mia).toBe(6);
    expect(later).not.toHaveProperty('requests');
  });

  it('lets go of the tickets of a row whose time cannot be read', () => {
    const asked = ask(start()).data;
    const broken = { ...asked, requests: [{ ...asked.requests![0], askedAt: 'whenever' }] };
    expect(settleRequests(broken, NOW).balances.mia).toBe(31);
  });

  it('tells somebody about a wait, and about a "not yet" for a day', () => {
    const asked = ask(start()).data;
    expect(requestNewsFor(asked.requests, 'mia', NOW)).toHaveLength(1);
    expect(requestNewsFor(asked.requests, 'noah', NOW)).toHaveLength(0);
    const no = answer(asked, 'notYet').data;
    expect(requestNewsFor(no.requests, 'mia', NOW + DAY / 2).map((r) => r.status)).toEqual(['notYet']);
    expect(requestNewsFor(no.requests, 'mia', NOW + 2 * DAY)).toHaveLength(0);
    // Asked again: the old answer is no news beside the new wait.
    const again = ask(no, trip, 'q2', NOW + 5000).data;
    expect(requestNewsFor(again.requests, 'mia', NOW + 6000).map((r) => r.id)).toEqual(['q2']);
    expect(requestNewsFor(answer(asked, 'yes').data.requests, 'mia', NOW + 2000)).toHaveLength(0);
  });
});

describe('a saved list of requests', () => {
  it('is taken as it was written and refused when it is anything else', () => {
    const asked = ask(start()).data;
    expect(validateRequests(undefined)).toBeNull();
    expect(validateRequests(asked.requests)).toBeNull();
    for (const wrong of ['x', [null], [{ ...asked.requests![0], cost: -1 }], [{ ...asked.requests![0], status: 'maybe' }], [{ ...asked.requests![0], memberId: '' }]]) {
      expect(validateRequests(wrong)).toEqual(expect.any(String));
    }
  });
});
