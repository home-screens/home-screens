import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readRemoteAccess, updateAccess, type AccessState, type RemoteAccessFile } from '../remote-access-data';
import { createRemoteLine, type RemoteLineHooks } from '../remote-access-line';
import type { RemoteHelper } from '../remote-helper-release';
import type { RemoteService, ServiceFailure } from '../remote-service';
import { handClock, madeUpLine, RELAY_AUTHORITY } from './helpers/remote-access-rig';

/**
 * The hub's file kept in memory, so the steps run to their next wait
 * without the test having to guess how long the disk takes. The file itself
 * has its own tests.
 */
const kept = vi.hoisted(() => ({ file: null as unknown, fullDisk: false }));
vi.mock('../remote-access-data', async (original) => {
  const real = await original<typeof import('../remote-access-data')>();
  const file = () => kept.file as RemoteAccessFile;
  return {
    ...real,
    readRemoteAccess: async () => structuredClone(file()),
    updateAccess: async (hubKey: string, change: (before: AccessState) => AccessState) => {
      if (kept.fullDisk) throw new Error('ENOSPC: no space left on device');
      if (file().linked?.hubKey !== hubKey) return null;
      file().access = change(file().access ?? real.ACCESS_OFF);
      return file().access;
    },
  };
});

const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const SECRET = `eyJ${'s'.repeat(60)}`;
const ADDRESS = 'https://smith.example';
const UNREACHABLE: ServiceFailure = { ok: false, reason: 'unreachable' };
const refused = (status: number, code: string): ServiceFailure => ({ ok: false, reason: 'refused', status, code });
const STANDING = { ok: true, subscribed: true, address: ADDRESS, next: null, setUp: true, website: null, nextUrl: null, helper: null, renewCertificateAt: null } as const;
/** In seconds, as the hand clock passes them. */
const DAY = 24 * 3600;
const PROVIDED: RemoteHelper = { kind: 'provided', path: '/usr/local/bin/helper' };

type World = ReturnType<typeof madeUpLine>['world'];

/** A linked hub, a made-up service and made-up parts. `world` may be handed on to stand for the same hub after a restart. */
function rig(over: { helper?: RemoteHelper | null; world?: World } = {}) {
  const clock = handClock();
  const made = madeUpLine({ helper: over.helper });
  if (over.world) {
    // The same storage, a new process: what was running is not.
    made.world.disk = over.world.disk;
    made.world.held = over.world.held;
  }
  const service = {
    /** Holds every answer to a set-up until the test lets it go. */
    setUpHold: null as Promise<void> | null,
    setUp: [{ ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }] as Array<Awaited<ReturnType<RemoteService['setUp']>>>,
    rotate: [{ ok: true, connector: { kind: 'cloudflared', token: `${SECRET}2` } }] as Array<Awaited<ReturnType<RemoteService['rotate']>>>,
    cutOff: { ok: true } as Awaited<ReturnType<RemoteService['cutOff']>>,
    /** What the service says when asked where this hub stands. */
    standing: UNREACHABLE as Awaited<ReturnType<RemoteService['hubStanding']>>,
    asked: [] as string[],
    /** The service takes the cut-off and does not answer, until `answerNow` or the line gives the ask up. */
    hangs: false,
    answerNow: () => {},
    gaveUp: 0,
  };
  const next = <T,>(list: T[]): T => (list.length > 1 ? list.shift()! : list[0]);
  const hooks = { unlinked: [] as string[], asks: 0 };
  const lineHooks: RemoteLineHooks = {
    async keyRefused(hubKey) { hooks.unlinked.push(hubKey); },
    askService() { hooks.asks += 1; },
  };
  const line = createRemoteLine({
    ...made.line,
    now: clock.now,
    later: clock.later,
    service: {
      startLink: async () => UNREACHABLE,
      pollLink: async () => UNREACHABLE, cancelLink: async () => UNREACHABLE,
      async hubStanding() { service.asked.push('standing'); return service.standing; },
      unlink: async () => ({ ok: true }),
      rename: async () => ({ ok: false, reason: 'unreachable' }),
      async setUp(_hubKey, certificateFor, withoutRelays) {
        service.asked.push(`setUp${certificateFor ? ` with a certificate for ${certificateFor}` : ''}${withoutRelays ? ' without relays' : ''}`);
        await service.setUpHold;
        return next(service.setUp);
      },
      async rotate() { service.asked.push('rotate'); return next(service.rotate); },
      async cutOff(_hubKey, giveUp) {
        service.asked.push('cutOff');
        if (service.hangs) {
          await new Promise<void>((resolve) => {
            service.answerNow = resolve;
            giveUp?.addEventListener('abort', () => { service.gaveUp += 1; resolve(); });
          });
        }
        return service.cutOff;
      },
      checkPass: async () => UNREACHABLE,
      certificate: async () => ({ ok: false, reason: 'unreachable' }),
    relayPass: async () => ({ ok: false, reason: 'unreachable' }),
    endedSignIns: async () => UNREACHABLE,
    },
  }, lineHooks);
  const access = async () => (await readRemoteAccess()).access;
  const facts = async () => line.facts(await access());
  return { line, world: made.world, service, hooks, clock, access, facts };
}

async function turnedOn(over: Parameters<typeof rig>[0] = {}) {
  const made = rig(over);
  expect(await made.line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: true });
  await made.clock.pass(1);
  expect((await made.facts()).state).toBe('on');
  made.world.did.length = 0;
  return made;
}

beforeEach(() => {
  kept.fullDisk = false;
  kept.file = { linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1, refusedSince: null, refusedSeenMs: 0, refusedLastAt: null, opensItself: false }, ended: null, access: null } satisfies RemoteAccessFile;
});

