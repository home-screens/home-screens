import { describe, it, expect, beforeEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { createRemoteAccessController, type RemoteAccessDeps } from '../remote-access-controller';
import { readRemoteAccess, saveHubLink } from '../remote-access-data';
import type { LinkPoll, RemoteService, ServiceFailure } from '../remote-service';
import { madeUpLine } from './helpers/remote-access-rig';
import { pinnedHelpers } from '../remote-helper-release';

const FILE = () => path.join(process.cwd(), 'data', 'remote-access.json');
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const UNREACHABLE: ServiceFailure = { ok: false, reason: 'unreachable' };
const NOT_KNOWN: ServiceFailure = { ok: false, reason: 'refused', status: 401, code: 'hub.notRecognised' };
const SECRET = `eyJ${'s'.repeat(60)}`;
const NEVER_ON = {
  state: 'off', step: null, problem: null, stopped: null, everOn: false,
  link: 'notConnected', starting: false, retrying: false, linkSince: 0, lastConnectedAt: null, lastOpenedAt: null,
};
/** Linked, with the family's address still to be chosen on the website. */
const NO_ADDRESS = { ok: true, subscribed: true, address: null, next: 'chooseAddress', setUp: false, website: 'https://account.example', nextUrl: null, helper: null, renewCertificateAt: null } as const;
const TOO_MANY: ServiceFailure = { ok: false, reason: 'refused', status: 429, code: 'request.tooMany' };

/**
 * A made-up service and a clock turned by hand. `polls` is what the service
 * answers to each ask in turn (the last one repeats); `asked` is when it was
 * asked, in seconds since the test began.
 */
function rig(over: Partial<RemoteAccessDeps> = {}) {
  let now = 0;
  let codes = 0;
  const timers: Array<{ at: number; run: () => Promise<void>; off: boolean }> = [];
  const state = {
    start: null as ServiceFailure | null,
    website: 'https://account.example' as string | null,
    polls: [{ ok: true, status: 'pending', interval: 5 }] as Array<LinkPoll | ServiceFailure>,
    standing: { ok: true, subscribed: true, address: 'https://smith.example', next: 'setUp', setUp: false, website: 'https://account.example', nextUrl: null, helper: null, renewCertificateAt: null } as
      Awaited<ReturnType<RemoteService['hubStanding']>>,
    unlink: { ok: true } as Awaited<ReturnType<RemoteService['unlink']>>,
    setUp: { ok: true, address: 'https://smith.example', connector: { kind: 'cloudflared', token: SECRET } } as Awaited<ReturnType<RemoteService['setUp']>>,
    asked: [] as number[],
    started: [] as string[],
    standingAsks: 0,
    unlinked: [] as string[],
    cutOffs: [] as string[],
    renames: [] as string[],
    rename: null as ServiceFailure | null,
    /** How the made-up service tidies a name it is sent. */
    keeps: (label: string) => label,
    cancelled: [] as string[],
    cutOff: { ok: true } as Awaited<ReturnType<RemoteService['cutOff']>>,
    notes: [] as string[],
  };
  const service: RemoteService = {
    async startLink(label) {
      state.started.push(label);
      if (state.start) return state.start;
      codes += 1;
      return {
        ok: true, deviceCode: `hsd_${String(codes).repeat(30)}`, userCode: `ABCD-234${codes + 1}`,
        website: state.website, expiresIn: 1800, interval: 5,
      };
    },
    async cancelLink(deviceCode) {
      state.cancelled.push(deviceCode);
      return { ok: true, cancelled: true };
    },
    async pollLink() {
      state.asked.push(now / 1000);
      return state.polls.length > 1 ? state.polls.shift()! : state.polls[0];
    },
    async hubStanding() {
      state.standingAsks += 1;
      return state.standing;
    },
    async unlink(hubKey) {
      state.unlinked.push(hubKey);
      return state.unlink;
    },
    async rename(_hubKey, label) {
      state.renames.push(label);
      if (state.rename) return state.rename;
      const kept = state.keeps(label);
      if (state.standing.ok) state.standing = { ...state.standing, label: kept };
      return { ok: true, label: kept };
    },
    async setUp() {
      // From here on the service says it holds a line for this hub.
      if (state.setUp.ok && state.standing.ok) state.standing = { ...state.standing, setUp: true };
      return state.setUp;
    },
    async rotate() {
      return { ok: true, connector: { kind: 'cloudflared', token: SECRET } };
    },
    async cutOff(hubKey) {
      state.cutOffs.push(hubKey);
      if (!state.cutOff.ok) return state.cutOff;
      // From here on the service says it holds no line for this hub.
      if (state.standing.ok) state.standing = { ...state.standing, setUp: false };
      return state.cutOff;
    },
    checkPass: async () => ({ ok: false, reason: 'unreachable' }),
    certificate: async () => ({ ok: false, reason: 'unreachable' }),
    relayPass: async () => ({ ok: false, reason: 'unreachable' }),
    endedSignIns: async () => ({ ok: false, reason: 'unreachable' }),
  };
  const made = madeUpLine();
  const deps: RemoteAccessDeps = {
    service,
    siteFallback: 'https://fallback.example',
    now: () => now,
    later(ms, run) {
      const timer = { at: now + ms, run, off: false };
      timers.push(timer);
      return () => { timer.off = true; };
    },
    label: async () => 'Kitchen',
    note: (event) => { state.notes.push(event); },
    line: made.line,
    ...over,
  };
  /** Turns the clock on, running what falls due and letting each answer land. */
  async function pass(seconds: number): Promise<void> {
    const until = now + seconds * 1000;
    for (;;) {
      const due = timers.filter((t) => !t.off && t.at <= until).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.off = true;
      now = due.at;
      await due.run();
    }
    now = until;
  }
  return { controller: createRemoteAccessController(deps), state, world: made.world, pass, deps, waiting: () => timers.filter((t) => !t.off).length };
}

beforeEach(async () => {
  await fs.rm(FILE(), { force: true });
});

describe('a home that is renamed after it was linked', () => {
  const linkedAs = async (label: string) => {
    await saveHubLink({ hubKey: HUB_KEY, label, linkedAt: 0 });
  };
  const called = (label: string) => ({ ...NO_ADDRESS, label });

  it('tells the service its name when the service has another, and shows the name the website shows', async () => {
    await linkedAs('home-screens');
    const { controller, state } = rig({ label: async () => 'Main display' });
    state.standing = called('home-screens');
    expect((await controller.facts()).linked?.label).toBe('Main display');
    expect(state.renames).toEqual(['Main display']);
    expect((await readRemoteAccess()).linked?.label).toBe('Main display');
  });

  it('says nothing while the two agree, or while the service says no name at all', async () => {
    await linkedAs('Kitchen');
    const { controller, state, pass } = rig();
    state.standing = called('Kitchen');
    await controller.facts();
    state.standing = NO_ADDRESS;
    await pass(11);
    expect((await controller.facts()).linked?.label).toBe('Kitchen');
    expect(state.renames).toEqual([]);
  });

  it('does not say a name again that the service answered and keeps a little differently', async () => {
    await linkedAs('home-screens');
    const { controller, state, pass } = rig({ label: async () => 'The Smiths!' });
    state.standing = called('home-screens');
    state.keeps = (label) => label.replace('!', '');
    for (let n = 0; n < 4; n++) {
      expect((await controller.facts()).linked?.label).toBe('The Smiths');
      await pass(11);
    }
    expect(state.renames).toEqual(['The Smiths!']);
  });

  it('goes on under the old name when the service does not take the new one, and says it again later', async () => {
    await linkedAs('home-screens');
    const { controller, state, pass } = rig({ label: async () => 'Main display' });
    state.standing = called('home-screens');
    state.rename = { ok: false, reason: 'refused', status: 404, code: 'request.notFound' };
    for (let n = 0; n < 3; n++) {
      const facts = await controller.facts();
      expect(facts.linked).toMatchObject({ label: 'home-screens', reachable: true, step: 'chooseAddress' });
      await pass(11);
    }
    expect(state.renames).toEqual(['Main display']);
    state.rename = null;
    await pass(15 * 60);
    expect((await controller.facts()).linked?.label).toBe('Main display');
    expect(state.renames).toEqual(['Main display', 'Main display']);
  });

  it('still hears where it stands when its own name cannot be read', async () => {
    await linkedAs('home-screens');
    const { controller, state } = rig({ label: async () => { throw new Error('no settings'); } });
    state.standing = called('home-screens');
    expect((await controller.facts()).linked).toMatchObject({ label: 'home-screens', reachable: true });
    expect(state.renames).toEqual([]);
  });
});

describe('linking a hub', () => {
  it('asks for a code, shows it, and never shows the long code or a key', async () => {
    const { controller, state } = rig();
    expect(await controller.startLinking()).toEqual({ ok: true });
    expect(state.started).toEqual(['Kitchen']);
    const facts = await controller.facts();
    expect(facts).toEqual({
      serviceConfigured: true,
      helper: 'fetched',
      ended: null,
      linked: null,
      linking: { userCode: 'ABCD-2342', linkUrl: 'https://account.example/link?code=ABCD-2342', label: 'Kitchen', secondsLeft: 1800 },
    });
    expect(JSON.stringify(facts)).not.toContain('hsd_');
  });

  it('sends the grown-up to the fallback website when the service names none', async () => {
    const { controller, state } = rig();
    state.website = null;
    await controller.startLinking();
    expect((await controller.facts()).linking?.linkUrl).toBe('https://fallback.example/link?code=ABCD-2342');
  });

  it('starts nothing when there is no website to send anybody to', async () => {
    const { controller, state } = rig({ siteFallback: null });
    state.website = null;
    expect(await controller.startLinking()).toEqual({ ok: false, refusal: 'serviceUnreachable' });
    expect((await readRemoteAccess()).linking).toBeNull();
  });

  it('keeps the code on the screen when the button is pressed twice', async () => {
    const { controller, state } = rig();
    await Promise.all([controller.startLinking(), controller.startLinking()]);
    await controller.startLinking();
    expect(state.started).toHaveLength(1);
  });

  it('asks at the pace the service set, and slower when told to slow down', async () => {
    const { controller, state, pass } = rig();
    state.polls = [
      { ok: true, status: 'pending', interval: 5 },
      { ok: true, status: 'slowDown', interval: 10 },
      { ok: true, status: 'pending', interval: 10 },
    ];
    await controller.startLinking();
    await pass(4);
    expect(state.asked).toEqual([]);
    await pass(31);
    expect(state.asked).toEqual([5, 10, 20, 30]);
  });

  it('keeps the key the moment it is handed over, and stops asking', async () => {
    const { controller, state, pass, waiting } = rig();
    state.standing = NO_ADDRESS;
    state.polls = [{ ok: true, status: 'pending', interval: 5 }, { ok: true, status: 'linked', hubKey: HUB_KEY }];
    await controller.startLinking();
    await pass(10);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 10_000, refusedSince: null, refusedSeenMs: 0, refusedLastAt: null, opensItself: true }, ended: null, access: null });
    expect(state.notes).toEqual(['linked']);
    expect(waiting()).toBe(1);
    await pass(60);
    expect(state.asked).toEqual([5, 10]);

    const facts = await controller.facts();
    expect(facts.linked).toEqual({ label: 'Kitchen', reachable: true, keyRefused: false, step: 'chooseAddress', address: null, website: 'https://account.example', nextUrl: null, helperStopsOn: null, access: NEVER_ON });
    expect(JSON.stringify(facts)).not.toContain(HUB_KEY);
  });

  it('says the code ran out, or was refused, when the service says so', async () => {
    for (const status of ['expired', 'refused'] as const) {
      await fs.rm(FILE(), { force: true });
      const { controller, state, pass, waiting } = rig();
      state.polls = [{ ok: true, status }];
      await controller.startLinking();
      await pass(5);
      expect(await controller.facts()).toMatchObject({ ended: status, linking: null, linked: null });
      expect(waiting()).toBe(0);
    }
  });

  it('a new code after one ran out is waited on like the first', async () => {
    const { controller, state, pass } = rig();
    state.polls = [{ ok: true, status: 'expired' }, { ok: true, status: 'pending', interval: 5 }];
    await controller.startLinking();
    await pass(5);
    expect(await controller.startLinking()).toEqual({ ok: true });
    expect((await controller.facts()).linking?.userCode).toBe('ABCD-2343');
    await pass(5);
    expect(state.asked).toEqual([5, 10]);
  });

  it('cancel stops the asking and leaves nothing to explain', async () => {
    const { controller, state, pass, waiting } = rig();
    await controller.startLinking();
    await pass(5);
    await controller.cancelLinking();
    expect(await controller.facts()).toEqual({ serviceConfigured: true, helper: 'fetched', ended: null, linking: null, linked: null });
    expect(waiting()).toBe(0);
    await pass(60);
    expect(state.asked).toEqual([5]);
    // The service is told, so the code on the screen stops working on the website too.
    expect(state.cancelled).toEqual([`hsd_${'1'.repeat(30)}`]);
  });

  it('cancel does not wait on the service, and a service that cannot be told changes nothing here', async () => {
    const { controller, deps } = rig();
    deps.service!.cancelLink = () => new Promise(() => {});
    await controller.startLinking();
    await controller.cancelLinking();
    expect((await controller.facts()).linking).toBeNull();
    deps.service!.cancelLink = async () => { throw new Error('offline'); };
    await controller.startLinking();
    await controller.cancelLinking();
    expect((await controller.facts()).linking).toBeNull();
  });

  it('cancel with no code being waited on tells the service nothing', async () => {
    const { controller, state } = rig();
    await controller.cancelLinking();
    expect(state.cancelled).toEqual([]);
  });

  it('a yes that lands while cancel is pressed still links: the key is never thrown away', async () => {
    const { controller, state, pass, deps } = rig();
    state.standing = NO_ADDRESS;
    let answer!: (value: LinkPoll) => void;
    deps.service!.pollLink = () => new Promise<LinkPoll>((resolve) => { answer = resolve; });
    await controller.startLinking();
    const asking = pass(5);
    await vi.waitFor(() => expect(answer).toBeDefined());
    await controller.cancelLinking();
    answer({ ok: true, status: 'linked', hubKey: HUB_KEY });
    await asking;
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    expect(state.notes).toEqual(['linked']);
  });

  it('keeps trying a service it cannot reach, until the code is past collecting', async () => {
    const { controller, state, pass } = rig();
    state.polls = [UNREACHABLE];
    await controller.startLinking();
    await pass(1800);
    expect((await controller.facts()).linking).not.toBeNull();
    // Ten minutes past the code's own end a yes can still be collected.
    await pass(590);
    expect((await readRemoteAccess()).linking).not.toBeNull();
    await pass(20);
    expect(await controller.facts()).toMatchObject({ ended: 'expired', linking: null });
  });

  it('collects a key from a service that comes back in time', async () => {
    const { controller, state, pass } = rig();
    state.standing = NO_ADDRESS;
    state.polls = [UNREACHABLE, UNREACHABLE, { ok: true, status: 'linked', hubKey: HUB_KEY }];
    await controller.startLinking();
    await pass(15);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });

  it('backs off when the service says it is asked too often', async () => {
    const { controller, state, pass } = rig();
    state.polls = [TOO_MANY];
    await controller.startLinking();
    await pass(200);
    expect(state.asked).toEqual([5, 15, 35, 75, 135, 195]);
  });

  it('gives up on a code the service will not hear at all', async () => {
    const { controller, state, pass } = rig();
    state.polls = [{ ok: false, reason: 'refused', status: 400, code: 'request.invalid' }];
    await controller.startLinking();
    await pass(5);
    expect(await controller.facts()).toMatchObject({ ended: 'expired', linking: null });
  });

  it('picks the waiting back up after a restart, from the file alone', async () => {
    const first = rig();
    await first.controller.startLinking();
    // A second controller is the hub after a restart: same file, nothing in memory.
    const second = rig();
    second.state.standing = NO_ADDRESS;
    second.state.polls = [{ ok: true, status: 'linked', hubKey: HUB_KEY }];
    await second.controller.resume();
    await second.controller.resume();
    expect(second.waiting()).toBe(1);
    await second.pass(5);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });
});

