import { describe, expect, it } from 'vitest';
import type { HelperState } from '../remote-helper-process';
import { createRelayLines, MAX_RELAY_LINES, RELAY_PROGRAM, type RelayLine } from '../remote-relay-process';
import { listedRelays, nobodyListed, relayIsServing, relaySettings, relayTookIt } from '../remote-relay-settings';
import { createRelayUpkeep, PASS_LEFT_MS } from '../remote-relay-upkeep';
import type { RelayConnector } from '../remote-connector';
import { handClock, RELAY_AUTHORITY } from './helpers/remote-access-rig';

const A = '203.0.113.1';
const B = '203.0.113.2';
const C = '203.0.113.3';
const D = '203.0.113.4';
const CONNECTOR: RelayConnector = { kind: 'frp', join: 'join.us-1.relay.example', host: 'smith.example', hub: 'hub-12345', passes: { [A]: 'v1.said-to-a.signed', [B]: 'v1.said-to-b.signed' }, pass: 'v1.said.signed', relayAuthority: RELAY_AUTHORITY, passUntil: 0 };

function rig(listed: string[] = [A, B]) {
  const clock = handClock();
  const did: string[] = [];
  const states = new Map<string, HelperState>();
  const world = {
    listed: listed as string[] | null, due: false as false | 'pass' | 'certificate', takes: async (_relay: string) => true, comesBack: true, notBack: new Set<string>(), stopping: null as Promise<void> | null, refused: [] as boolean[], toldOf: [] as string[],
  };
  const lines = createRelayLines({
    now: clock.now,
    later: clock.later,
    async relays() {
      if (!world.listed) throw new Error('no answer');
      return world.listed;
    },
    line(relay) {
      const state: HelperState = { running: false, link: 'notConnected', since: 0, lastConnectedAt: null, lineGone: false, problem: null, failedStarts: 0, trouble: null };
      states.set(relay, state);
      return {
        start() { did.push(`start ${relay}`); Object.assign(state, { running: true, link: world.comesBack && !world.notBack.has(relay) ? 'connected' : 'reconnecting' }); },
        async stop() { did.push(`stop ${relay}`); await world.stopping; Object.assign(state, { running: false, link: 'notConnected' }); },
        stopNow: () => 7,
        state: () => ({ ...state }),
        whenUnsafe() {},
        takeCertificate() { did.push(`certificate ${relay}`); return world.takes(relay); },
      } satisfies RelayLine;
    },
    async upkeep(refused, relays) {
      world.refused.push(refused);
      world.toldOf = relays;
      const due = world.due;
      world.due = false;
      if (due === 'certificate') return { what: due, takeBack: null };
      return due ? { what: due, async takeBack() { did.push('take back'); world.notBack.clear(); } } : null;
    },
  });
  return { lines, did, states, world, clock };
}