describe('turning remote access on', () => {
  it('works through every step in order and ends on', async () => {
    const { line, world, service, clock, facts, access } = rig();
    expect(await line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: true });
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp']);
    expect(world.did).toEqual(['saveSecret', 'check', 'fetch', 'check', 'door.open', 'helper.start']);
    expect(world.knocks).toEqual([ADDRESS]);
    expect(await facts()).toMatchObject({ state: 'on', step: null, problem: null, link: 'connected', everOn: true });
    expect(await access()).toEqual({ wanted: true, stopped: null, failed: null, proved: true, address: ADDRESS, byItself: false, cutOffOwed: false });
    expect(world.notes).toEqual(['on']);
  });

  it('never says the secret in what the page is told, and keeps it out of the hub\'s own file', async () => {
    const { facts } = await turnedOn();
    expect(JSON.stringify(await facts())).not.toContain('eyJ');
    expect(JSON.stringify(kept.file)).not.toContain('eyJ');
  });

  it('shows each step while it is the one being worked on', async () => {
    const { line, world, clock, facts } = rig();
    world.onStart = 'nothing';
    world.addressWorks = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'start' });
    world.process.link = 'connected';
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'try' });
    world.addressWorks = true;
    await clock.pass(5);
    expect(await facts()).toMatchObject({ state: 'on', step: null });
  });

  it('neither fetches nor checks a helper that came with the install', async () => {
    const { world, service } = await (async () => {
      const made = rig({ helper: PROVIDED });
      await made.line.turnOn(HUB_KEY, ADDRESS);
      await made.clock.pass(1);
      expect((await made.facts()).state).toBe('on');
      return made;
    })();
    expect(service.asked).toEqual(['setUp']);
    expect(world.did).toEqual(['saveSecret', 'door.open', 'helper.start']);
  });

  it('does not fetch a helper that is already there and real', async () => {
    const made = rig();
    made.world.disk.helper = 'real';
    await made.line.turnOn(HUB_KEY, ADDRESS);
    await made.clock.pass(1);
    expect(made.world.did).not.toContain('fetch');
    expect((await made.facts()).state).toBe('on');
  });

  it('fetches again when the helper on the hub is not the real one', async () => {
    const made = rig();
    made.world.disk.helper = 'notReal';
    await made.line.turnOn(HUB_KEY, ADDRESS);
    await made.clock.pass(1);
    expect(made.world.did.slice(0, 4)).toEqual(['saveSecret', 'check', 'fetch', 'check']);
    expect((await made.facts()).state).toBe('on');
  });

  it('asks for a new secret when the service made the line and the answer was lost', async () => {
    const { line, world, service, clock, facts } = rig();
    service.setUp = [refused(409, 'hub.alreadySetUp')];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp', 'rotate']);
    expect(world.disk.secret).toBe(`${SECRET}2`);
    expect((await facts()).state).toBe('on');
  });

  it('makes the line afresh when it was closed between the two asks', async () => {
    const { line, service, clock, facts } = rig();
    service.setUp = [refused(409, 'hub.alreadySetUp'), { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    service.rotate = [refused(409, 'hub.notSetUp')];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp', 'rotate', 'setUp']);
    expect((await facts()).state).toBe('on');
  });

  // The helper's words are a hint: some of what it prints repeats what a
  // visitor asked for. The service is asked, and only its answer is acted on.
  it.each([
    ['says the line is gone', { ...STANDING, setUp: false }],
    ['says the line is there, so the secret is an old one', STANDING],
  ] as const)('replaces the secret, once, when the helper hints its line is gone and the service %s', async (_words, standing) => {
    const { line, world, service, clock, facts } = rig();
    world.disk.secret = 'stale-secret-from-before';
    world.disk.helper = 'real';
    world.onStart = 'lineGone';
    world.lineGoneOnce = true;
    service.standing = standing;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    // An old secret of a line that is there is only given up with the new one in hand.
    expect(world.did).toEqual(['check', 'check', 'door.open', 'helper.start', 'helper.stop', ...(standing.setUp ? [] : ['removeSecret']), 'saveSecret', 'check', 'check', 'door.open', 'helper.start']);
    expect(service.asked).toEqual(['standing', 'setUp']);
    expect(world.disk.secret).toBe(SECRET);
    expect((await facts()).state).toBe('on');
  });

  it('gives up, and says the address was closed, when the service says the line it just made is gone too', async () => {
    const { line, world, service, clock, facts } = rig();
    world.disk.secret = 'stale-secret-from-before';
    world.onStart = 'lineGone';
    service.standing = { ...STANDING, setUp: false };
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'closedByService' });
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
  });

  it('never closes the address on the helper\'s words alone: with the service out of reach it waits, then says it could not connect', async () => {
    const { line, world, service, clock, facts } = rig();
    world.disk.secret = 'a-secret-that-is-fine';
    world.onStart = 'lineGone';
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(60);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'start' });
    expect(world.disk.secret).toBe('a-secret-that-is-fine');
    await clock.pass(40);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'start', problem: 'notConnected' });
    expect(world.disk.secret).toBe('a-secret-that-is-fine');
    expect(service.asked).not.toContain('rotate');
    expect(service.asked.filter((ask) => ask === 'standing').length).toBeGreaterThan(1);
  });

  it('unlinks when the service, asked about the hint, no longer knows this hub', async () => {
    const { line, world, service, hooks, clock } = rig();
    world.disk.secret = 'stale-secret-from-before';
    world.onStart = 'lineGone';
    service.standing = refused(401, 'hub.notRecognised');
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(hooks.unlinked).toEqual([HUB_KEY]);
  });

  it('keeps the secret a restarted hub has until the service hands it a new one', async () => {
    const before = await turnedOn();
    const { line, world, service, clock, access, facts } = rig({ world: before.world });
    world.onStart = 'lineGone';
    service.standing = STANDING;
    service.setUp = [refused(409, 'hub.alreadySetUp')];
    service.rotate = [UNREACHABLE];
    await line.resume(HUB_KEY, await access());
    await clock.pass(600);
    expect(world.disk.secret).toBe(SECRET);
    expect(world.did).not.toContain('helper.stop');
    expect(service.asked.filter((ask) => ask === 'standing').length).toBeLessThanOrEqual(11);
    service.rotate = [{ ok: true, connector: { kind: 'cloudflared', token: `${SECRET}2` } }];
    world.onStart = 'connect';
    await clock.pass(61);
    expect(world.disk.secret).toBe(`${SECRET}2`);
    expect((await facts()).state).toBe('on');
  });

  it('asks for no new secret while the helper only cannot connect, and still finds out that the hub was moved', async () => {
    const before = await turnedOn();
    const { line, world, service, clock, access, facts } = rig({ world: before.world });
    world.onStart = 'nothing';
    service.standing = STANDING;
    await line.resume(HUB_KEY, await access());
    await clock.pass(600);
    expect(service.asked).toEqual([]);
    expect(world.disk.secret).toBe(SECRET);
    // The hub's own look, once a minute, brings this. A line that is there after all changes nothing.
    const gone = { subscribed: true, setUp: false, ready: true, address: ADDRESS };
    await line.heard(HUB_KEY, gone);
    await clock.pass(1);
    expect(service.asked).toEqual(['standing']);
    expect(world.did).not.toContain('helper.stop');
    service.standing = { ...STANDING, setUp: false };
    world.onStart = 'connect';
    await line.heard(HUB_KEY, gone);
    await clock.pass(61);
    expect(service.asked).toEqual(['standing', 'standing', 'setUp']);
    expect((await facts()).state).toBe('on');
  });

  it('is a no-op the second time it is pressed', async () => {
    const { line, world } = await turnedOn();
    expect(await line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: true });
    expect(world.did).toEqual([]);
  });

  it('is refused while something is in the way, and on a computer with no helper', async () => {
    const blocked = rig();
    blocked.world.block = 'shortPassword';
    expect(await blocked.line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: false, refusal: 'blocked' });
    expect(await blocked.access()).toBeNull();
    const none = rig({ helper: null });
    expect(await none.line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: false, refusal: 'cannotRun' });
    expect(none.service.asked).toEqual([]);
  });
});

describe('a door that is not where the service sends visitors', () => {
  it('is refused before anything is asked of the service or started', async () => {
    const { line, world, service, clock, access } = rig();
    world.doorWhereServiceSends = false;
    expect(await line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: false, refusal: 'doorMoved' });
    await clock.pass(60);
    expect(service.asked).toEqual([]);
    expect(world.did).toEqual([]);
    expect(await access()).toBeNull();
  });

  it('stops a hub that was on before its door was moved, with no line asked for and "Try again" to press', async () => {
    const before = await turnedOn();
    const { line, world, service, clock, facts, access } = rig({ world: before.world });
    world.disk.secret = null;
    world.doorWhereServiceSends = false;
    await line.resume(HUB_KEY, await access());
    await clock.pass(600);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'setUp', problem: 'doorMoved' });
    expect(service.asked).toEqual([]);
    expect(world.did).not.toContain('helper.start');
    expect(world.doorOpen).toBe(false);
  });
});