describe('what stops linking from starting', () => {
  it('no service address', async () => {
    const { controller } = rig({ service: null });
    expect(await controller.startLinking()).toEqual({ ok: false, refusal: 'serviceUnreachable' });
    expect(await controller.facts()).toEqual({ serviceConfigured: false, helper: 'fetched', ended: null, linking: null, linked: null });
    await expect(fs.stat(FILE())).rejects.toThrow();
  });

  it('a service that cannot be reached, or says too many', async () => {
    const { controller, state } = rig();
    state.start = UNREACHABLE;
    expect(await controller.startLinking()).toEqual({ ok: false, refusal: 'serviceUnreachable' });
    state.start = TOO_MANY;
    expect(await controller.startLinking()).toEqual({ ok: false, refusal: 'tooMany' });
    await expect(fs.stat(FILE())).rejects.toThrow();
  });

  it('a hub that is linked already', async () => {
    const { controller, state, pass } = rig();
    state.standing = NO_ADDRESS;
    state.polls = [{ ok: true, status: 'linked', hubKey: HUB_KEY }];
    await controller.startLinking();
    await pass(5);
    expect(await controller.startLinking()).toEqual({ ok: false, refusal: 'alreadyLinked' });
  });
});

describe('a linked hub', () => {
  /** Linked, with remote access never turned on and not about to turn itself on. */
  async function linkedRig(over: Partial<RemoteAccessDeps> = {}) {
    const made = rig(over);
    await made.pass(5);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5000 });
    return made;
  }

  it('says what the service says is next', async () => {
    const { controller, state, pass } = await linkedRig();
    const steps = [['subscribe', 'subscribe'], ['chooseAddress', 'chooseAddress'], ['setUp', 'ready'], [null, 'ready']] as const;
    for (const [next, step] of steps) {
      state.standing = { ok: true, subscribed: next !== 'subscribe', address: null, next, setUp: false, website: null, nextUrl: null, helper: null, renewCertificateAt: null };
      await pass(11);
      expect((await controller.facts()).linked).toEqual({ label: 'Kitchen', reachable: true, keyRefused: false, step, address: null, website: 'https://fallback.example', nextUrl: null, helperStopsOn: null, access: NEVER_ON });
    }
  });

  it('says the day its helper stops only when the service names a newer one than this computer has', async () => {
    const made = madeUpLine();
    const { controller, state, pass } = await linkedRig({ line: made.line });
    const standing = { ok: true, subscribed: true, address: null, next: null, setUp: false, website: null, nextUrl: null } as const;
    state.standing = { ...standing, helper: { oldest: '9999.1.0', until: '2027-02-02' }, renewCertificateAt: null };
    await pass(11);
    expect((await controller.facts()).linked?.helperStopsOn).toBe('2027-02-02');
    // The service cannot be asked: what it said last still stands.
    state.standing = { ok: false, reason: 'unreachable' };
    await pass(11);
    expect((await controller.facts()).linked).toMatchObject({ reachable: false, helperStopsOn: '2027-02-02' });
    const { version } = pinnedHelpers()[0];
    made.world.helperVersion = version;
    state.standing = { ...standing, helper: { oldest: version, until: '2027-02-02' }, renewCertificateAt: null };
    await pass(11);
    expect((await controller.facts()).linked?.helperStopsOn).toBeNull();
    // One that came with the install can be older than the one this release carries.
    made.world.helperVersion = '2024.1.0';
    await pass(11);
    expect((await controller.facts()).linked?.helperStopsOn).toBe('2027-02-02');
    // One that will not say is not called too old.
    made.world.helperVersion = null;
    await pass(11);
    expect((await controller.facts()).linked?.helperStopsOn).toBeNull();
    state.standing = { ...standing, helper: null, renewCertificateAt: null };
    await pass(11);
    expect((await controller.facts()).linked?.helperStopsOn).toBeNull();
  });

  it('asks the service once for a page that asks often', async () => {
    const { controller, state, pass } = await linkedRig();
    await Promise.all([controller.facts(), controller.facts(), controller.facts()]);
    await controller.facts();
    expect(state.standingAsks).toBe(1);
    await pass(11);
    await controller.facts();
    expect(state.standingAsks).toBe(2);
  });

  it('keeps what the service said last when it cannot be reached', async () => {
    const { controller, state, pass } = await linkedRig();
    await controller.facts();
    state.standing = UNREACHABLE;
    await pass(11);
    expect((await controller.facts()).linked).toMatchObject({ reachable: false, step: 'ready', address: 'https://smith.example' });
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });

  it('reads a step it has never heard of as needing an update, and will not turn on for it', async () => {
    const { controller, state } = await linkedRig();
    state.standing = { ok: true, subscribed: true, address: 'https://smith.example', next: 'other', setUp: false, website: null, nextUrl: null, helper: null, renewCertificateAt: null };
    expect((await controller.facts()).linked).toMatchObject({ reachable: true, step: 'updateNeeded' });
    expect(await controller.turnOn()).toEqual({ ok: false, refusal: 'updateNeeded' });
  });

  it('keeps a key the service says it does not know for a day, saying so, and asks again by itself', async () => {
    const { controller, state, pass } = await linkedRig();
    state.standing = NOT_KNOWN;
    expect((await controller.facts()).linked).toMatchObject({ label: 'Kitchen', keyRefused: true });
    expect((await readRemoteAccess()).linked).toMatchObject({ hubKey: HUB_KEY, refusedSince: 5000 });
    expect(state.notes).toEqual([]);
    expect(await controller.turnOn()).toEqual({ ok: false, refusal: 'notLinked' });
    // With no page open, about every quarter of an hour.
    const before = state.standingAsks;
    await pass(60 * 60);
    expect(state.standingAsks - before).toBe(4);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });

  it('forgets that key once the service has not known it for a day, and says why', async () => {
    const { controller, state, pass } = await linkedRig();
    state.standing = NOT_KNOWN;
    await controller.facts();
    await pass(23 * 60 * 60);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    await pass(60 * 60 + 60);
    expect(await controller.facts()).toEqual({ serviceConfigured: true, helper: 'fetched', ended: 'unlinkedElsewhere', linking: null, linked: null });
    expect(state.notes).toEqual(['unlinkedElsewhere']);
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
    // Nothing goes on asking about a link that is gone.
    const asks = state.standingAsks;
    await pass(60 * 60);
    expect(state.standingAsks).toBe(asks);
  }, 20_000);

  it('keeps the link when the service knows the key again within the day', async () => {
    const { controller, state, pass } = await linkedRig();
    const known = state.standing;
    state.standing = NOT_KNOWN;
    await controller.facts();
    await pass(2 * 60 * 60);
    state.standing = known;
    await pass(16 * 60);
    expect((await readRemoteAccess()).linked).toMatchObject({ hubKey: HUB_KEY, refusedSince: null });
    expect((await controller.facts()).linked).toMatchObject({ keyRefused: false, step: 'ready' });
    // And a later refusal counts its day from then, not from the first time.
    state.standing = NOT_KNOWN;
    await pass(23 * 60 * 60);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });

  it('goes on counting the day after a restart, and starts nothing meanwhile', async () => {
    const first = await linkedRig();
    first.state.standing = NOT_KNOWN;
    await first.controller.facts();
    await first.pass(23 * 60 * 60 + 10 * 60);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    const second = rig({ now: () => 5000 + 24.5 * 60 * 60_000 });
    second.state.standing = NOT_KNOWN;
    await second.controller.resume();
    expect(second.state.standingAsks).toBe(0);
    expect((await second.controller.facts()).linked).toBeNull();
    expect((await readRemoteAccess()).ended).toBe('unlinkedElsewhere');
  }, 20_000);

  it('does not give the link up because a day went by on the clock with the hub turned off, or because the clock was wrong', async () => {
    const first = await linkedRig();
    first.state.standing = NOT_KNOWN;
    await first.controller.facts();
    // One refusal, then nothing seen for three days: off, or a clock that was set while it ran.
    const second = rig({ now: () => 5000 + 3 * 24 * 60 * 60_000 });
    second.state.standing = NOT_KNOWN;
    await second.controller.resume();
    expect((await second.controller.facts()).linked).toMatchObject({ keyRefused: true });
    expect((await readRemoteAccess()).linked).toMatchObject({ hubKey: HUB_KEY, refusedSince: 5000, refusedSeenMs: 60 * 60_000 });
  });

  it('does not take a refusal that is not about the key for the service not knowing it', async () => {
    const { controller, state } = await linkedRig();
    state.standing = { ok: false, reason: 'refused', status: 401, code: 'request.unauthorised' };
    expect((await controller.facts()).linked).toMatchObject({ reachable: false, keyRefused: false });
    expect((await readRemoteAccess()).linked).toMatchObject({ hubKey: HUB_KEY, refusedSince: null });
  });

  it('stop and remove unlinks at the service, then forgets the key', async () => {
    const { controller, state } = await linkedRig();
    expect(await controller.remove()).toEqual({ ok: true });
    expect(state.unlinked).toEqual([HUB_KEY]);
    expect(await controller.facts()).toEqual({ serviceConfigured: true, helper: 'fetched', ended: null, linking: null, linked: null });
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
  });

  it('stop and remove also clears a key the service has already forgotten', async () => {
    const { controller, state } = await linkedRig();
    state.unlink = NOT_KNOWN;
    expect(await controller.remove()).toEqual({ ok: true });
    expect((await readRemoteAccess()).linked).toBeNull();
  });

  it('stop and remove keeps the key when the service cannot be told, and says the hub is still linked', async () => {
    const { controller, state } = await linkedRig();
    state.unlink = UNREACHABLE;
    expect(await controller.remove()).toEqual({ ok: false, refusal: 'stillLinked' });
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    const unknown = await linkedRig({ service: null });
    expect(await unknown.controller.remove()).toEqual({ ok: false, refusal: 'stillLinked' });
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });

  it('stop and remove on a hub that is not linked calls off a waiting code and asks the service nothing', async () => {
    const { controller, state, waiting } = rig();
    await controller.startLinking();
    expect(await controller.remove()).toEqual({ ok: true });
    expect(state.unlinked).toEqual([]);
    expect(waiting()).toBe(0);
    expect((await readRemoteAccess()).linking).toBeNull();
  });
});

