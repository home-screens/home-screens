/**
 * From the change to the phone: the real routes, the real files and the real
 * HTTP client, against a stand-in service on this computer. What it was sent
 * is opened again with each phone's own key.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { NextRequest } from 'next/server';
import * as chores from '@/app/api/chores/route';
import * as skip from '@/app/api/chores/skip/route';
import * as notes from '@/app/api/notes/route';
import * as rewards from '@/app/api/rewards/route';
import { seedDataFile, silenceConsole } from '@/test-utils';
import { clearAuthCache, currentSignInMark, phoneSessionCookie, setPassword } from '../auth';
import { CLIENT_IP_HEADER } from '../client-ip';
import { __resetConfigReadCacheForTests } from '../config-cache';
import { deliverNews, deliverToday } from '../phone-delivery';
import { changePhone, createPhone, phoneUsingKey } from '../phone-keys';
import { __resetPhoneKeysForTests, phoneKeysFile, type PhoneEntry } from '../phone-keys-file';
import type { PhoneNews } from '../phone-news';
import { saveHubLink } from '../remote-access-data';
import { startSession } from '../timer-logic';
import { isoDateInTZ } from '../timezone';
import { openSealed } from './helpers/open-sealed';

silenceConsole();

const ZONE = 'America/Chicago';
const at = '2026-01-01T00:00:00.000Z';
const today = () => isoDateInTZ(new Date(), ZONE);

interface Sent { token: string; environment: string; sealed: string; collapseId?: string; urgent?: boolean; ttlSeconds?: number }
/** Every call the service got, and how it answers the next ones: a status and body, or "drop" the connection. */
const calls: { path: string; key: string | undefined; agent: string | undefined; messages: Sent[] }[] = [];
let answers: ('drop' | { status: number; body: unknown })[] = [];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => { raw += chunk; });
  req.on('end', () => {
    const { messages } = JSON.parse(raw) as { messages: Sent[] };
    calls.push({ path: `${req.method} ${req.url}`, key: req.headers.authorization, agent: req.headers['user-agent'], messages });
    const answer = answers.shift() ?? { status: 200, body: { results: messages.map(() => ({ status: 'sent' })) } };
    if (answer === 'drop') { req.socket.destroy(); return; }
    res.writeHead(answer.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(answer.body));
  });
});
const refusal = (status: number, code: string) => ({ status, body: { error: { code, message: code } } });

beforeAll(() => new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); }));
afterAll(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));

const phones = new Map<string, PhoneEntry>();
async function addPhone(name: string, change: Partial<Pick<PhoneEntry, 'choices' | 'quiet' | 'push'>> = {}): Promise<PhoneEntry> {
  const mark = (await currentSignInMark())!;
  const { phone } = await createPhone({ name, platform: 'ios', mark, door: 'home' });
  const token = Buffer.from(name.padEnd(16, '.')).toString('hex');
  const saved = (await changePhone(phone.id, mark, {
    choices: { rewards: true, allDone: true, notes: true, timers: true },
    push: { token, environment: 'production' },
    ...change,
  }))!;
  phones.set(token, saved);
  return saved;
}
/** What the phones were told, in the order the service got it. */
const heard = () => calls.flatMap(({ messages }) => messages.map((message) => {
  const phone = phones.get(message.token)!;
  return { phone: phone.name, ...JSON.parse(openSealed(phone.sealKey, phone.id, message.sealed)) };
}));
const whoHeard = () => heard().map(({ phone }) => phone);