describe('a service that never heard the address was closed', () => {
  const closed = async () => {
    const made = await turnedOn();
    await made.line.turnOff(HUB_KEY);
    made.service.asked.length = 0;
    return made;
  };

  it('is told once when it answers, and the secret goes with the line', async () => {
    const { line, world, service, clock, access } = await closed();
    line.letGo(HUB_KEY);
    await clock.pass(3600);
    expect(service.asked).toEqual(['cutOff']);
    expect(world.disk.secret).toBeNull();
    expect(await access()).toMatchObject({ wanted: false, cutOffOwed: false });
    expect(clock.waiting()).toBe(0);
  });

  it('is remembered as still to be told, and told again every minute until it answers', async () => {
    const { line, world, service, clock, access } = await closed();
    service.cutOff = UNREACHABLE;
    line.letGo(HUB_KEY);
    await clock.pass(1);
    expect(await access()).toMatchObject({ wanted: false, cutOffOwed: true });
    expect(world.disk.secret).toBe(SECRET);
    await clock.pass(180);
    expect(service.asked).toEqual(['cutOff', 'cutOff', 'cutOff', 'cutOff']);
    service.cutOff = { ok: true };
    await clock.pass(60);
    expect(await access()).toMatchObject({ cutOffOwed: false });
    expect(world.disk.secret).toBeNull();
    // Told. Nothing goes on asking.
    service.asked.length = 0;
    await clock.pass(3600);
    expect(service.asked).toEqual([]);
  });

  it('is asked less often after an hour when it cannot be reached, and goes on being asked', async () => {
    const quiet = await closed();
    quiet.service.cutOff = UNREACHABLE;
    quiet.line.letGo(HUB_KEY);
    await quiet.clock.pass(3600 + 1);
    quiet.service.asked.length = 0;
    await quiet.clock.pass(3600);
    expect(quiet.service.asked).toEqual(['cutOff', 'cutOff', 'cutOff', 'cutOff']);
    // Days later it is still four times an hour: not reachable passes by itself, so the hub never gives up.
    await quiet.clock.pass(3 * DAY);
    quiet.service.asked.length = 0;
    await quiet.clock.pass(3600);
    expect(quiet.service.asked).toEqual(['cutOff', 'cutOff', 'cutOff', 'cutOff']);
    expect(await quiet.access()).toMatchObject({ cutOffOwed: true });
  });

  it.each([
    ['is turning this hub away for asking too often', refused(429, 'request.tooMany')],
    ['has no such thing to ask for', refused(404, 'request.notFound')],
    ['says no for a reason this release has no name for', refused(403, 'hub.somethingNew')],
  ])('is asked once a day, and still owed the word, when it answers that it %s', async (_why, answer) => {
    const { line, world, service, clock, access } = await closed();
    service.cutOff = answer;
    line.letGo(HUB_KEY);
    await clock.pass(DAY - 60);
    // One ask, and not another for the rest of the day.
    expect(service.asked).toEqual(['cutOff']);
    expect(await access()).toMatchObject({ cutOffOwed: true });
    expect(world.disk.secret).toBe(SECRET);
    await clock.pass(120);
    expect(service.asked).toEqual(['cutOff', 'cutOff']);
    await clock.pass(5 * DAY);
    expect(service.asked).toHaveLength(7);
    // A service that is put right hears it at the next ask, and that is the end of it.
    service.cutOff = { ok: true };
    await clock.pass(DAY);
    expect(await access()).toMatchObject({ cutOffOwed: false });
    expect(world.disk.secret).toBeNull();
    service.asked.length = 0;
    await clock.pass(3 * DAY);
    expect(service.asked).toEqual([]);
  });

  it('goes back to asking soon when a service that said no stops answering at all', async () => {
    const { line, service, clock } = await closed();
    service.cutOff = refused(403, 'hub.somethingNew');
    line.letGo(HUB_KEY);
    await clock.pass(1);
    service.cutOff = UNREACHABLE;
    await clock.pass(DAY);
    service.asked.length = 0;
    await clock.pass(180);
    expect(service.asked).toEqual(['cutOff', 'cutOff', 'cutOff']);
  });

  it('asks a service that says no once after a restart, then once a day again', async () => {
    const before = await closed();
    before.service.cutOff = refused(403, 'hub.somethingNew');
    before.line.letGo(HUB_KEY);
    await before.clock.pass(1);
    const { line, service, clock, access } = rig({ world: before.world });
    service.cutOff = refused(403, 'hub.somethingNew');
    for (let read = 0; read < 5; read++) await line.resume(HUB_KEY, await access());
    await clock.pass(DAY - 60);
    expect(service.asked).toEqual(['cutOff']);
    for (let read = 0; read < 5; read++) await line.resume(HUB_KEY, await access());
    await clock.pass(120);
    expect(service.asked).toEqual(['cutOff', 'cutOff']);
  });

  it('owes nothing to a service that says the address is closed already, and the secret goes with the line', async () => {
    const { line, world, service, clock, access } = await closed();
    service.cutOff = refused(409, 'hub.notSetUp');
    line.letGo(HUB_KEY);
    await clock.pass(3 * DAY);
    expect(service.asked).toEqual(['cutOff']);
    expect(await access()).toMatchObject({ cutOffOwed: false });
    expect(world.disk.secret).toBeNull();
    expect(clock.waiting()).toBe(0);
  });

  it('is told after a restart, from the file alone, however often the page is read', async () => {
    const before = await closed();
    before.service.cutOff = UNREACHABLE;
    before.line.letGo(HUB_KEY);
    await before.clock.pass(1);
    const { line, world, service, clock, access } = rig({ world: before.world });
    for (let read = 0; read < 5; read++) await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(service.asked).toEqual(['cutOff']);
    expect(await access()).toMatchObject({ cutOffOwed: false });
    expect(world.disk.secret).toBeNull();
  });

  it('keeps nobody waiting while it takes its time to answer: the page still reads, and Turn on goes ahead and gives the ask up', async () => {
    const { line, world, service, clock, facts, access } = await closed();
    service.hangs = true;
    line.letGo(HUB_KEY);
    await clock.pass(1);
    expect(service.asked).toEqual(['cutOff']);
    // The ask is still out. Reading how things stand does not wait for it.
    expect((await facts()).state).toBe('off');
    // Neither does turning on again, which ends the ask: its answer is no longer wanted.
    expect(await line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: true });
    expect(service.gaveUp).toBe(1);
    service.hangs = false;
    await clock.pass(1);
    expect((await facts()).state).toBe('on');
    // The secret of the line made since is not the old ask's to remove, and nothing is owed.
    expect(world.disk.secret).not.toBeNull();
    expect(await access()).toMatchObject({ wanted: true, cutOffOwed: false });
    service.asked.length = 0;
    await clock.pass(3600);
    expect(service.asked).not.toContain('cutOff');
  });

  it('does not let an answer that comes after the address was turned on again touch the new line', async () => {
    const { line, world, service, clock, access } = await closed();
    service.hangs = true;
    line.letGo(HUB_KEY);
    await clock.pass(1);
    const answer = service.answerNow;
    service.hangs = false;
    expect(await line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: true });
    await clock.pass(1);
    answer();
    await clock.pass(1);
    expect(world.disk.secret).not.toBeNull();
    expect(await access()).toMatchObject({ wanted: true, cutOffOwed: false });
  });

  it('is not told anything once the address is turned on again', async () => {
    const { line, service, clock, access, facts } = await closed();
    service.cutOff = UNREACHABLE;
    line.letGo(HUB_KEY);
    await clock.pass(1);
    await line.turnOn(HUB_KEY, null);
    await clock.pass(1);
    expect((await facts()).state).toBe('on');
    service.asked.length = 0;
    await clock.pass(3600);
    expect(service.asked).not.toContain('cutOff');
    expect(await access()).toMatchObject({ wanted: true, cutOffOwed: false });
  });

  it('owes nothing to a service that does not know this hub, which holds no line for it', async () => {
    const { line, service, clock, access } = await closed();
    service.cutOff = refused(401, 'hub.notRecognised');
    line.letGo(HUB_KEY);
    await clock.pass(3 * DAY);
    expect(service.asked).toEqual(['cutOff']);
    expect(await access()).toMatchObject({ cutOffOwed: false });
    expect(clock.waiting()).toBe(0);
  });
});