describe('the lines to the relays', () => {
  it('are one to each relay listed, and connected while any one of them is', async () => {
    const { lines, did, states, clock } = rig();
    lines.start();
    await clock.pass(1);
    expect(did).toEqual([`start ${A}`, `start ${B}`]);
    states.get(A)!.link = 'reconnecting';
    expect(lines.state()).toMatchObject({ link: 'connected', running: true });
    states.get(B)!.link = 'reconnecting';
    expect(lines.state()).toMatchObject({ link: 'reconnecting' });
  });

  it('tell the upkeep which relays they go to, so it can ask for a pass for a new one', async () => {
    const { lines, world, clock } = rig([A]);
    lines.start();
    await clock.pass(1);
    expect(world.toldOf).toEqual([A]);
    world.listed = [A, C];
    await clock.pass(60);
    expect(world.toldOf).toEqual([A, C]);
  });

  it('follow the list: a new relay at the next look, and one that left a quarter of an hour later', async () => {
    const { lines, did, world, clock } = rig([A]);
    lines.start();
    await clock.pass(1);
    world.listed = [B];
    await clock.pass(60);
    expect(did).toEqual([`start ${A}`, `start ${B}`]);
    await clock.pass(14 * 60);
    expect(did).not.toContain(`stop ${A}`);
    await clock.pass(2 * 60);
    expect(did).toContain(`stop ${A}`);
  });

  it('never let go of the only relay that works for one on the list that does not', async () => {
    const { lines, did, states, world, clock } = rig([A]);
    lines.start();
    await clock.pass(1);
    world.comesBack = false;
    world.listed = [B];
    await clock.pass(60 * 60);
    expect(did).not.toContain(`stop ${A}`);
    expect(lines.state().link).toBe('connected');
    states.get(B)!.link = 'connected';
    await clock.pass(61);
    expect(did).toContain(`stop ${A}`);
  });

  it('let go of one that left the list and does not work either', async () => {
    const { lines, did, states, world, clock } = rig([A]);
    lines.start();
    await clock.pass(1);
    states.get(A)!.link = 'reconnecting';
    world.comesBack = false;
    world.listed = [B];
    await clock.pass(17 * 60);
    expect(did).toContain(`stop ${A}`);
  });

  it('do not let go of the last one that worked for an interruption, but do when it stays away', async () => {
    const { lines, did, states, world, clock } = rig([A]);
    lines.start();
    await clock.pass(1);
    world.comesBack = false;
    world.listed = [B];
    await clock.pass(60 * 60);
    Object.assign(states.get(A)!, { link: 'reconnecting', lastConnectedAt: clock.now() });
    await clock.pass(14 * 60);
    expect(did).not.toContain(`stop ${A}`);
    await clock.pass(2 * 60);
    expect(did).toContain(`stop ${A}`);
  });

  it('are a few at most, however many are listed, and keep the ones that work', async () => {
    const many = (from: number) => Array.from({ length: 200 }, (_, n) => `198.51.${from}.${n}`);
    const { lines, did, world, clock } = rig([A, B]);
    lines.start();
    await clock.pass(1);
    world.comesBack = false;
    for (let from = 0; from < 20; from += 1) {
      world.listed = many(from);
      await clock.pass(60);
      expect(lines.each()).toHaveLength(MAX_RELAY_LINES);
    }
    expect(did).not.toContain(`stop ${A}`);
    expect(did).not.toContain(`stop ${B}`);
    // A real one that joins does not wait for the made-up ones to run out their time.
    world.listed = [A, B, C];
    await clock.pass(61);
    expect(did).toContain(`start ${C}`);
    await lines.stop();
    expect(lines.each()).toEqual([]);
  });

  it('keep one that comes back on the list in time, and all of them while nobody can say who is on it', async () => {
    const { lines, did, world, clock } = rig([A, B]);
    lines.start();
    world.listed = [A, B];
    await clock.pass(1);
    world.listed = [A];
    await clock.pass(10 * 60);
    world.listed = [A, B];
    await clock.pass(10 * 60);
    world.listed = null;
    await clock.pass(60 * 60);
    expect(did.filter((what) => what.startsWith('stop'))).toEqual([]);
  });

  it('give a relay that came back and left again its whole quarter of an hour', async () => {
    const { lines, did, world, clock } = rig([A, B]);
    lines.start();
    await clock.pass(1);
    for (const listed of [[A], [A, B], [A]]) {
      world.listed = listed;
      await clock.pass(10 * 60);
    }
    expect(did).not.toContain(`stop ${B}`);
  });

  it('are started again one after the other for a new pass, so a visitor always finds one', async () => {
    const { lines, did, states, world, clock } = rig();
    lines.start();
    await clock.pass(1);
    did.length = 0;
    world.due = 'pass';
    world.comesBack = false;
    await clock.pass(61);
    // The first is not back yet, so the second is left alone.
    expect(did).toEqual([`stop ${A}`, `start ${A}`]);
    expect(lines.state().link).toBe('connected');
    states.get(A)!.link = 'connected';
    await clock.pass(1);
    expect(did).toEqual([`stop ${A}`, `start ${A}`, `stop ${B}`, `start ${B}`]);
  });

  it('take up a new certificate as they run, so an open visit is not cut off', async () => {
    const { lines, did, world, clock } = rig();
    lines.start();
    await clock.pass(1);
    did.length = 0;
    world.due = 'certificate';
    await clock.pass(5 * 60);
    expect(did).toEqual([`certificate ${A}`, `certificate ${B}`]);
  });

  it('are started again for a certificate only where the helper did not take it, or is not connected', async () => {
    const { lines, did, states, world, clock } = rig([A, B, C]);
    lines.start();
    await clock.pass(1);
    did.length = 0;
    states.get(C)!.link = 'reconnecting';
    world.takes = async (relay) => {
      if (relay === A) throw new Error('no answer');
      return true;
    };
    world.due = 'certificate';
    await clock.pass(5 * 60);
    expect(did).toEqual([`certificate ${A}`, `certificate ${B}`, `stop ${A}`, `start ${A}`, `stop ${C}`, `start ${C}`]);
  });

  it('go back to the old pass when no relay takes the new one, and leave the other lines alone', async () => {
    const { lines, did, world, clock } = rig();
    lines.start();
    await clock.pass(1);
    did.length = 0;
    world.due = 'pass';
    world.notBack = new Set([A, B]);
    await clock.pass(10 * 60);
    expect(did).toEqual([`stop ${A}`, `start ${A}`, 'take back', `stop ${A}`, `start ${A}`]);
    expect(lines.each().map(({ link }) => link)).toEqual(['connected', 'connected']);
  });

  it('keep the new pass once a relay has taken it, and wait with the rest for one that has not come back', async () => {
    const { lines, did, states, world, clock } = rig([A, B, C]);
    lines.start();
    await clock.pass(1);
    did.length = 0;
    world.due = 'pass';
    world.notBack = new Set([B]);
    await clock.pass(5 * 60);
    expect(did).toEqual([`stop ${A}`, `start ${A}`, `stop ${B}`, `start ${B}`]);
    states.get(B)!.link = 'connected';
    await clock.pass(61);
    expect(did.slice(4)).toEqual([`stop ${C}`, `start ${C}`]);
  });

  it('do not start one again that was let go of while others were being started', async () => {
    const { lines, did, states, world, clock } = rig([A, B, C, D]);
    world.comesBack = false;
    lines.start();
    await clock.pass(1);
    world.listed = [A, B, C];
    await clock.pass(14 * 60 + 30);
    // Each of these takes its half minute, and the last has been off the list for long enough before its turn comes.
    world.due = 'pass';
    await clock.pass(5 * 60);
    expect(did.filter((what) => what.endsWith(C))).toEqual([`start ${C}`, `stop ${C}`, `start ${C}`]);
    expect(did.filter((what) => what.endsWith(D))).toEqual([`start ${D}`, `stop ${D}`]);
    await lines.stop();
    expect([...states.values()].some(({ running }) => running)).toBe(false);
  });

  it('stay stopped when they are turned off half way through that', async () => {
    const { lines, did, world, clock } = rig();
    lines.start();
    await clock.pass(1);
    world.due = 'pass';
    world.comesBack = false;
    await clock.pass(61);
    await lines.stop();
    did.length = 0;
    await clock.pass(300);
    expect(did).toEqual([]);
    expect(lines.state()).toMatchObject({ link: 'notConnected', running: false });
  });

  it('stay stopped when they are turned off while one of them is still stopping for that', async () => {
    const { lines, did, world, clock } = rig([A]);
    lines.start();
    await clock.pass(1);
    let stopped = () => {};
    world.stopping = new Promise((resolve) => { stopped = resolve; });
    world.due = 'pass';
    await clock.pass(61);
    const off = lines.stop();
    did.length = 0;
    stopped();
    await off;
    await clock.pass(60);
    expect(did).toEqual([]);
  });

  it('hint that the hub belongs elsewhere when every relay says so, and never because none answers', async () => {
    const { lines, states, world, clock } = rig();
    world.comesBack = false;
    lines.start();
    await clock.pass(1);
    states.get(A)!.lineGone = true;
    expect(lines.state().lineGone).toBe(false);
    states.get(B)!.lineGone = true;
    expect(lines.state().lineGone).toBe(true);
    const nobody = rig([]);
    nobody.lines.start();
    await nobody.clock.pass(3600);
    expect(nobody.lines.state()).toMatchObject({ link: 'reconnecting', lineGone: false });
  });

  it('say so when every relay refuses the pass, and in whose words, but not while one of them takes it', async () => {
    const { lines, states, world, clock } = rig();
    world.comesBack = false;
    lines.start();
    await clock.pass(1);
    Object.assign(states.get(A)!, { lineGone: true, trouble: '[W] this pass is not valid' });
    await clock.pass(60);
    Object.assign(states.get(B)!, { lineGone: true, trouble: '[W] this pass is not valid' });
    expect(lines.state().trouble).toBe('[W] this pass is not valid');
    await clock.pass(60);
    expect(world.refused).toEqual([false, false, true]);
    states.get(B)!.link = 'connected';
    expect(lines.state().trouble).toBeNull();
  });

  it('tell of a helper that is not the real one, and name every process as the hub exits', async () => {
    const { lines, states, world, clock } = rig();
    world.comesBack = false;
    lines.start();
    await clock.pass(1);
    states.get(A)!.problem = 'notReal';
    expect(lines.state().problem).toBe('notReal');
    expect(lines.stopNow()).toEqual([7, 7]);
  });
});