async function ask(url: string, body: unknown, as?: PhoneEntry): Promise<NextRequest> {
  const cookie = as ? (await phoneSessionCookie(as, new Request('http://localhost'))).split(';')[0] : undefined;
  return new NextRequest(`http://localhost${url}`, { method: 'POST', headers: { [CLIENT_IP_HEADER]: '192.168.7.9', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
}
const timerNews = (): PhoneNews => ({ kind: 'timer', session: startSession({ kind: 'quick', durationSec: 300, targets: 'all' }, Date.now()), stepIndex: 0, waiting: false });
/** Long enough for a message that should not come to have come. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

const seedConfig = async (settings: Record<string, unknown> = {}) => {
  await seedDataFile('data/config.json', { version: 1, screens: [], settings: { timezone: ZONE, locale: 'en-US', calendar: {}, ...settings } });
  __resetConfigReadCacheForTests();
};
let links = 0;

beforeEach(async () => {
  calls.length = 0;
  answers = [];
  phones.clear();
  await fs.rm(path.join(process.cwd(), 'data'), { recursive: true, force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  await seedConfig();
  await seedDataFile('data/family.json', { members: [
    { id: 'noah', name: 'Noah', color: '#22c55e', emoji: '⚽', createdAt: at, updatedAt: at },
    { id: 'mia', name: 'Mia', color: '#60a5fa', emoji: '🦊', createdAt: at, updatedAt: at },
  ], migrated: true });
  await setPassword('a-long-password-for-tests');
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  // Another key each time, so a "not now" from the last test is not this hub's.
  await saveHubLink({ hubKey: `hsk_${String(++links).padStart(32, 'a')}`, label: 'Home', linkedAt: 1 });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe('asking for a reward', () => {
  const trip = { id: 'trip', name: 'Ice cream trip', emoji: '🍦', cost: 25, description: '', memberIds: [], enabled: true };
  const wants = async (as?: PhoneEntry) => rewards.POST(await ask('/api/rewards', { rewardId: 'trip', memberId: 'mia' }, as));

  it('reaches every phone that wants to know, locked for each', async () => {
    await seedDataFile('data/rewards.json', { rewards: [trip], balances: { mia: 31 }, redemptions: [], askFirst: true });
    const [dana] = [await addPhone('Dana'), await addPhone('Sam'), await addPhone('Off', { choices: { rewards: false, allDone: true, notes: true, timers: true } }), await addPhone('No address', { push: null })];
    const { asked } = await (await wants()).json();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ path: 'POST /v1/hub/push', key: `Bearer hsk_${String(links).padStart(32, 'a')}` });
    expect(calls[0].messages[0]).toEqual({ token: dana.push!.token, environment: 'production', sealed: expect.any(String), collapseId: asked.id, urgent: true });
    const words = { v: 1, id: expect.any(String), kind: 'reward', title: 'Mia is asking for a reward', body: '🍦 Ice cream trip, 25 tickets. Mia has 31.', tab: 'chores', requestId: asked.id, sentAt: expect.any(Number) };
    expect(heard()).toEqual([{ phone: 'Dana', ...words }, { phone: 'Sam', ...words }]);
    // The same tap again is the same request.
    await wants();
    await settle();
    expect(calls).toHaveLength(1);
  });

  it('is in the household\'s language', async () => {
    await seedConfig({ locale: 'de-DE' });
    await seedDataFile('data/rewards.json', { rewards: [{ ...trip, name: 'Eis' }], balances: { mia: 31 }, redemptions: [], askFirst: true });
    await addPhone('Dana');
    await wants();
    await vi.waitFor(() => expect(heard()).toMatchObject([{ title: 'Mia fragt nach einer Belohnung', body: '🍦 Eis, 25 Tickets. Mia hat 31.' }]));
  });

  it('says nothing when a signed-in grown-up takes one', async () => {
    await seedDataFile('data/rewards.json', { rewards: [trip], balances: { mia: 31 }, redemptions: [], askFirst: true });
    expect((await (await wants(await addPhone('Dana'))).json()).redemptions).toHaveLength(1);
    await settle();
    expect(calls).toEqual([]);
  });
});

describe('everybody done', () => {
  const chore = (id: string, assigneeIds: string[], rest = {}) => ({ id, name: id, emoji: '🧹', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds, rotation: 'fixed', createdAt: at, ...rest });
  const tick = async (choreId: string, memberId: string, direction: 'complete' | 'uncomplete' = 'complete', as?: PhoneEntry) => {
    const res = await chores.POST(await ask('/api/chores', { choreId, memberId, date: today(), direction }, as));
    expect(res.status).toBe(200);
    await settle();
  };
  beforeEach(() => seedDataFile('data/chores.json', { chores: [chore('dishes', ['noah', 'mia']), chore('bins', ['noah']), chore('car', ['mia'], { bonus: 'everyone' })] }));

  it('comes with the last chore of the last person, once a day, restart or not', async () => {
    await addPhone('Dana');
    await tick('dishes', 'noah');
    await tick('bins', 'noah');
    expect(calls).toEqual([]);
    await tick('dishes', 'mia');
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(heard()).toEqual([expect.objectContaining({ kind: 'allDone', title: 'All chores are done', body: 'Finished today: Noah and Mia.', tab: 'chores' })]);
    expect(calls[0].messages[0]).not.toHaveProperty('urgent');
    expect(calls[0].messages[0]).not.toHaveProperty('ttlSeconds');
    await tick('dishes', 'mia', 'uncomplete');
    await tick('dishes', 'mia');
    expect(calls).toHaveLength(1);
    // Kept in a file and in nothing else, so it holds through a restart; another day starts over.
    expect(JSON.parse(await fs.readFile('data/phone-news.json', 'utf8'))).toEqual({ allDoneOn: today() });
    await seedDataFile('data/phone-news.json', { allDoneOn: '2026-01-01' });
    await tick('dishes', 'mia', 'uncomplete');
    await tick('dishes', 'mia');
    await vi.waitFor(() => expect(calls).toHaveLength(2));
  });

  it('goes to the others when a phone ticked it', async () => {
    const dana = await addPhone('Dana');
    await addPhone('Sam');
    await tick('dishes', 'noah');
    await tick('bins', 'noah');
    await tick('dishes', 'mia', 'complete', dana);
    await vi.waitFor(() => expect(whoHeard()).toEqual(['Sam']));
  });

  it('is not used up while nobody is there to hear it', async () => {
    const dana = await addPhone('Dana');
    await tick('dishes', 'noah');
    await tick('bins', 'noah');
    // Dana's own tap, by mistake, and taken back.
    await tick('dishes', 'mia', 'complete', dana);
    await tick('dishes', 'mia', 'uncomplete', dana);
    expect(calls).toEqual([]);
    // Then the service has no answer.
    answers = ['drop', 'drop'];
    await tick('dishes', 'mia');
    await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: 5000 });
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile('data/phone-news.json', 'utf8'))).toEqual({ allDoneOn: null }));
    await tick('dishes', 'mia', 'uncomplete');
    await tick('dishes', 'mia');
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    expect(whoHeard().at(-1)).toBe('Dana');
    await vi.waitFor(async () => expect(JSON.parse(await fs.readFile('data/phone-news.json', 'utf8'))).toEqual({ allDoneOn: today() }));
  });

  it('comes when what was left is let off for today', async () => {
    const dana = await addPhone('Dana');
    await addPhone('Sam');
    await tick('dishes', 'noah');
    await tick('bins', 'noah');
    expect((await skip.POST(await ask('/api/chores/skip', { choreId: 'dishes', memberIds: ['mia'], date: today(), skipped: true }, dana))).status).toBe(200);
    await vi.waitFor(() => expect(heard()).toMatchObject([{ phone: 'Sam', body: 'Finished today: Noah.' }]));
  });

  it('is said once when two last chores land together', async () => {
    await addPhone('Dana');
    await tick('bins', 'noah');
    await Promise.all([tick('dishes', 'noah'), tick('dishes', 'mia')]);
    await vi.waitFor(() => expect(calls).not.toEqual([]));
    expect(calls).toHaveLength(1);
  });
});

describe('a new note', () => {
  it('goes to every phone but the one that wrote it', async () => {
    const dana = await addPhone('Dana');
    await addPhone('Sam');
    expect((await notes.POST(await ask('/api/notes', { text: 'Dentist at 4', authorId: 'noah' }, dana))).status).toBe(200);
    await vi.waitFor(() => expect(heard()).toEqual([expect.objectContaining({ phone: 'Sam', kind: 'note', title: 'New note from Noah', body: 'Dentist at 4', tab: 'notes' })]));
    expect((await notes.POST(await ask('/api/notes', { text: 'Back at 6' }, dana))).status).toBe(200);
    await vi.waitFor(() => expect(heard().at(-1)).toMatchObject({ title: 'New note', body: 'Back at 6' }));
  });
});

describe('quiet time', () => {
  // 22:30 in Chicago, and already the next morning in UTC.
  const LATE = new Date('2026-12-23T04:30:00Z');
  const note = (): PhoneNews => ({ kind: 'note', note: { id: 'n', text: 'Hi', pinned: false, important: false, life: '1d', createdAt: at, updatedAt: at, expiresAt: null } });

  it('is the household\'s, runs over midnight, and lets timers through', async () => {
    await addPhone('Night', { quiet: { from: '21:00', to: '07:00' } });
    await addPhone('Day', { quiet: { from: '09:00', to: '17:00' } });
    await addPhone('Until now', { quiet: { from: '21:00', to: '22:30' } });
    await deliverNews(note(), undefined, LATE);
    expect(whoHeard()).toEqual(['Day', 'Until now']);
    calls.length = 0;
    await deliverNews(note(), undefined, new Date('2026-12-23T12:59:00Z')); // 06:59
    expect(whoHeard()).toEqual(['Day', 'Until now']);
    calls.length = 0;
    await deliverNews(note(), undefined, new Date('2026-12-23T13:00:00Z')); // 07:00
    expect(whoHeard()).toEqual(['Night', 'Day', 'Until now']);
    calls.length = 0;
    await deliverNews(timerNews(), undefined, LATE);
    expect(heard().map(({ phone, title, body, tab }) => [phone, title, body, tab])).toEqual(['Night', 'Day', 'Until now'].map((phone) => [phone, 'Time\'s up!', '5 minute timer', 'timers']));
  });
});

describe('the service', () => {
  it('is told which Home Screens and which helper is asking, on every call', async () => {
    await addPhone('Dana');
    await deliverNews(timerNews());
    expect(calls[0].agent).toMatch(/^HomeScreensHub\/\d+\.\d+\.\d+\S*(?: cloudflared\/\d{4}\.\d+\.\d+)?(?: frpc\/\d+\.\d+\.\d+)?$/);
  });

  it('is told a timer running out is worth five minutes of trying, and nothing of the kind for the rest', async () => {
    await addPhone('Dana');
    await deliverNews(timerNews());
    expect(calls[0].messages[0]).toMatchObject({ urgent: true, ttlSeconds: 300 });
    await deliverNews({ kind: 'note', note: { id: 'n', text: 'Hi', pinned: false, important: false, life: '1d', createdAt: at, updatedAt: at, expiresAt: null } });
    expect(calls).toHaveLength(2);
    expect(calls[1].messages[0]).not.toHaveProperty('ttlSeconds');
  });

  it('locks a message with the keys the phone had before, until the phone has used its new ones', async () => {
    const mark = (await currentSignInMark())!;
    const signIn = 'account-sign-in-0001';
    const first = await createPhone({ name: 'Dana', platform: 'ios', mark, signIn, door: 'remote' });
    await changePhone(first.phone.id, mark, { choices: { rewards: true, allDone: true, notes: true, timers: true }, push: { token: 'ab'.repeat(32), environment: 'production' } });
    const firstSealKey = first.sealKey;
    const again = await createPhone({ name: 'Dana', platform: 'ios', mark, signIn, door: 'remote' });
    expect(again.sealKey).not.toBe(firstSealKey);
    // The answer with the new keys may never have arrived, and the old key still works: so do its notifications.
    await deliverNews(timerNews());
    expect(JSON.parse(openSealed(firstSealKey, first.phone.id, calls[0].messages[0].sealed))).toMatchObject({ kind: 'timer' });
    // It uses the new key, so it has it.
    expect(await phoneUsingKey(`Bearer ${again.key}`, mark, 'remote')).not.toBeNull();
    await deliverNews(timerNews());
    expect(JSON.parse(openSealed(again.sealKey, first.phone.id, calls[1].messages[0].sealed))).toMatchObject({ kind: 'timer' });
    expect(() => openSealed(firstSealKey, first.phone.id, calls[1].messages[0].sealed)).toThrow();
  });
  it('gets at most twenty at a time', async () => {
    for (let i = 0; i < 23; i++) await addPhone(`Phone ${i}`);
    await deliverNews(timerNews());
    expect(calls.map(({ messages }) => messages.length)).toEqual([20, 3]);
    expect(new Set(whoHeard()).size).toBe(23);
  });

  it('is asked once more when the connection drops, and then left alone', async () => {
    await addPhone('Dana');
    answers = ['drop'];
    await deliverNews(timerNews());
    expect(calls).toHaveLength(2);
    answers = ['drop', 'drop'];
    await deliverNews(timerNews());
    expect(calls).toHaveLength(4);
  });

  it('makes the hub forget the address of a phone without the app, and only that', async () => {
    const [dana, sam] = [await addPhone('Dana'), await addPhone('Sam')];
    answers = [{ status: 200, body: { results: [{ status: 'gone' }, { status: 'tooMany' }] } }];
    await deliverNews(timerNews());
    expect(JSON.parse(await fs.readFile('data/phone-keys.json', 'utf8')).phones).toMatchObject([{ id: dana.id, push: null }, { id: sam.id, push: { environment: 'production' } }]);
    await deliverNews(timerNews());
    expect(calls[1].messages).toHaveLength(1);
  });

  it('gets an Android phone\'s address as it came, next to an iPhone\'s', async () => {
    const token = `aB_c-D:${'Xy9'.repeat(40)}`;
    await addPhone('Dana');
    phones.set(token, await addPhone('Pixel', { push: { token, environment: 'android' } }));
    await deliverNews(timerNews());
    expect(calls[0].messages.map(({ environment }) => environment)).toEqual(['production', 'android']);
    expect(whoHeard()).toEqual(['Dana', 'Pixel']);
  });

  it('is told what replaces what, for an Android phone only when something can', async () => {
    const token = `aB_c-D:${'Xy9'.repeat(40)}`;
    await addPhone('Dana');
    phones.set(token, await addPhone('Pixel', { push: { token, environment: 'android' } }));
    const request = { id: 'r1', memberId: 'mia', memberName: 'Mia', rewardId: 'trip', rewardName: 'Trip', emoji: '🍦', cost: 25 };
    const timer = timerNews() as Extract<PhoneNews, { kind: 'timer' }>;
    await seedDataFile('data/chores.json', { chores: [{ id: 'bins', name: 'bins', emoji: '🧹', points: 1, frequency: 'daily', daysOfWeek: [0, 1, 2, 3, 4, 5, 6], timeOfDay: 'anytime', assigneeIds: ['noah'], rotation: 'fixed', createdAt: at }] });
    await seedDataFile('data/chore-completions.json', { completions: [{ choreId: 'bins', memberId: 'noah', date: today(), completedAt: at }] });
    await deliverNews({ kind: 'reward', request, balance: 31 } as PhoneNews);
    await deliverNews(timer);
    await deliverNews({ kind: 'note', note: { id: 'n', text: 'Hi', pinned: false, important: false, life: '1d', createdAt: at, updatedAt: at, expiresAt: null } });
    await deliverNews({ kind: 'allDone', date: today() });
    const idOf = (call: number) => heard()[call * 2].id as string;
    expect(calls.map(({ messages }) => messages.map(({ collapseId }) => collapseId))).toEqual([
      ['r1', 'r1'], [timer.session.id, timer.session.id], [idOf(2), undefined], [idOf(3), undefined],
    ]);
    expect(calls[2].messages[1]).not.toHaveProperty('collapseId');
  });

  it('may not reach one kind of phone yet: the address stays, and nobody waits a quarter of an hour', async () => {
    const token = `aB_c-D:${'Xy9'.repeat(40)}`;
    await addPhone('Dana');
    phones.set(token, await addPhone('Pixel', { push: { token, environment: 'android' } }));
    answers = [{ status: 200, body: { results: [{ status: 'gone' }, { status: 'notReady' }] } }];
    await deliverNews(timerNews());
    expect(calls).toHaveLength(1);
    // Dana's answer in the same batch still counted.
    expect(phoneKeysFile().phones.map(({ push }) => push)).toEqual([null, { token, environment: 'android' }]);
    await deliverNews(timerNews());
    expect(calls[1].messages).toMatchObject([{ token }]);
  });

  it.each([[402, 'subscription.needed'], [404, 'request.notFound'], [503, 'push.notReady']])('is left alone for a quarter of an hour after %i', async (status, code) => {
    await addPhone('Dana');
    vi.useFakeTimers({ toFake: ['Date'] });
    answers = [refusal(status, code)];
    await deliverNews(timerNews());
    await deliverNews(timerNews());
    vi.advanceTimersByTime(14 * 60_000);
    await deliverNews(timerNews());
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    await deliverNews(timerNews());
    await deliverNews(timerNews());
    expect(calls).toHaveLength(3);
  });

  it('is believed only when it answers for every message', async () => {
    const dana = await addPhone('Dana');
    await addPhone('Sam');
    for (const body of [{ results: [{ status: 'gone' }] }, { results: 'gone' }, [], null]) {
      answers = [{ status: 200, body }];
      await deliverNews(timerNews());
    }
    expect(phoneKeysFile().phones[0]).toMatchObject({ id: dana.id, push: { token: dana.push!.token } });
  });

  it('is not asked by a hub that is not linked, has no phones or has no password', async () => {
    await deliverNews(timerNews());
    await addPhone('Dana');
    vi.stubEnv('HS_REMOTE_ACCESS', '0');
    await deliverNews(timerNews());
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    await fs.rm('data/remote-access.json');
    await deliverNews(timerNews());
    expect(calls).toEqual([]);
  });

  it('never holds up or fails what caused the news', async () => {
    await addPhone('Dana');
    // It takes the request and never answers in time.
    const slow = http.createServer(() => {});
    await new Promise<void>((resolve) => { slow.listen(0, '127.0.0.1', resolve); });
    vi.stubEnv('HS_REMOTE_SERVICE_URL', `http://127.0.0.1:${(slow.address() as AddressInfo).port}`);
    const began = Date.now();
    expect((await notes.POST(await ask('/api/notes', { text: 'Hi' }, await addPhone('Sam')))).status).toBe(200);
    expect(Date.now() - began).toBeLessThan(1000);
    slow.closeAllConnections();
    slow.close();
    // A file nobody can read stops the notification and nothing else.
    await fs.writeFile('data/remote-access.json', 'not json');
    expect((await notes.POST(await ask('/api/notes', { text: 'Hi again' }, phones.values().next().value))).status).toBe(200);
    await settle();
  });
});

describe('a change on a phone\'s widgets', () => {
  it('goes locked and without words, in no hurry, and replaces nothing', async () => {
    const token = 'Google_token:'.padEnd(40, 'x');
    const phone = await addPhone('Dana', { push: { token, environment: 'android', widgets: true } });
    phones.set(token, phone);
    await deliverToday([phone]);
    // Exactly this: whether there are widgets is nobody else's business.
    expect(calls[0].messages).toEqual([{ token, environment: 'android', sealed: expect.any(String) }]);
    expect(heard()).toEqual([{ phone: 'Dana', v: 1, id: expect.any(String), kind: 'today', title: '', body: '', tab: '', sentAt: expect.any(Number) }]);
  });
});