describe('a step that fails', () => {
  /** Nothing is left running and the door is shut. */
  function nothingRunning(world: World) {
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
  }

  it.each([
    ['the service out of reach', UNREACHABLE, 'unreachable'],
    ['the service asking for a rest', refused(429, 'request.tooMany'), 'tooMany'],
    ['no address chosen', refused(409, 'address.needed'), 'noAddress'],
    ['the service still making the line from an earlier ask', refused(409, 'hub.busy'), 'busy'],
    ['a service with nothing this release can run', refused(409, 'hub.updateNeeded'), 'updateNeeded'],
    ['a helper of a kind this release does not run', { ok: false, reason: 'updateNeeded' }, 'updateNeeded'],
    ['a sign-in refusal that is not about this hub\'s key', refused(401, 'request.unauthorised'), 'unreachable'],
  ] as const)('stops at set-up with %s', async (_name, answer, problem) => {
    const { line, world, service, clock, facts } = rig();
    service.setUp = [answer];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'setUp', problem });
    expect(world.did).not.toContain('helper.start');
    expect(world.disk.secret).toBeNull();
    nothingRunning(world);
  });

  it.each(['download', 'notReal', 'storage'] as const)('stops at fetching when the helper %s', async (problem) => {
    const { line, world, clock, facts } = rig();
    world.fetch = { ok: false, problem };
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'fetch', problem });
    expect(world.did).not.toContain('helper.start');
    nothingRunning(world);
  });

  it('stops at checking when the fetched helper is not the real one after all', async () => {
    const { line, world, clock, facts } = rig();
    // It arrives whole and is changed before it is looked at again.
    const arrived = world.fetch;
    Object.defineProperty(world, 'fetch', { get: () => { queueMicrotask(() => { world.disk.helper = 'notReal'; }); return arrived; } });
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'check', problem: 'notReal' });
    expect(world.did).not.toContain('helper.start');
    nothingRunning(world);
  });

  it('stops at starting when the door cannot open, and never starts the helper', async () => {
    const { line, world, clock, facts } = rig();
    world.doorOpens = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'start', problem: 'doorTaken' });
    expect(world.did).not.toContain('helper.start');
    nothingRunning(world);
  });

  it('stops at starting when the helper will not run', async () => {
    const { line, world, clock, facts } = rig();
    world.onStart = 'wontRun';
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'start', problem: 'wontRun' });
    nothingRunning(world);
  });

  it('gives a helper that never connects a minute and a half, then stops it', async () => {
    const { line, world, clock, facts } = rig();
    world.onStart = 'nothing';
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(80);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'start' });
    await clock.pass(15);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'start', problem: 'notConnected' });
    expect(world.did.slice(-2)).toEqual(['helper.stop', 'door.close']);
    nothingRunning(world);
  });

  it('keeps trying the address for a few minutes, then stops everything', async () => {
    const { line, world, clock, facts } = rig();
    world.addressWorks = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(170);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'try' });
    expect(world.knocks.length).toBeGreaterThan(30);
    await clock.pass(20);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'try', problem: 'notAnswering' });
    expect((await readRemoteAccess()).access?.proved).toBe(false);
    nothingRunning(world);
  });

  it('carries on from where it stopped on "Try again", without asking for another secret', async () => {
    const { line, world, service, clock, facts } = rig();
    world.addressWorks = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(200);
    expect((await facts()).state).toBe('failed');
    world.addressWorks = true;
    world.did.length = 0;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp']);
    expect(world.did).toEqual(['check', 'check', 'door.open', 'helper.start']);
    expect(await facts()).toMatchObject({ state: 'on', problem: null });
  });

  it('hands a hub the service no longer knows to the link, and starts nothing', async () => {
    const { line, world, service, hooks, clock } = rig();
    service.setUp = [refused(401, 'hub.notRecognised')];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(hooks.unlinked).toEqual([HUB_KEY]);
    expect(world.did).not.toContain('helper.start');
  });

  it('turns off, and says why, when the service says the subscription is needed', async () => {
    const { line, service, clock, facts } = rig();
    service.setUp = [refused(402, 'subscription.needed')];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'subscription' });
  });
});

describe('a hub that restarts', () => {
  it.each([
    ['before the service was asked', { secret: null, helper: 'absent' }, ['setUp'], ['saveSecret', 'check', 'fetch', 'check', 'door.open', 'helper.start']],
    ['with the secret kept and no helper yet', { secret: SECRET, helper: 'absent' }, [], ['check', 'fetch', 'check', 'door.open', 'helper.start']],
    ['with the helper fetched', { secret: SECRET, helper: 'real' }, [], ['check', 'check', 'door.open', 'helper.start']],
  ] as const)('picks turning on back up %s', async (_name, disk, asked, did) => {
    await updateAccess(HUB_KEY, (access) => ({ ...access, wanted: true, address: ADDRESS }));
    const { line, world, service, clock, facts, access } = rig();
    world.disk = { ...disk };
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(service.asked).toEqual(asked);
    expect(world.did).toEqual(did);
    expect(world.knocks).toEqual([ADDRESS]);
    expect((await facts()).state).toBe('on');
  });

  it('comes back on by itself when it was on, without trying the address again', async () => {
    const before = await turnedOn();
    const { line, world, service, clock, facts, access } = rig({ world: before.world });
    expect(await facts()).toMatchObject({ state: 'on', link: 'notConnected' });
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(service.asked).toEqual([]);
    expect(world.did).toEqual(['check', 'check', 'door.open', 'helper.start']);
    expect(world.knocks).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected' });
  });

  it('goes on trying a turn-on the hub started by itself and that has never worked, when the service is not answering yet', async () => {
    const before = rig();
    before.service.setUp = [UNREACHABLE];
    expect(await before.line.turnOn(HUB_KEY, ADDRESS, true)).toEqual({ ok: true });
    await before.clock.pass(30);
    expect(await before.access()).toMatchObject({ wanted: true, failed: null, proved: false, byItself: true });

    // The hub restarts while it waits: the network is not up yet, and nobody is home to press "Try again".
    const { line, service, clock, facts, access } = rig({ world: before.world });
    service.setUp = [UNREACHABLE, UNREACHABLE, UNREACHABLE, { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    await line.resume(HUB_KEY, await access());
    await clock.pass(10);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'setUp', retrying: true });
    expect(await access()).toMatchObject({ wanted: true, failed: null });
    await clock.pass(120);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected' });
  });

  it('still stops for "Try again" after a restart when a grown-up pressed the button and the address has never worked', async () => {
    await updateAccess(HUB_KEY, (access) => ({ ...access, wanted: true, address: ADDRESS }));
    const { line, service, clock, facts, access } = rig();
    service.setUp = [UNREACHABLE];
    await line.resume(HUB_KEY, await access());
    await clock.pass(60);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'setUp', problem: 'unreachable' });
    expect(service.asked).toEqual(['setUp']);
  });

  it('waits as long as it takes for a hub that was on to connect again', async () => {
    const before = await turnedOn();
    const { line, world, clock, facts, access } = rig({ world: before.world });
    world.onStart = 'nothing';
    await line.resume(HUB_KEY, await access());
    // For its first half minute it is only starting, which is nothing to warn anybody about.
    await clock.pass(5);
    expect(await facts()).toMatchObject({ state: 'on', link: 'reconnecting', starting: true });
    await clock.pass(595);
    expect(await facts()).toMatchObject({ state: 'on', link: 'reconnecting', starting: false, problem: null });
    expect(world.process.running).toBe(true);
    world.process.link = 'connected';
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected', starting: false });
  });

  it('is not started again by a page read that arrives while a step is failing or the hub is stopping itself', async () => {
    // A page reading where things stand asks the hub to pick up anything left
    // undone, holding what the file said a moment ago: wanted, nothing failed.
    const failing = rig();
    failing.service.setUp = [UNREACHABLE];
    await failing.line.turnOn(HUB_KEY, ADDRESS);
    const stale = { wanted: true, stopped: null, failed: null, proved: false, address: ADDRESS, byItself: false, cutOffOwed: false };
    const reads = Array.from({ length: 5 }, () => failing.line.resume(HUB_KEY, stale));
    await failing.clock.pass(1);
    await Promise.all(reads);
    await failing.line.resume(HUB_KEY, stale);
    await failing.clock.pass(60);
    expect(await failing.facts()).toMatchObject({ state: 'failed', step: 'setUp', problem: 'unreachable' });
    expect(failing.service.asked).toEqual(['setUp']);
    expect(failing.world.process.running).toBe(false);

    const stopping = await turnedOn();
    stopping.world.block = 'shortPassword';
    const recheck = stopping.line.recheck();
    const during = Array.from({ length: 5 }, () => stopping.line.resume(HUB_KEY, { ...stale, proved: true }));
    await stopping.clock.pass(1);
    await Promise.all([recheck, ...during]);
    stopping.world.block = null;
    await stopping.line.resume(HUB_KEY, { ...stale, proved: true });
    await stopping.clock.pass(60);
    expect(await stopping.facts()).toMatchObject({ state: 'off', stopped: 'password' });
    expect(stopping.world.process.running).toBe(false);
    expect(stopping.world.doorOpen).toBe(false);
  });

  it('stays off when it was off, and waits for "Try again" when a step had failed', async () => {
    const off = rig();
    await off.line.resume(HUB_KEY, await off.access());
    await updateAccess(HUB_KEY, (access) => ({ ...access, wanted: true, failed: { step: 'fetch', problem: 'download' } }));
    await off.line.resume(HUB_KEY, await off.access());
    await off.clock.pass(60);
    expect(off.world.did).toEqual([]);
    expect(off.service.asked).toEqual([]);
  });

  it('turns itself off instead when the hub is no longer fit to be open', async () => {
    const before = await turnedOn();
    const { line, world, clock, facts, access } = rig({ world: before.world });
    world.block = 'noPassword';
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(world.did).not.toContain('helper.start');
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'password' });
  });
});

