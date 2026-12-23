/** "Ask a grown-up first", through the real routes, the real password file and the real rewards file. */
import { beforeEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import * as login from '@/app/api/auth/login/route';
import * as data from '../data/route';
import * as ledger from '../ledger/route';
import * as rewards from '../route';
import * as askFirst from '../ask-first/route';
import * as answers from '../requests/[id]/route';
import { clearAuthCache, setPassword } from '@/lib/auth';
import { setGrownUpCode, updateGrownUpPrefs } from '@/lib/grown-up-code-data';
import { readRewardData } from '@/lib/reward-data';
import type { RewardRequest } from '@/lib/reward-requests';
import { seedDataFile } from '@/test-utils';

const PASSWORD = 'a-long-password-for-tests';
const at = '2026-01-01T00:00:00.000Z';
let grownUp = '';

function ask(url: string, init: { method?: string; cookie?: string; body?: unknown } = {}): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init.method ?? 'GET',
    headers: init.cookie ? { cookie: init.cookie } : {},
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}
const redeem = (body: Record<string, unknown> = {}, cookie?: string) => rewards.POST(ask('/api/rewards', { method: 'POST', cookie, body: { rewardId: 'trip', memberId: 'mia', expectedBalance: 31, ...body } }));
const answer = (id: string, said: unknown, cookie = grownUp) => answers.POST(ask(`/api/rewards/requests/${id}`, { method: 'POST', cookie, body: { answer: said } }), { params: Promise.resolve({ id }) });
const setting = (on: unknown, cookie = grownUp) => askFirst.PUT(ask('/api/rewards/ask-first', { method: 'PUT', cookie, body: { on } }));
interface Answer { asked?: { id: string }; balances: Record<string, number>; redemptions: unknown[]; requests: RewardRequest[]; goals: Record<string, string>; code?: string; request?: RewardRequest }
const json = async (res: Response) => await res.json() as Answer;

beforeEach(async () => {
  await fs.rm(path.join(process.cwd(), 'data'), { recursive: true, force: true });
  clearAuthCache();
  await seedDataFile('data/family.json', { members: [
    { id: 'mia', name: 'Mia', color: '#22c55e', createdAt: at, updatedAt: at },
    { id: 'noah', name: 'Noah', color: '#60a5fa', createdAt: at, updatedAt: at },
  ], migrated: true });
  await seedDataFile('data/rewards.json', {
    rewards: [{ id: 'trip', name: 'Ice cream trip', emoji: '🍦', cost: 25, memberIds: [], enabled: true }],
    balances: { mia: 31, noah: 3 }, goals: { mia: 'trip' }, redemptions: [],
  });
  await setPassword(PASSWORD);
  const res = await login.POST(ask('/api/auth/login', { method: 'POST', body: { password: PASSWORD, rememberMe: false } }));
  grownUp = (res.headers.get('set-cookie') ?? '').split(';')[0];
});

describe('the setting', () => {
  it('is off until a grown-up turns it on, and a reward is then taken at once as ever', async () => {
    const taken = await json(await redeem());
    expect(taken).not.toHaveProperty('asked');
    expect(taken.balances.mia).toBe(6);
    expect(taken.redemptions).toHaveLength(1);
  });

  it('is a signed-in grown-up\'s to change, and only to on or off', async () => {
    expect((await setting(true, '')).status).toBe(401);
    expect((await setting('yes')).status).toBe(400);
    expect(await (await setting(true)).json()).toEqual({ askFirst: true });
    expect(await (await rewards.GET(ask('/api/rewards'))).json()).toMatchObject({ askFirst: true });
    expect(await (await setting(false)).json()).toEqual({ askFirst: false });
    expect(await readRewardData()).not.toHaveProperty('askFirst');
  });

  it('survives a change to the reward list', async () => {
    await setting(true);
    await redeem();
    const { rewards: list, revision } = await (await rewards.GET(ask('/api/rewards'))).json();
    const saved = await data.PUT(ask('/api/rewards/data', { method: 'PUT', cookie: grownUp, body: { rewards: [{ ...list[0], cost: 30 }], revision } }));
    expect(saved.status).toBe(200);
    expect(await readRewardData()).toMatchObject({ askFirst: true, requests: [{ cost: 25, status: 'waiting' }] });
  });
});