describe('opening a linked hub\'s address', () => {
  /** Waits, in real time, for the steps to get as far as they can: they keep the hub's real file. */
  async function until(what: () => Promise<boolean>): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if (await what()) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('never happened');
  }
  const linkedRig = async (over: Partial<RemoteAccessDeps> = {}) => {
    const made = rig(over);
    await made.pass(5);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5000 });
    return made;
  };
  const stateOf = async (controller: ReturnType<typeof rig>['controller']) => (await controller.facts()).linked?.access.state;

  it('turns on, and the page is told nothing secret', async () => {
    const { controller, world } = await linkedRig();
    expect(await controller.turnOn()).toEqual({ ok: true });
    await until(async () => await stateOf(controller) === 'on');
    const facts = await controller.facts();
    expect(facts.helper).toBe('fetched');
    expect(facts.linked).toMatchObject({ address: 'https://smith.example', access: { state: 'on', link: 'connected', everOn: true } });
    expect(world.disk.secret).toBe(SECRET);
    expect(world.knocks).toEqual(['https://smith.example']);
    for (const text of [JSON.stringify(facts), await fs.readFile(FILE(), 'utf8')]) {
      expect(text).not.toContain(SECRET);
    }
    expect(JSON.stringify(facts)).not.toContain(HUB_KEY);
  });

  describe('by itself, once linked', () => {
    /** Links through the website's yes, as a family does. Nobody presses anything after that. */
    async function justLinked(set: (made: ReturnType<typeof rig>) => void = () => {}, over: Partial<RemoteAccessDeps> = {}) {
      const made = rig(over);
      made.state.polls = [{ ok: true, status: 'linked', hubKey: HUB_KEY }];
      set(made);
      await made.controller.startLinking();
      await made.pass(5);
      return made;
    }
    const isOpen = (made: ReturnType<typeof rig>) => async () => (await readRemoteAccess()).access?.proved === true && made.world.doorOpen;

    it('opens straight away when the address is chosen already, with no page open', async () => {
      const made = await justLinked();
      await until(isOpen(made));
      expect(await stateOf(made.controller)).toBe('on');
    });

    it('waits for the address, and opens soon after it is chosen', async () => {
      const made = await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      await made.pass(10 * 60);
      expect(made.world.did).toEqual([]);
      made.state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' };
      await made.pass(15);
      await until(isOpen(made));
    });

    it('opens as the page is read, so the page never offers a button for it', async () => {
      const made = await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      expect(await stateOf(made.controller)).toBe('off');
      made.state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' };
      await made.pass(11);
      expect(await stateOf(made.controller)).not.toBe('off');
      // Seen through to the end, so nothing of this hub is still under way in the next case.
      await until(isOpen(made));
    });

    it('asks less often once the address has been left for later, and once an hour after the first day', async () => {
      const made = await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      await made.pass(2 * 60 * 60);
      const before = made.state.standingAsks;
      await made.pass(60 * 60);
      expect(made.state.standingAsks - before).toBe(12);
      await made.pass(22 * 60 * 60);
      const later = made.state.standingAsks;
      await made.pass(12 * 60 * 60);
      expect(made.state.standingAsks - later).toBe(12);
    }, 20_000);

    it('stops offering three days after linking: nothing asks the service any more, and the address opens only when a grown-up turns it on', async () => {
      const made = await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      await made.pass(3 * 24 * 60 * 60);
      expect(made.waiting()).toBe(0);
      // Chosen on the website months later, for backups or the phones.
      made.state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' };
      const asks = made.state.standingAsks;
      await made.pass(150 * 24 * 60 * 60);
      expect(made.state.standingAsks).toBe(asks);
      // The page is read, and offers the button: reading it opens nothing.
      expect((await made.controller.facts()).linked).toMatchObject({ step: 'ready', access: { state: 'off', everOn: false } });
      await made.controller.recheck();
      expect(made.world.did).toEqual([]);
      expect((await readRemoteAccess()).access).toBeNull();
      // Nor does a restart.
      const restarted = rig({ now: () => 200 * 24 * 60 * 60_000 });
      restarted.state.standing = made.state.standing;
      await restarted.controller.resume();
      expect(restarted.waiting()).toBe(0);
      expect((await restarted.controller.facts()).linked?.access.state).toBe('off');
      expect(restarted.world.did).toEqual([]);
      // The button still works.
      expect(await made.controller.turnOn()).toEqual({ ok: true });
      await until(isOpen(made));
    }, 20_000);

    it('goes on waiting after a restart', async () => {
      await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      const after = rig();
      await after.controller.resume();
      await after.pass(15);
      await until(isOpen(after));
    });

    it('stays closed while something is in the way, with no clock running, and opens when the password or the network rule is put right', async () => {
      const made = await justLinked(({ world }) => { world.block = 'noPassword'; });
      // Only somebody at home can change this, so nothing goes on asking the service about it.
      expect(made.waiting()).toBe(0);
      const asks = made.state.standingAsks;
      await made.pass(6 * 60 * 60);
      expect(made.state.standingAsks).toBe(asks);
      expect((await readRemoteAccess()).access).toBeNull();
      expect(made.world.did).toEqual([]);
      made.world.block = null;
      await made.controller.recheck();
      await until(isOpen(made));
    });

    it('opens as the page is read once what was in the way is gone', async () => {
      const made = await justLinked(({ world }) => { world.block = 'onlyAllowedNetworks'; });
      expect(await stateOf(made.controller)).toBe('off');
      expect(made.waiting()).toBe(0);
      made.world.block = null;
      expect(await stateOf(made.controller)).not.toBe('off');
      await until(isOpen(made));
    });

    it('sets no clock for a door that was moved, and tries once more after a restart', async () => {
      const made = await justLinked(({ world }) => { world.doorWhereServiceSends = false; });
      expect(made.waiting()).toBe(0);
      expect((await readRemoteAccess()).access).toBeNull();
      // Started again with the door back where the service sends visitors.
      const restarted = rig();
      await restarted.controller.resume();
      expect(restarted.waiting()).toBe(1);
      await restarted.pass(15);
      await until(isOpen(restarted));
    });

    it('goes on waiting for the address once what was in the way is gone', async () => {
      const made = await justLinked(({ state, world }) => { state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' }; world.block = 'shortPassword'; });
      expect(made.waiting()).toBe(0);
      made.state.standing = NO_ADDRESS;
      made.world.block = null;
      await made.pass(11);
      await made.controller.recheck();
      expect(made.waiting()).toBe(1);
      made.state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' };
      await made.pass(15);
      await until(isOpen(made));
    });

    it('keeps its patience through a restart while the service is not answering', async () => {
      const made = await justLinked(({ state }) => { state.setUp = UNREACHABLE; });
      await until(async () => (await made.controller.facts()).linked?.access.retrying === true);
      expect((await readRemoteAccess()).access).toMatchObject({ wanted: true, failed: null, proved: false, byItself: true });

      // The hub starts again before the network is up. Nobody is home to press "Try again".
      const after = rig();
      after.state.setUp = UNREACHABLE;
      await after.controller.resume();
      await until(async () => (await after.controller.facts()).linked?.access.retrying === true);
      await after.pass(60);
      expect((await after.controller.facts()).linked?.access).toMatchObject({ state: 'settingUp', problem: null });
      expect((await readRemoteAccess()).access).toMatchObject({ wanted: true, failed: null });
      after.state.setUp = { ok: true, address: 'https://smith.example', connector: { kind: 'cloudflared', token: SECRET } };
      await after.pass(5 * 60);
      await until(isOpen(after));
    });

    it('is not opened again after a grown-up turned it off, before or after it opened', async () => {
      const early = await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      await early.controller.turnOff();
      early.state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' };
      await early.pass(60 * 60);
      expect(await stateOf(early.controller)).toBe('off');
      expect(early.world.doorOpen).toBe(false);

      await fs.rm(FILE(), { force: true });
      const late = await justLinked();
      await until(isOpen(late));
      await late.controller.turnOff();
      await late.pass(60 * 60);
      const restarted = rig();
      await restarted.controller.resume();
      await restarted.pass(60 * 60);
      expect(await stateOf(restarted.controller)).toBe('off');
      expect(restarted.world.doorOpen).toBe(false);
    });

    it('stops waiting when the hub is unlinked first, and never waits where there is no helper', async () => {
      const made = await justLinked(({ state }) => { state.standing = NO_ADDRESS; });
      await made.controller.remove();
      await made.pass(15);
      expect(made.waiting()).toBe(0);
      const none = await justLinked(() => {}, { line: madeUpLine({ helper: null }).line });
      expect(none.waiting()).toBe(0);
      expect((await readRemoteAccess()).access).toBeNull();
    });

    it('opens once a service that lost track of the hub knows it again', async () => {
      const made = await justLinked(({ state }) => { state.standing = NOT_KNOWN; });
      await made.pass(60);
      expect(made.world.did.filter((what) => what !== 'helper.stop' && what !== 'door.close' && what !== 'removeSecret')).toEqual([]);
      made.state.standing = { ...NO_ADDRESS, address: 'https://smith.example', next: 'setUp' };
      await made.pass(16 * 60);
      await until(isOpen(made));
    });
  });

  it('is refused on a hub that is not linked', async () => {
    const { controller, world } = rig();
    expect(await controller.turnOn()).toEqual({ ok: false, refusal: 'notLinked' });
    expect(world.did).toEqual([]);
  });

  it.each(['subscribe', 'chooseAddress'] as const)('is refused while the website still wants something (%s)', async (next) => {
    const { controller, state, world } = await linkedRig();
    state.standing = { ok: true, subscribed: next !== 'subscribe', address: null, next, setUp: false, website: null, nextUrl: null, helper: null, renewCertificateAt: null };
    expect(await controller.turnOn()).toEqual({ ok: false, refusal: 'notReady' });
    expect(world.did).toEqual([]);
  });

  it('is refused the first time when the service cannot be asked', async () => {
    const { controller, state } = await linkedRig();
    state.standing = UNREACHABLE;
    expect(await controller.turnOn()).toEqual({ ok: false, refusal: 'serviceUnreachable' });
  });

  it('is refused while something is in the way, and on a computer with no helper', async () => {
    const blocked = await linkedRig();
    blocked.world.block = 'onlyAllowedNetworks';
    expect(await blocked.controller.turnOn()).toEqual({ ok: false, refusal: 'blocked' });
    await fs.rm(FILE(), { force: true });
    const none = await linkedRig({ line: madeUpLine({ helper: null }).line });
    expect(await none.controller.turnOn()).toEqual({ ok: false, refusal: 'cannotRun' });
    expect((await none.controller.facts()).helper).toBe('none');
  });

  it('tells the service when it is turned off, and makes the line afresh when turned back on', async () => {
    const { controller, state, world } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    await controller.turnOff();
    expect(await stateOf(controller)).toBe('off');
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    await until(async () => state.cutOffs.length === 1);
    await until(async () => world.disk.secret === null);
    expect(world.disk).toEqual({ helper: 'real', secret: null });
    expect(await controller.turnOn()).toEqual({ ok: true });
    await until(async () => await stateOf(controller) === 'on');
    expect(world.disk.secret).toBe(SECRET);
  });

  it('turns off and back on without the service when the service is out of reach', async () => {
    const { controller, state, world } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    state.cutOff = UNREACHABLE;
    state.standing = UNREACHABLE;
    await controller.turnOff();
    expect(await stateOf(controller)).toBe('off');
    await until(async () => state.cutOffs.length === 1);
    expect(world.disk).toEqual({ helper: 'real', secret: SECRET });
    expect(await controller.turnOn()).toEqual({ ok: true });
    await until(async () => await stateOf(controller) === 'on');
    expect(world.process.running).toBe(true);
  });

  it('opens again by itself once an ended subscription is running again', async () => {
    const { controller, state, world, pass } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    const running = state.standing;
    state.standing = { ...running, subscribed: false, next: 'subscribe', setUp: false } as typeof state.standing;
    await pass(11);
    expect(await stateOf(controller)).toBe('off');
    expect(world.doorOpen).toBe(false);
    // Nobody opens the page: the hub's own ask, a minute on, finds the subscription running.
    state.standing = { ...running, setUp: false } as typeof state.standing;
    const asks = state.standingAsks;
    await pass(61);
    expect(state.standingAsks).toBeGreaterThan(asks);
    await until(async () => world.doorOpen);
    expect(await stateOf(controller)).toBe('on');
  });

  it('comes back on by itself after a restart', async () => {
    const before = await linkedRig();
    await before.controller.turnOn();
    await until(async () => await stateOf(before.controller) === 'on');
    const after = rig();
    after.world.disk = before.world.disk;
    after.state.standing = before.state.standing;
    await after.controller.resume();
    await until(async () => after.world.process.link === 'connected');
    expect(await stateOf(after.controller)).toBe('on');
    expect(after.world.knocks).toEqual([]);
  });

  it('comes back on after a restart even when the hub has not been told where the service is', async () => {
    const before = await linkedRig();
    await before.controller.turnOn();
    await until(async () => await stateOf(before.controller) === 'on');
    // The same hub started again without HS_REMOTE_SERVICE_URL: its helper needs no service to run.
    const after = rig({ service: null });
    after.world.disk = before.world.disk;
    await after.controller.resume();
    await until(async () => after.world.process.link === 'connected');
    expect(after.world.doorOpen).toBe(true);
    expect((await after.controller.facts()).linked?.access.state).toBe('on');
  });

  it('stop and remove closes the address, unlinks, then removes the helper and its secret', async () => {
    const { controller, state, world } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    world.did.length = 0;
    const order: string[] = [];
    const unlinkedAt = () => { order.push(...world.did, 'unlink'); };
    const realUnlink = state.unlink;
    Object.defineProperty(state, 'unlink', { get: () => { unlinkedAt(); return realUnlink; } });
    expect(await controller.remove()).toEqual({ ok: true });
    // The address is closed before the service is asked, and the helper goes once it has answered.
    expect(order).toEqual(['helper.stop', 'door.close', 'unlink']);
    expect(world.did).toEqual(['helper.stop', 'door.close', 'helper.stop', 'door.close', 'removeAll']);
    expect(world.disk).toEqual({ helper: 'absent', secret: null });
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
    expect((await controller.facts()).linked).toBeNull();
  });

  it('stop and remove with the service out of reach closes the address and removes nothing: a hub that was turned off, still linked', async () => {
    const { controller, state, world, pass } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    state.unlink = UNREACHABLE;
    state.cutOff = UNREACHABLE;
    expect(await controller.remove()).toEqual({ ok: false, refusal: 'stillLinked' });
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    expect(await stateOf(controller)).toBe('off');
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    // The helper is kept, so turning on again fetches nothing, and the hub owes the service the word that the address closed.
    expect(world.did).not.toContain('removeAll');
    await until(async () => (await readRemoteAccess()).access?.cutOffOwed === true);
    expect(world.disk).toEqual({ helper: 'real', secret: SECRET });

    // The service is back: it hears by itself that the address closed, with nobody pressing anything.
    state.cutOff = { ok: true };
    const told = state.cutOffs.length;
    await pass(61);
    await until(async () => (await readRemoteAccess()).access?.cutOffOwed === false);
    expect(state.cutOffs.length).toBe(told + 1);
    expect(world.disk.secret).toBeNull();

    // Pressed again, it goes through.
    state.unlink = { ok: true };
    expect(await controller.remove()).toEqual({ ok: true });
    expect(world.disk).toEqual({ helper: 'absent', secret: null });
    expect((await readRemoteAccess()).linked).toBeNull();
  });

  it('turns itself off when told the password or the network rule changed', async () => {
    const { controller, world } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    world.block = 'shortPassword';
    await controller.recheck();
    expect((await controller.facts()).linked?.access).toMatchObject({ state: 'off', stopped: 'password' });
    expect(world.process.running).toBe(false);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
  });

  it('turns itself off when the service says the subscription ended', async () => {
    const { controller, state, world, pass } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    state.standing = { ok: true, subscribed: false, address: 'https://smith.example', next: 'subscribe', setUp: false, website: null, nextUrl: null, helper: null, renewCertificateAt: null };
    await pass(11);
    expect((await controller.facts()).linked).toMatchObject({ step: 'subscribe', access: { state: 'off', stopped: 'subscription' } });
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
  });

  it('stops the helper and forgets its secret when the hub was unlinked on the website', async () => {
    const { controller, state, world, pass } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    const known = state.standing;
    state.standing = NOT_KNOWN;
    await pass(11);
    // The address closes at once. The link is kept for a day, in case the service only lost track of this hub.
    expect((await controller.facts()).linked).toMatchObject({ keyRefused: true });
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    expect(world.disk.secret).toBeNull();
    // Reading the page again and again starts nothing while the key is refused.
    world.did.length = 0;
    await controller.facts();
    await controller.resume();
    expect(world.did).not.toContain('helper.start');
    // The service knows the hub again: the address that was open opens again by itself.
    state.standing = known;
    await pass(16 * 60);
    await until(async () => await stateOf(controller) === 'on' && world.process.running);
    expect((await controller.facts()).linked).toMatchObject({ keyRefused: false });
  });

  it('stays closed when a grown-up turns it off while the service does not know the hub, and does not open by itself afterwards', async () => {
    const { controller, state, world, pass } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    const known = state.standing;
    state.standing = NOT_KNOWN;
    await pass(11);
    // Still meant to be open: it would come back by itself.
    expect((await controller.facts()).linked).toMatchObject({ keyRefused: true });
    expect(await stateOf(controller)).not.toBe('off');
    await controller.turnOff();
    expect(await stateOf(controller)).toBe('off');
    expect((await readRemoteAccess()).access).toMatchObject({ wanted: false });
    world.did.length = 0;
    state.standing = known;
    await pass(16 * 60);
    expect((await controller.facts()).linked).toMatchObject({ keyRefused: false });
    expect(await stateOf(controller)).toBe('off');
    expect(world.did).not.toContain('helper.start');
    expect(world.doorOpen).toBe(false);
  });

  it('forgets the link, with everything stopped, once the service has not known the hub for a day', async () => {
    const { controller, state, world, pass } = await linkedRig();
    await controller.turnOn();
    await until(async () => await stateOf(controller) === 'on');
    state.standing = NOT_KNOWN;
    await pass(11);
    await until(async () => (await controller.facts()).linked?.keyRefused === true);
    await pass(25 * 60 * 60);
    await until(async () => (await controller.facts()).linked === null);
    expect(await controller.facts()).toMatchObject({ ended: 'unlinkedElsewhere', linked: null });
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    expect(world.disk.secret).toBeNull();
  }, 20_000);
});