describe('turning it off', () => {
  it('stops the helper and shuts the door, and keeps the link, the helper and the secret', async () => {
    const { line, world, facts, access } = await turnedOn();
    await line.turnOff(HUB_KEY);
    expect(world.did).toEqual(['helper.stop', 'door.close']);
    expect(world.disk).toEqual({ helper: 'real', secret: SECRET });
    expect(await facts()).toMatchObject({ state: 'off', stopped: null, everOn: true });
    expect((await access())?.address).toBe(ADDRESS);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    expect(world.notes).toEqual(['on', 'off']);
  });

  it('comes back on from the switch without the service or the address being asked again', async () => {
    const { line, world, service, clock, facts } = await turnedOn();
    await line.turnOff(HUB_KEY);
    service.asked.length = 0;
    world.knocks.length = 0;
    await line.turnOn(HUB_KEY, null);
    await clock.pass(1);
    expect(service.asked).toEqual([]);
    expect(world.knocks).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected' });
  });

  it('cancels turning on part way, and nothing starts afterwards', async () => {
    const { line, world, clock, facts } = rig();
    world.addressWorks = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(20);
    expect((await facts()).step).toBe('try');
    await line.turnOff(HUB_KEY);
    world.did.length = 0;
    const knocks = world.knocks.length;
    await clock.pass(600);
    expect(world.did).toEqual([]);
    expect(world.knocks.length).toBe(knocks);
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    expect((await facts()).state).toBe('off');
  });

  it('removes the helper and its secret on stop and remove, after stopping it', async () => {
    const { line, world } = await turnedOn();
    await line.remove();
    expect(world.did).toEqual(['helper.stop', 'door.close', 'removeAll']);
    expect(world.disk).toEqual({ helper: 'absent', secret: null });
  });
});

describe('turning itself off', () => {
  it.each([
    ['the password is removed', 'noPassword', 'password'],
    ['the password is changed to a short one', 'shortPassword', 'password'],
    ['the password is changed to a common one', 'commonPassword', 'password'],
    ['"Only allow these networks" is switched on', 'onlyAllowedNetworks', 'networks'],
  ] as const)('when %s', async (_name, block, stopped) => {
    const { line, world, facts } = await turnedOn();
    world.block = block;
    await line.recheck();
    expect(world.did).toEqual(['helper.stop', 'door.close']);
    expect(await facts()).toMatchObject({ state: 'off', stopped, everOn: true });
    expect(world.notes).toContain(stopped);
    // Nothing unlinked, nothing thrown away.
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    expect(world.disk).toEqual({ helper: 'real', secret: SECRET });
  });

  it('notices by itself within seconds when nobody tells it', async () => {
    const { world, clock, facts } = await turnedOn();
    world.block = 'noPassword';
    await clock.pass(16);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'password' });
    expect(world.process.running).toBe(false);
  });

  it('stays off once the reason has gone, until a grown-up turns it on', async () => {
    const { line, world, clock, facts } = await turnedOn();
    world.block = 'onlyAllowedNetworks';
    await line.recheck();
    await clock.settle();
    world.block = null;
    world.did.length = 0;
    await clock.pass(120);
    expect(world.did).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'networks' });
    await line.turnOn(HUB_KEY, null);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'on', stopped: null });
  });

  it('when the service says the subscription has ended', async () => {
    const { line, world, facts } = await turnedOn();
    await line.heard(HUB_KEY, { subscribed: false, setUp: true, ready: true, address: null });
    expect(world.did).toEqual(['helper.stop', 'door.close']);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'subscription' });
  });

  it('when the service has closed the address, and forgets the secret that went with it', async () => {
    const { line, world, facts } = await turnedOn();
    await line.heard(HUB_KEY, { subscribed: true, setUp: false, ready: true, address: null });
    expect(world.did).toEqual(['helper.stop', 'door.close', 'removeSecret']);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'closedByService', everOn: false });
  });

  it('when the helper hints its line is gone and the service, asked, says so', async () => {
    const { line, world, hooks, clock, facts } = await turnedOn();
    world.process.link = 'reconnecting';
    world.process.lineGone = true;
    await clock.pass(16);
    // The words alone change nothing: the service is asked.
    expect(await facts()).toMatchObject({ state: 'on', stopped: null });
    expect(world.disk.secret).toBe(SECRET);
    expect(hooks.asks).toBe(1);
    await line.heard(HUB_KEY, { subscribed: true, setUp: true, ready: true, address: null });
    expect((await facts()).state).toBe('on');
    await line.heard(HUB_KEY, { subscribed: true, setUp: false, ready: true, address: null });
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'closedByService' });
    expect(world.disk.secret).toBeNull();
  });

  it('the moment the helper is stopped for where it was told to send visitors, and stays off', async () => {
    const { line, world, clock, facts, access } = await turnedOn();
    world.process.problem = 'badRouting';
    world.process.running = false;
    world.process.link = 'notConnected';
    world.unsafe.forEach((tell) => tell());
    // No look has come round: the door is closed now.
    await clock.settle();
    expect(world.doorOpen).toBe(false);
    // The service is told, and the secret for the line it takes down goes.
    expect(world.did).toEqual(['helper.stop', 'door.close', 'removeSecret']);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'badRouting', everOn: false });
    expect(world.notes).toContain('badRouting');
    // Nothing starts it again but a grown-up.
    world.did.length = 0;
    await line.resume(HUB_KEY, await access());
    await clock.pass(120);
    expect(world.did).toEqual([]);
    expect((await facts()).state).toBe('off');
  });

  it('at the next look, should the helper\'s own word about its routing have been missed', async () => {
    const { world, clock, facts } = await turnedOn();
    world.process.problem = 'badRouting';
    await clock.pass(16);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'badRouting' });
    expect(world.doorOpen).toBe(false);
  });

  it('does not take the service having no line yet, while turning on, for the address being closed', async () => {
    const { line, world, clock, facts } = rig();
    world.addressWorks = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(10);
    await line.heard(HUB_KEY, { subscribed: true, setUp: false, ready: true, address: null });
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'try' });
  });

  it('asks the service where the hub stands about once a minute while on', async () => {
    const { hooks, clock } = await turnedOn();
    await clock.pass(125);
    expect(hooks.asks).toBe(2);
  });

  it('stops for "Try again" when the helper on the hub stops being the real one', async () => {
    const { world, clock, facts } = await turnedOn();
    world.process.running = false;
    world.process.link = 'notConnected';
    world.process.problem = 'notReal';
    await clock.pass(16);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'check', problem: 'notReal' });
    expect(world.doorOpen).toBe(false);
  });
});

