import { describe, it, expect, beforeEach, vi } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import { createRemoteAccessController, type RemoteAccessDeps } from '../remote-access-controller';
import { readRemoteAccess } from '../remote-access-data';
import type { LinkPoll, RemoteService, ServiceFailure } from '../remote-service';

const FILE = () => path.join(process.cwd(), 'data', 'remote-access.json');
const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const UNREACHABLE: ServiceFailure = { ok: false, reason: 'unreachable' };
const NOT_KNOWN: ServiceFailure = { ok: false, reason: 'refused', status: 401, code: 'hub.notRecognised' };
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
    standing: { ok: true, subscribed: true, address: 'https://smith.example', next: 'setUp', website: 'https://account.example' } as
      Awaited<ReturnType<RemoteService['hubStanding']>>,
    unlink: { ok: true } as Awaited<ReturnType<RemoteService['unlink']>>,
    asked: [] as number[],
    started: [] as string[],
    standingAsks: 0,
    unlinked: [] as string[],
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
  };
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
  return { controller: createRemoteAccessController(deps), state, pass, deps, waiting: () => timers.filter((t) => !t.off).length };
}

beforeEach(async () => {
  await fs.rm(FILE(), { force: true });
});

describe('linking a hub', () => {
  it('asks for a code, shows it, and never shows the long code or a key', async () => {
    const { controller, state } = rig();
    expect(await controller.startLinking()).toEqual({ ok: true });
    expect(state.started).toEqual(['Kitchen']);
    const facts = await controller.facts();
    expect(facts).toEqual({
      serviceConfigured: true,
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
    state.polls = [{ ok: true, status: 'pending', interval: 5 }, { ok: true, status: 'linked', hubKey: HUB_KEY }];
    await controller.startLinking();
    await pass(10);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 10_000 }, ended: null });
    expect(state.notes).toEqual(['linked']);
    expect(waiting()).toBe(0);
    await pass(60);
    expect(state.asked).toEqual([5, 10]);

    const facts = await controller.facts();
    expect(facts.linked).toEqual({ label: 'Kitchen', reachable: true, step: 'ready', address: 'https://smith.example', website: 'https://account.example' });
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
    expect(await controller.facts()).toEqual({ serviceConfigured: true, ended: null, linking: null, linked: null });
    expect(waiting()).toBe(0);
    await pass(60);
    expect(state.asked).toEqual([5]);
  });

  it('a yes that lands while cancel is pressed still links: the key is never thrown away', async () => {
    const { controller, state, pass, deps } = rig();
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
    expect(await controller.facts()).toEqual({ serviceConfigured: false, ended: null, linking: null, linked: null });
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
    state.polls = [{ ok: true, status: 'linked', hubKey: HUB_KEY }];
    await controller.startLinking();
    await pass(5);
    expect(await controller.startLinking()).toEqual({ ok: false, refusal: 'alreadyLinked' });
  });
});

describe('a linked hub', () => {
  async function linkedRig() {
    const made = rig();
    made.state.polls = [{ ok: true, status: 'linked', hubKey: HUB_KEY }];
    await made.controller.startLinking();
    await made.pass(5);
    return made;
  }

  it('says what the service says is next', async () => {
    const { controller, state, pass } = await linkedRig();
    const steps = [['subscribe', 'subscribe'], ['chooseAddress', 'chooseAddress'], ['setUp', 'ready'], [null, 'ready']] as const;
    for (const [next, step] of steps) {
      state.standing = { ok: true, subscribed: next !== 'subscribe', address: null, next, website: null };
      await pass(11);
      expect((await controller.facts()).linked).toEqual({ label: 'Kitchen', reachable: true, step, address: null, website: 'https://fallback.example' });
    }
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

  it('forgets a key the service no longer knows, and says why', async () => {
    const { controller, state } = await linkedRig();
    state.standing = NOT_KNOWN;
    expect(await controller.facts()).toEqual({ serviceConfigured: true, ended: 'unlinkedElsewhere', linking: null, linked: null });
    expect(state.notes).toEqual(['linked', 'unlinkedElsewhere']);
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
  });

  it('stop and remove unlinks at the service, then forgets the key', async () => {
    const { controller, state } = await linkedRig();
    expect(await controller.remove()).toEqual({ ok: true });
    expect(state.unlinked).toEqual([HUB_KEY]);
    expect(await controller.facts()).toEqual({ serviceConfigured: true, ended: null, linking: null, linked: null });
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
  });

  it('stop and remove also clears a key the service has already forgotten', async () => {
    const { controller, state } = await linkedRig();
    state.unlink = NOT_KNOWN;
    expect(await controller.remove()).toEqual({ ok: true });
    expect((await readRemoteAccess()).linked).toBeNull();
  });

  it('stop and remove keeps the key when the service cannot be told', async () => {
    const { controller, state } = await linkedRig();
    state.unlink = UNREACHABLE;
    expect(await controller.remove()).toEqual({ ok: false, refusal: 'serviceUnreachable' });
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