describe('what the relay helper is told', () => {
  const settings = JSON.parse(relaySettings({ connector: CONNECTOR, pass: CONNECTOR.passes[A], relay: A, doorPort: 3001, statusPort: 40_000, statusPassword: 'pw', keyPath: '/d/key', chainPath: '/d/chain', authorityPath: '/d/authority' }));

  it('sends visitors to this hub\'s own door and nowhere else, under the one address', () => {
    expect(settings.proxies).toEqual([{
      name: 'hub-12345', type: 'https', customDomains: ['smith.example'], plugin: { type: 'https2http', localAddr: '127.0.0.1:3001', crtPath: '/d/chain', keyPath: '/d/key' },
    }]);
  });

  it('answers how it is doing on the hub itself only, behind a password, and shows the relay its own pass and no other', () => {
    expect(settings.webServer).toEqual({ addr: '127.0.0.1', port: 40_000, user: 'hub', password: 'pw' });
    expect(settings).toMatchObject({ serverAddr: A, serverPort: 7000, loginFailExit: false, transport: { tcpMux: false, wireProtocol: 'v2', tls: { trustedCaFile: '/d/authority', serverName: CONNECTOR.join } }, metadatas: { pass: 'v1.said-to-a.signed' } });
    // The one every relay takes is in nothing a relay is shown.
    expect(JSON.stringify(settings)).not.toContain(CONNECTOR.pass);
  });

  // Copied from a real frpc 0.72.1.
  it.each<[string, unknown, boolean | null]>([
    ['serving', { https: [{ name: 'hub-12345', type: 'https', status: 'running', err: '' }] }, true],
    ['one that could not start', { https: [{ name: 'hub-12345', type: 'https', status: 'start error', err: 'x509' }] }, false],
    ['another hub\'s', { https: [{ name: 'hub-99999', status: 'running' }] }, false],
    ['not signed in', {}, false],
    ['nonsense', 'nonsense', null],
  ])('reads its answer: %s', (_name, answer, serving) => {
    expect(relayIsServing(answer, 'hub-12345')).toBe(serving);
  });

  it.each([
    ['took it', { https: [{ name: 'hub-12345', status: 'running', err: '' }] }, true],
    ['could not read it', { https: [{ name: 'hub-12345', status: 'running', err: 'reload plugin https2http: parse certificate pair: tls: failed to find any PEM data in certificate input' }] }, false],
    ['does not serve', { https: [{ name: 'hub-12345', status: 'start error', err: '' }] }, false],
    ['is not there', {}, false],
    ['nonsense', 'nonsense', false],
  ])('knows whether the helper took a new certificate: %s', (_name, answer, took) => {
    expect(relayTookIt(answer, 'hub-12345')).toBe(took);
  });

  it.each([['ENOTFOUND', true], ['ENODATA', true], ['ETIMEOUT', false], ['ECONNREFUSED', false], ['ESERVFAIL', false]])('a list that fails with %s is empty: %s', (code, empty) => {
    expect(nobodyListed(Object.assign(new Error(code), { code }))).toBe(empty);
  });

  it.each([
    ['2026-12-27 20:25:25.978 [W] [client/service.go:380] [f3e7] connect to server error: this pass has run out', true, true],
    ['2026-12-27 20:25:25.978 [W] [client/service.go:380] [f3e7] connect to server error: this home is not connected any more', true, true],
    ['2026-12-27 20:25:21.507 [W] [client/service.go:380] [f3e7] connect to server error: dial tcp 127.0.0.1:17000: connect: connection refused', true, false],
    ['2026-12-27 20:25:17.493 [I] [client/service.go:389] [f3e7] login to server success, get run id [f3e7]', false, false],
    ['2026-12-27 23:48:03.598 [W] [httputil/reverseproxy.go:773] http: proxy error: readfrom tcp 127.0.0.1:40001->127.0.0.1:3001: unexpected EOF', false, false],
  ])('reads its words: %s', (line, trouble, gone) => {
    expect(RELAY_PROGRAM.trouble.test(line)).toBe(trouble);
    expect(RELAY_PROGRAM.lineGone.test(line)).toBe(gone);
  });
});