describe('a helper told to send visitors somewhere other than the door', () => {
  it('never gets past starting: the address is not tried, and remote access turns off saying why', async () => {
    const { line, world, clock, facts, access } = rig();
    world.onStart = 'badRouting';
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(world.knocks).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'badRouting', everOn: false });
    expect(await access()).toMatchObject({ wanted: false, proved: false });
    expect(world.doorOpen).toBe(false);
    expect(world.did.slice(-3)).toEqual(['helper.stop', 'door.close', 'removeSecret']);
    expect(world.notes).toEqual(['badRouting']);
  });
});

describe('a hub that has been open before and is held up', () => {
  /** A hub that was on and has restarted onto a Home Screens that pins a helper it does not have yet. */
  async function restartedWithoutHelper() {
    const before = await turnedOn();
    const after = rig({ world: before.world });
    after.world.disk.helper = 'absent';
    return after;
  }

  it('keeps trying the helper\'s download by itself, and shows the step while it does', async () => {
    const { line, world, clock, facts, access } = await restartedWithoutHelper();
    world.fetches = [{ ok: false, problem: 'download' }, { ok: false, problem: 'download' }];
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'fetch', retrying: true, problem: null });
    expect((await access())?.failed).toBeNull();
    await clock.pass(5);
    expect(world.did.filter((did) => did === 'fetch')).toHaveLength(2);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'fetch', retrying: true });
    await clock.pass(15);
    expect(world.did.filter((did) => did === 'fetch')).toHaveLength(3);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected', retrying: false });
  });

  it('waits longer between tries the longer it goes on, up to five minutes', async () => {
    const { line, world, clock, access } = await restartedWithoutHelper();
    world.fetch = { ok: false, problem: 'download' };
    await line.resume(HUB_KEY, await access());
    const tries = () => world.did.filter((did) => did === 'fetch').length;
    await clock.pass(1);
    expect(tries()).toBe(1);
    // 5, 15, 30, 60 and 120 seconds, then every 300.
    await clock.pass(230);
    expect(tries()).toBe(6);
    await clock.pass(298);
    expect(tries()).toBe(6);
    await clock.pass(3);
    expect(tries()).toBe(7);
  });

  it('still stops for good on a helper that is not the real one, or that cannot be kept', async () => {
    for (const problem of ['notReal', 'storage'] as const) {
      const { line, world, clock, facts, access } = await restartedWithoutHelper();
      world.fetch = { ok: false, problem };
      await line.resume(HUB_KEY, await access());
      await clock.pass(600);
      expect(await facts()).toMatchObject({ state: 'failed', step: 'fetch', problem });
      expect(world.did.filter((did) => did === 'fetch')).toHaveLength(1);
    }
  });

  it('keeps asking a service that is not answering for the secret it lost', async () => {
    const before = await turnedOn();
    const { line, world, service, clock, facts, access } = rig({ world: before.world });
    world.disk.secret = null;
    service.setUp = [UNREACHABLE, refused(429, 'rate.limited'), { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'setUp', retrying: true });
    await clock.pass(21);
    expect(service.asked).toEqual(['setUp', 'setUp', 'setUp']);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected' });
  });

  it('waits out a service that is still making the line, and carries on once it is made', async () => {
    const before = await turnedOn();
    const { line, world, service, clock, facts, access } = rig({ world: before.world });
    world.disk.secret = null;
    service.setUp = [refused(409, 'hub.busy'), refused(409, 'hub.busy'), { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'setUp', retrying: true });
    await clock.pass(21);
    expect(service.asked).toEqual(['setUp', 'setUp', 'setUp']);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected' });
  });

  it('never tries again, or asks for a new secret, when this Home Screens needs an update', async () => {
    const before = await turnedOn();
    for (const answer of [refused(409, 'hub.updateNeeded'), { ok: false, reason: 'updateNeeded' }] as const) {
      const { line, world, service, clock, facts, access } = rig({ world: before.world });
      world.disk.secret = null;
      await updateAccess(HUB_KEY, (now) => ({ ...now, failed: null }));
      service.setUp = [answer];
      await line.resume(HUB_KEY, await access());
      await clock.pass(3600);
      expect(service.asked).toEqual(['setUp']);
      expect(await facts()).toMatchObject({ state: 'failed', step: 'setUp', problem: 'updateNeeded' });
      expect(world.process.running).toBe(false);
    }
  });

  it('is not kept waiting the first time: a download that stops is "Try again" for a hub never yet open', async () => {
    const { line, world, clock, facts } = rig();
    world.fetch = { ok: false, problem: 'download' };
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(600);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'fetch', problem: 'download', retrying: false });
    expect(world.did.filter((did) => did === 'fetch')).toHaveLength(1);
  });

  it('is on its way, not in trouble, from the moment it is turned on', async () => {
    const { line, clock, facts } = await turnedOn();
    await line.turnOff(HUB_KEY);
    await clock.pass(600);
    await line.turnOn(HUB_KEY, ADDRESS);
    // Before any step has run: the helper is not started yet, and that is no problem to report.
    expect(await facts()).toMatchObject({ state: 'on', link: 'notConnected', starting: true });
  });
});

describe('a turn-on that is cancelled', () => {
  it('asks the service for nothing once it is cancelled', async () => {
    const { line, world, service, clock } = rig();
    let found!: () => void;
    world.secretHold = new Promise<void>((resolve) => { found = resolve; });
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.settle();
    // Cancelled while the hub was still looking at its own storage.
    await line.turnOff(HUB_KEY);
    found();
    await clock.pass(5);
    expect(service.asked).toEqual([]);
  });

  it('does not go on to ask for a new secret, which would retire the one a later turn-on has just kept', async () => {
    const { line, world, service, clock, facts } = rig();
    let answerFirst!: (answer: ServiceFailure) => void;
    const first = new Promise<ServiceFailure>((resolve) => { answerFirst = resolve; });
    service.setUp = [first as never, { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.settle();
    expect(service.asked).toEqual(['setUp']);
    await line.turnOff(HUB_KEY);
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect((await facts()).state).toBe('on');
    // The first ask is answered late: the service made the line for the second one meanwhile.
    answerFirst(refused(409, 'hub.alreadySetUp'));
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp', 'setUp']);
    expect(world.disk.secret).toBe(SECRET);
    expect((await facts()).state).toBe('on');
  });

  it('ends its download', async () => {
    const { line, world, clock } = rig();
    let arrive!: () => void;
    const arriving = new Promise<void>((resolve) => { arrive = resolve; });
    const bring = world.fetchStops;
    world.fetches = [arriving.then(() => ({ ok: false, problem: 'download' })) as never];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.settle();
    expect(bring).toHaveLength(1);
    expect(bring[0].aborted).toBe(false);
    await line.turnOff(HUB_KEY);
    expect(bring[0].aborted).toBe(true);
    arrive();
    await clock.settle();
  });
});

describe('the watch kept while remote access is wanted', () => {
  it('stays one watch when a look is under way while remote access is turned off and on again', async () => {
    const { line, world, hooks, clock } = await turnedOn();
    let letGo!: () => void;
    world.blockHolds = [new Promise<void>((resolve) => { letGo = resolve; })];
    const looking = clock.pass(15);
    await clock.settle();
    // The look is waiting to hear what is in the way.
    await line.turnOff(HUB_KEY);
    await line.turnOn(HUB_KEY, ADDRESS);
    letGo();
    await looking;
    await clock.settle();
    expect(clock.waiting()).toBe(1);
    // One ask of the service a minute, not two.
    hooks.asks = 0;
    await clock.pass(120);
    expect(hooks.asks).toBe(2);
    expect(clock.waiting()).toBe(1);
  });
});

describe('a hub whose storage is full', () => {
  it('still stops everything, says the step failed, and does not start again on every page read', async () => {
    const { line, world, clock, facts, access } = rig();
    world.doorOpens = false;
    await line.turnOn(HUB_KEY, ADDRESS);
    kept.fullDisk = true;
    await clock.pass(1);
    // The file could not be told, and still says wanted with nothing failed.
    expect(await access()).toMatchObject({ wanted: true, failed: null });
    expect((await facts()).state).toBe('failed');
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    world.did.length = 0;
    for (let read = 0; read < 3; read++) {
      await line.resume(HUB_KEY, await access());
      await clock.pass(1);
    }
    expect(world.did).toEqual([]);
    expect((await facts()).state).toBe('failed');

    // With room again, "Try again" works.
    kept.fullDisk = false;
    world.doorOpens = true;
    expect(await line.turnOn(HUB_KEY, ADDRESS)).toEqual({ ok: true });
    await clock.pass(1);
    expect((await facts()).state).toBe('on');
  });

  it('still closes the address when the hub can no longer be fit to be open, and says why', async () => {
    const { line, world, clock, facts, access } = await turnedOn();
    kept.fullDisk = true;
    world.block = 'noPassword';
    await line.recheck();
    expect(world.process.running).toBe(false);
    expect(world.doorOpen).toBe(false);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'password' });
    await clock.settle();
    world.did.length = 0;
    world.block = null;
    await line.resume(HUB_KEY, await access());
    await clock.pass(1);
    expect(world.did).toEqual([]);
  });
});