describe('asking', () => {
  beforeEach(async () => { await setting(true); });

  it('holds the tickets and redeems nothing, twice tapped or not', async () => {
    const [first, second] = await Promise.all([redeem(), redeem()]).then((both) => Promise.all(both.map(json)));
    expect(first.asked).toEqual(second.asked);
    const third = await json(await redeem({ expectedBalance: 6 }));
    expect(third.asked).toEqual(first.asked);
    expect(third).toMatchObject({ balances: { mia: 6 }, redemptions: [], goals: {}, requests: [{ memberId: 'mia', status: 'waiting' }] });
    expect(third.requests).toHaveLength(1);
  });

  it('is refused like a redeem when the tickets are not there', async () => {
    const res = await redeem({ memberId: 'noah', expectedBalance: 3 });
    expect(res.status).toBe(400);
    expect((await readRewardData()).requests).toBeUndefined();
  });

  it('needs no code, and a signed-in grown-up takes the reward at once', async () => {
    await setGrownUpCode('1234');
    await updateGrownUpPrefs({ actions: ['redeem'], unlockMinutes: undefined });
    expect((await redeem()).status).toBe(200);
    await answer((await readRewardData()).requests![0].id, 'notYet');
    const taken = await json(await redeem({}, grownUp));
    expect(taken).not.toHaveProperty('asked');
    expect(taken.redemptions).toHaveLength(1);
  });

  it('shows in the ticket history as kept aside, so the feed adds up', async () => {
    await redeem();
    const { rows, summary } = await (await ledger.GET(ask('/api/rewards/ledger?member=mia'))).json();
    expect(rows).toMatchObject([{ kind: 'asked', delta: -25, title: 'Ice cream trip' }]);
    expect(summary).toMatchObject({ spent: 0 });
  });
});

describe('answering', () => {
  let id = '';
  beforeEach(async () => {
    await setting(true);
    id = (await json(await redeem())).asked!.id;
  });

  it('is a grown-up\'s to do', async () => {
    expect((await answer(id, 'yes', '')).status).toBe(401);
    expect((await answer(id, 'maybe')).status).toBe(400);
    expect((await readRewardData()).requests![0].status).toBe('waiting');
  });

  it('yes redeems, not yet gives everything back', async () => {
    expect(await json(await answer(id, 'yes'))).toMatchObject({ balances: { mia: 6 }, redemptions: [{ rewardName: 'Ice cream trip', cost: 25 }], request: { status: 'yes' } });
    await seedDataFile('data/rewards.json', { ...(await readRewardData()), balances: { mia: 31 }, redemptions: [], requests: [], goals: { mia: 'trip' } });
    const next = (await json(await redeem())).asked!.id;
    expect(await json(await answer(next, 'notYet'))).toMatchObject({ balances: { mia: 31 }, redemptions: [], goals: { mia: 'trip' } });
  });

  it('gives two grown-ups answering at once one result', async () => {
    const [yes, no] = await Promise.all([answer(id, 'yes'), answer(id, 'notYet')]);
    expect([yes.status, no.status].sort()).toEqual([200, 409]);
    const told = await json(yes.status === 409 ? yes : no);
    const stands = yes.status === 200 ? 'yes' : 'notYet';
    expect(told).toMatchObject({ code: 'rewards.alreadyAnswered', request: { status: stands } });
    const after = await readRewardData();
    expect(after.redemptions).toHaveLength(stands === 'yes' ? 1 : 0);
    expect(after.balances.mia).toBe(stands === 'yes' ? 6 : 31);
    expect((await answer(id, stands)).status).toBe(200);
    expect((await readRewardData()).redemptions).toHaveLength(stands === 'yes' ? 1 : 0);
  });

  it('still answers what was waiting when the setting is turned off', async () => {
    await setting(false);
    expect((await answer(id, 'yes')).status).toBe(200);
  });

  it('says so when a week has gone by, with the tickets back', async () => {
    const stored = await readRewardData();
    await seedDataFile('data/rewards.json', { ...stored, requests: [{ ...stored.requests![0], askedAt: new Date(Date.now() - 8 * 86_400_000).toISOString() }] });
    expect(await (await rewards.GET(ask('/api/rewards'))).json()).toMatchObject({ balances: { mia: 31 } });
    const res = await answer(id, 'yes');
    expect(res.status).toBe(404);
    expect(await json(res)).toMatchObject({ code: 'rewards.requestGone', balances: { mia: 31 }, redemptions: [] });
  });
});