describe('keeping the pass and the certificate fresh', () => {
  function upkeepRig(passUntil: number) {
    const world = {
      now: 0, saved: { ...CONNECTOR, passUntil } as RelayConnector | null, renewAt: null as number | null, holds: true, asks: 0, certificates: 0, reachable: true, turnedOff: false,
    };
    const upkeep = createRelayUpkeep({
      now: () => world.now,
      connector: async () => world.saved,
      hubKey: async () => 'hsk_key',
      service: {
        async relayPass() {
          world.asks += 1;
          if (world.turnedOff) world.saved = null;
          return world.reachable ? { ok: true, connector: { ...CONNECTOR, passes: { ...CONNECTOR.passes, [C]: 'v1.said-to-c.signed' }, pass: 'v1.newer.signed', passUntil: world.now + 3 * PASS_LEFT_MS } } : { ok: false, reason: 'unreachable' };
        },
      },
      async save(connector) { world.saved = connector; },
      renewCertificateAt: () => world.renewAt,
      holdsCertificate: async (host) => host === CONNECTOR.host && world.holds,
      async renewCertificate() { world.certificates += 1; return world.reachable ? { ok: true, changed: true } : { ok: false }; },
    });
    return { upkeep, world };
  }

  it('asks for a new pass with ten days left on the old one, and not before', async () => {
    const { upkeep, world } = upkeepRig(PASS_LEFT_MS + 1000);
    expect(await upkeep(false, [A, B])).toBeNull();
    world.now = 1001;
    expect(await upkeep(false, [A, B])).not.toBeNull();
    expect(world.saved?.pass).toBe('v1.newer.signed');
    expect(await upkeep(false, [A, B])).toBeNull();
    expect(world.asks).toBe(1);
  });

  it('asks once an hour while the service cannot be reached, and goes on with what it has', async () => {
    const { upkeep, world } = upkeepRig(1000);
    world.reachable = false;
    world.renewAt = 0;
    for (; world.now < 2 * 60 * 60_000; world.now += 60_000) expect(await upkeep(false, [A, B])).toBeNull();
    expect([world.asks, world.certificates]).toEqual([2, 2]);
    expect(world.saved?.pass).toBe(CONNECTOR.pass);
  });

  it('asks at once for a new pass when every relay refuses the one it has, and then once an hour', async () => {
    const { upkeep, world } = upkeepRig(9e12);
    expect(await upkeep(true, [A, B])).not.toBeNull();
    expect(world.saved?.pass).toBe('v1.newer.signed');
    world.now = 59 * 60_000;
    expect(await upkeep(true, [A, B])).toBeNull();
    world.now = 60 * 60_000;
    expect(await upkeep(true, [A, B])).not.toBeNull();
    expect(world.asks).toBe(2);
  });

  it('asks at once when a relay it connects to is one it holds no pass for, and then once an hour', async () => {
    const { upkeep, world } = upkeepRig(9e12);
    expect(await upkeep(false, [A, B])).toBeNull();
    expect(world.asks).toBe(0);
    expect(await upkeep(false, [A, B, C])).not.toBeNull();
    expect(world.saved?.passes[C]).toBe('v1.said-to-c.signed');
    expect(await upkeep(false, [A, B, C])).toBeNull();
    // One the service does not know either: asked about again, but not every minute.
    world.now = 59 * 60_000;
    expect(await upkeep(false, [A, D])).toBeNull();
    world.now = 60 * 60_000;
    expect(await upkeep(false, [A, D])).not.toBeNull();
    expect(world.asks).toBe(2);
  });

  it('asks again within minutes while it holds no pass for any relay, and leaves room for the family\'s own changes', async () => {
    const { upkeep, world } = upkeepRig(9e12);
    world.saved!.passes = {};
    world.reachable = false;
    const askedAt: number[] = [];
    const lookEveryMinute = async (minutes: number) => {
      for (let minute = 0; minute < minutes; minute++, world.now += 60_000) {
        const before = world.asks;
        await upkeep(false, [A, B]);
        if (world.asks > before) askedAt.push(world.now / 60_000);
      }
    };
    await lookEveryMinute(61);
    expect(askedAt).toEqual([0, 1, 3, 7, 15, 30, 45, 60]);
    world.reachable = true;
    await lookEveryMinute(15);
    expect(world.saved?.passes[A]).toBe(CONNECTOR.passes[A]);
    // With passes again it is back to once an hour, and starts over at a minute the next time there is none.
    world.reachable = false;
    const asks = world.asks;
    await upkeep(false, [A, D]);
    expect(world.asks).toBe(asks);
    world.saved!.passes = {};
    await upkeep(false, [A, B]);
    world.now += 60_000;
    await upkeep(false, [A, B]);
    expect(world.asks).toBe(asks + 2);
  });

  it('asks again when the clock turns out to have been ahead', async () => {
    const { upkeep, world } = upkeepRig(1000);
    world.reachable = false;
    world.renewAt = 0;
    world.now = 9e11;
    await upkeep(false, [A, B]);
    world.now = 0;
    await upkeep(false, [A, B]);
    expect([world.asks, world.certificates]).toEqual([2, 2]);
  });

  it('puts the old pass back when told to, unless it was set up again meanwhile', async () => {
    const { upkeep, world } = upkeepRig(1000);
    const renewed = await upkeep(false, [A, B]);
    expect(world.saved?.pass).toBe('v1.newer.signed');
    await renewed!.takeBack!();
    expect(world.saved).toMatchObject({ pass: CONNECTOR.pass, passUntil: 1000 });
    world.saved = null;
    await renewed!.takeBack!();
    expect(world.saved).toBeNull();
  });

  it('renews the certificate when the service says it is time', async () => {
    const { upkeep, world } = upkeepRig(9e12);
    world.renewAt = 5000;
    expect(await upkeep(false, [A, B])).toBeNull();
    world.now = 5000;
    expect(await upkeep(false, [A, B])).not.toBeNull();
    expect(world.certificates).toBe(1);
  });

  it('gets the certificate again at once when it is lost, long before it is due, and then tries once an hour', async () => {
    const { upkeep, world } = upkeepRig(9e12);
    world.renewAt = 8e12;
    expect(await upkeep(false, [A, B])).toBeNull();
    expect(world.certificates).toBe(0);
    world.holds = false;
    world.reachable = false;
    expect(await upkeep(false, [A, B])).toBeNull();
    world.now = 59 * 60_000;
    expect(await upkeep(false, [A, B])).toBeNull();
    expect(world.certificates).toBe(1);
    world.now = 60 * 60_000;
    world.reachable = true;
    expect(await upkeep(false, [A, B])).toEqual({ what: 'certificate', takeBack: null });
    world.holds = true;
    world.now = 3 * 60 * 60_000;
    expect(await upkeep(false, [A, B])).toBeNull();
    expect(world.certificates).toBe(2);
  });

  it('writes nothing back when remote access was turned off while it was asking', async () => {
    const { upkeep, world } = upkeepRig(1000);
    world.turnedOff = true;
    expect(await upkeep(false, [A, B])).toBeNull();
    expect(world.saved).toBeNull();
  });
});