describe('stopping everything', () => {
  it('shuts the door even when stopping the helper goes wrong', async () => {
    const { line, world } = await turnedOn();
    world.stopThrows = true;
    await expect(line.turnOff(HUB_KEY)).rejects.toThrow('would not stop');
    expect(world.doorOpen).toBe(false);
    expect(world.did).toEqual(['helper.stop', 'door.close']);
  });
});

describe('a subscription that is renewed', () => {
  const RENEWED = { subscribed: true, setUp: false, ready: true, address: ADDRESS };

  async function stoppedWithSubscription() {
    const made = await turnedOn();
    await made.line.heard(HUB_KEY, { subscribed: false, setUp: false, ready: false, address: ADDRESS });
    expect(await made.facts()).toMatchObject({ state: 'off', stopped: 'subscription' });
    made.world.did.length = 0;
    return made;
  }

  it('asks the service every minute whether it is back, and tells it nothing', async () => {
    const { service, hooks, clock } = await stoppedWithSubscription();
    await clock.pass(59);
    expect(hooks.asks).toBe(0);
    await clock.pass(2);
    expect(hooks.asks).toBe(1);
    await clock.pass(120);
    expect(hooks.asks).toBe(3);
    expect(service.asked).not.toContain('cutOff');
  });

  it('asks less often once an hour has gone by', async () => {
    const { hooks, clock } = await stoppedWithSubscription();
    await clock.pass(60 * 60);
    const afterAnHour = hooks.asks;
    await clock.pass(60 * 60);
    expect(hooks.asks - afterAnHour).toBe(4);
  });

  it('opens the address again by itself', async () => {
    const { line, world, clock, facts } = await stoppedWithSubscription();
    await line.heard(HUB_KEY, RENEWED);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'on', stopped: null });
    expect(world.process.running).toBe(true);
    expect(world.doorOpen).toBe(true);
  });

  it('stops asking once it is open again', async () => {
    const { line, hooks, clock } = await stoppedWithSubscription();
    await line.heard(HUB_KEY, RENEWED);
    await clock.pass(1);
    const asks = hooks.asks;
    await clock.pass(14);
    expect(hooks.asks).toBe(asks);
  });

  it('goes on asking after a restart, and opens then', async () => {
    const before = await stoppedWithSubscription();
    const after = rig({ world: before.world });
    await after.line.resume(HUB_KEY, await after.access());
    await after.clock.pass(61);
    expect(after.hooks.asks).toBe(1);
    await after.line.heard(HUB_KEY, RENEWED);
    await after.clock.pass(1);
    expect((await after.facts()).state).toBe('on');
  });

  it('waits while something is still left to do on the website', async () => {
    const { line, world, clock, facts } = await stoppedWithSubscription();
    await line.heard(HUB_KEY, { ...RENEWED, ready: false });
    await clock.pass(1);
    expect(world.did).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'subscription' });
  });

  it('stays closed when the password is no longer fit for outside, says so, and stops asking', async () => {
    const { line, world, hooks, clock, facts } = await stoppedWithSubscription();
    world.block = 'shortPassword';
    await line.heard(HUB_KEY, RENEWED);
    await clock.pass(1);
    expect(world.did).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'password' });
    world.block = null;
    await line.heard(HUB_KEY, RENEWED);
    await clock.pass(300);
    expect(hooks.asks).toBe(0);
    expect((await facts()).state).toBe('off');
  });

  it('does not open an address that was closed for any other reason', async () => {
    const { line, world, clock, facts } = await turnedOn();
    world.block = 'onlyAllowedNetworks';
    await line.recheck();
    world.block = null;
    await clock.settle();
    world.did.length = 0;
    await line.heard(HUB_KEY, RENEWED);
    await clock.pass(120);
    expect(world.did).toEqual([]);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'networks' });
  });

  it('does not open an address a grown-up turned off', async () => {
    const { line, world, hooks, clock, facts } = await turnedOn();
    await line.turnOff(HUB_KEY);
    world.did.length = 0;
    await line.heard(HUB_KEY, RENEWED);
    await clock.pass(120);
    expect(world.did).toEqual([]);
    expect(hooks.asks).toBe(0);
    expect((await facts()).state).toBe('off');
  });
});

describe('an address the family changed on the website', () => {
  const NEW_ADDRESS = 'https://jones.example';

  it('is set up again under the new name, and seen to lead here before it counts as open', async () => {
    const { line, world, service, clock, facts, access } = await turnedOn();
    service.asked.length = 0;
    world.knocks.length = 0;
    service.setUp = [{ ok: true, address: NEW_ADDRESS, connector: { kind: 'cloudflared', token: `${SECRET}3` } }];
    await line.heard(HUB_KEY, { subscribed: true, setUp: false, ready: true, address: NEW_ADDRESS });
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp']);
    expect(world.disk.secret).toBe(`${SECRET}3`);
    expect(world.knocks).toEqual([NEW_ADDRESS]);
    expect(await access()).toMatchObject({ wanted: true, proved: true, address: NEW_ADDRESS });
    expect(await facts()).toMatchObject({ state: 'on', stopped: null });
  });

  it('is tried from outside too when it changed while the hub was closed', async () => {
    const { line, world, service, clock, facts } = await turnedOn();
    await line.heard(HUB_KEY, { subscribed: false, setUp: false, ready: false, address: ADDRESS });
    world.disk.secret = null;
    world.knocks.length = 0;
    service.setUp = [{ ok: true, address: NEW_ADDRESS, connector: { kind: 'cloudflared', token: `${SECRET}3` } }];
    await line.heard(HUB_KEY, { subscribed: true, setUp: false, ready: true, address: NEW_ADDRESS });
    await clock.pass(1);
    expect(world.knocks).toEqual([NEW_ADDRESS]);
    expect(await facts()).toMatchObject({ state: 'on', everOn: true });
  });

  it('keeps trying by itself when the service cannot be reached just then', async () => {
    const { line, service, clock, facts } = await turnedOn();
    service.setUp = [UNREACHABLE, { ok: true, address: NEW_ADDRESS, connector: { kind: 'cloudflared', token: `${SECRET}3` } }];
    await line.heard(HUB_KEY, { subscribed: true, setUp: false, ready: true, address: NEW_ADDRESS });
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'settingUp', retrying: true });
    await clock.pass(10);
    expect((await facts()).state).toBe('on');
  });

});

describe('a hub the service is moving', () => {
  const TAKEN_DOWN = { subscribed: true, setUp: false, ready: true, address: ADDRESS };

  it('sets itself up again with nobody at home, and is on all the while: the address has not changed', async () => {
    const { line, world, service, clock, facts } = await turnedOn();
    service.asked.length = 0;
    service.setUp = [{ ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: `${SECRET}4` } }];
    await line.heard(HUB_KEY, TAKEN_DOWN);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp']);
    expect(world.disk.secret).toBe(`${SECRET}4`);
    expect(world.did).toEqual(['helper.stop', 'door.close', 'removeSecret', 'saveSecret', 'check', 'check', 'door.open', 'helper.start']);
    expect(await facts()).toMatchObject({ state: 'on', stopped: null, link: 'connected', everOn: true });
  });

  it('keeps trying by itself when the service is busy or out of reach just then', async () => {
    const { line, service, clock, facts } = await turnedOn();
    service.setUp = [refused(409, 'hub.busy'), UNREACHABLE, { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    await line.heard(HUB_KEY, TAKEN_DOWN);
    await clock.pass(30);
    expect((await facts()).state).toBe('on');
  });

  it('stops when it is taken down again and again: that is not a move', async () => {
    const { line, clock, facts } = await turnedOn();
    for (let n = 0; n < 3; n += 1) {
      await line.heard(HUB_KEY, TAKEN_DOWN);
      await clock.pass(60);
      expect((await facts()).state).toBe('on');
    }
    await line.heard(HUB_KEY, TAKEN_DOWN);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'closedByService' });
  });

  it.each([['ready', { ...TAKEN_DOWN, ready: false }], ['given an address', { ...TAKEN_DOWN, address: null }]])('is closed when the family is not %s any more', async (_what, standing) => {
    const { line, facts } = await turnedOn();
    await line.heard(HUB_KEY, standing);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'closedByService' });
  });

  it('counts those in an hour, not for ever', async () => {
    const { line, clock, facts } = await turnedOn();
    for (let n = 0; n < 6; n += 1) {
      await line.heard(HUB_KEY, TAKEN_DOWN);
      await clock.pass(30 * 60);
      expect((await facts()).state).toBe('on');
    }
  });
});

describe('a hub that is sent to the relays', () => {
  const RELAY = { ok: true, address: ADDRESS, connector: { kind: 'frp', join: 'join.us-1.relay.example', host: 'smith.example', hub: 'hub-12345', passes: {}, pass: 'v1.a-pass.signed', relayAuthority: RELAY_AUTHORITY, passUntil: 9e12 } } as const;
  const NEEDED = refused(409, 'hub.certificateNeeded');

  it('gets a certificate for its address first, then asks again and starts on what it is handed', async () => {
    const { line, world, service, clock, facts } = rig();
    service.setUp = [NEEDED, RELAY];
    service.standing = STANDING;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp', 'standing', 'setUp with a certificate for smith.example']);
    expect(world.did[0]).toBe('certificate smith.example');
    expect(world.held.kind).toBe('frp');
    expect((await facts()).state).toBe('on');
  });

  it('goes to Cloudflare when no certificate can be had', async () => {
    const { line, world, service, clock, facts } = rig();
    world.certificate = UNREACHABLE;
    service.setUp = [NEEDED, { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    service.standing = STANDING;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(world.held.kind).toBe('cloudflared');
    expect((await facts()).state).toBe('on');
  });

  it('goes to Cloudflare when it may have no more certificates this week', async () => {
    const { line, world, service, clock, facts } = rig();
    world.certificate = refused(429, 'request.tooMany');
    service.setUp = [NEEDED, { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: SECRET } }];
    service.standing = STANDING;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp', 'standing', 'setUp without relays']);
    expect((await facts()).state).toBe('on');
  });

  it('asks for no more than two certificates before it says the service cannot be reached', async () => {
    const { line, world, service, clock, facts } = rig();
    service.setUp = [NEEDED];
    service.standing = STANDING;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(world.did.filter((what) => what.startsWith('certificate'))).toHaveLength(2);
    expect(await facts()).toMatchObject({ state: 'failed', step: 'setUp' });
  });

  it('fetches the relay helper although the other one came with the install', async () => {
    const { line, world, service, clock } = rig({ helper: { kind: 'provided', path: '/usr/local/bin/cloudflared' } });
    service.setUp = [RELAY];
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    expect(world.did).toContain('fetch');
  });
});

describe('telling the service the address was closed from here', () => {
  it('takes the line down and forgets its secret', async () => {
    const { line, world, service, clock } = await turnedOn();
    service.asked.length = 0;
    await line.turnOff(HUB_KEY);
    line.letGo(HUB_KEY);
    await clock.settle();
    expect(service.asked).toEqual(['cutOff']);
    expect(world.disk.secret).toBeNull();
  });

  it('keeps the secret when the service could not be told: the line is still there', async () => {
    const { line, world, service, clock, facts } = await turnedOn();
    service.cutOff = UNREACHABLE;
    await line.turnOff(HUB_KEY);
    line.letGo(HUB_KEY);
    await clock.settle();
    expect(world.disk.secret).toBe(SECRET);
    service.asked.length = 0;
    await line.turnOn(HUB_KEY, null);
    await clock.pass(1);
    expect(service.asked).toEqual([]);
    expect((await facts()).state).toBe('on');
  });

  it('is told of a line that was still being made as remote access was turned off', async () => {
    const { line, service, clock } = rig();
    let answer = () => {};
    service.setUpHold = new Promise((resolve) => { answer = resolve; });
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.settle();
    await line.turnOff(HUB_KEY);
    line.letGo(HUB_KEY);
    await clock.settle();
    expect(service.asked).toEqual(['setUp']);
    answer();
    await clock.settle();
    expect(service.asked).toEqual(['setUp', 'cutOff']);
    await clock.pass(DAY);
    expect(service.asked).toEqual(['setUp', 'cutOff']);
  });

  it('is told of a line whose making was never answered, after a restart too', async () => {
    const { line, service, clock, access } = rig();
    service.setUp = [UNREACHABLE];
    service.cutOff = UNREACHABLE;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    await line.turnOff(HUB_KEY);
    line.letGo(HUB_KEY);
    await clock.settle();
    expect((await access())?.cutOffOwed).toBe(true);
    const after = rig();
    await after.line.resume(HUB_KEY, await access());
    await after.clock.settle();
    expect(after.service.asked).toEqual(['cutOff']);
    expect((await access())?.cutOffOwed).toBe(false);
  });

  it('is not done once remote access is on again', async () => {
    const { line, service, clock, facts } = await turnedOn();
    service.asked.length = 0;
    line.letGo(HUB_KEY);
    await clock.settle();
    expect(service.asked).toEqual([]);
    expect((await facts()).state).toBe('on');
  });

  it('happens by itself when the hub closes the address over its password', async () => {
    const { line, world, service, clock } = await turnedOn();
    service.asked.length = 0;
    world.block = 'noPassword';
    await line.recheck();
    await clock.settle();
    expect(service.asked).toEqual(['cutOff']);
  });

  it('makes the line afresh the next time it is turned on', async () => {
    const { line, service, clock, facts } = await turnedOn();
    await line.turnOff(HUB_KEY);
    line.letGo(HUB_KEY);
    await clock.settle();
    service.asked.length = 0;
    await line.turnOn(HUB_KEY, null);
    await clock.pass(1);
    expect(service.asked).toEqual(['setUp']);
    expect((await facts()).state).toBe('on');
  });
});