describe('the list of relays', () => {
  const says = (...found: string[]) => async () => found;
  const fails = (code: string) => async (): Promise<string[]> => { throw Object.assign(new Error(code), { code }); };

  it('is what a public name server says, whatever the home\'s own remembers', async () => {
    expect(await listedRelays('join.example', says(B, A), says('203.0.113.9'))).toEqual([A, B]);
  });

  it('has no address in it that no relay can have', async () => {
    const wrong = ['0.0.0.0', '127.0.0.1', '10.0.0.4', '192.168.1.1', '100.64.0.1', '169.254.1.1', '224.0.0.1', '239.1.1.1', '255.255.255.255'];
    expect(await listedRelays('join.example', says(...wrong, '223.255.0.1', A), says())).toEqual([A, '223.255.0.1']);
    expect(await listedRelays('join.example', fails('ETIMEOUT'), says('192.168.1.1'))).toEqual([]);
  });

  it('is what the home\'s own says on a network that lets no other be asked', async () => {
    expect(await listedRelays('join.example', fails('ETIMEOUT'), says(A))).toEqual([A]);
  });

  it('is nobody only when the home\'s own says so too', async () => {
    const error: unknown = await listedRelays('join.example', fails('ENOTFOUND'), fails('ENODATA')).catch((e: unknown) => e);
    expect(nobodyListed(error)).toBe(true);
    const unsure: unknown = await listedRelays('join.example', fails('ENOTFOUND'), fails('ETIMEOUT')).catch((e: unknown) => e);
    expect(nobodyListed(unsure)).toBe(false);
  });
});
