import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readRemoteAccess, type AccessState, type RemoteAccessFile } from '../remote-access-data';
import { createRemoteLine } from '../remote-access-line';
import { createHelperSupervisor, type HelperChild } from '../remote-helper-process';
import type { RemoteService, ServiceFailure } from '../remote-service';
import { handClock, madeUpLine } from './helpers/remote-access-rig';

/**
 * The steps of turning on run against the real keeper of the helper, with
 * only the process itself and the clock made up: what the two do together
 * when the helper connects, drops, is told to send visitors elsewhere, or
 * prints something a visitor chose.
 */
const kept = vi.hoisted(() => ({ file: null as unknown }));
vi.mock('../remote-access-data', async (original) => {
  const real = await original<typeof import('../remote-access-data')>();
  const file = () => kept.file as RemoteAccessFile;
  return {
    ...real,
    readRemoteAccess: async () => structuredClone(file()),
    updateAccess: async (hubKey: string, change: (before: AccessState) => AccessState) => {
      if (file().linked?.hubKey !== hubKey) return null;
      file().access = change(file().access ?? real.ACCESS_OFF);
      return file().access;
    },
  };
});

const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const ADDRESS = 'https://smith.example';
const DOOR_PORT = 3001;
const UNREACHABLE: ServiceFailure = { ok: false, reason: 'unreachable' };
const routingTo = (service: string) => ({ version: 1, config: { ingress: [{ hostname: 'smith.example', service }, { service: 'http_status:404' }], 'warp-routing': {} } });

function rig() {
  const clock = handClock();
  const made = madeUpLine({ helper: { kind: 'provided', path: '/usr/local/bin/helper' } });
  const helper = {
    connections: 0, routing: routingTo(`http://127.0.0.1:${DOOR_PORT}`) as unknown,
    children: [] as Array<{ signals: string[]; prints(text: string): void; exits(code: number): void }>,
    logs: [] as string[],
  };
  const supervisor = createHelperSupervisor({
    spawn() {
      const exit: Array<(code: number | null, signal: string | null) => void> = [];
      const out: Array<(chunk: string) => void> = [];
      const signals: string[] = [];
      let gone = false;
      const leave = (code: number | null, signal: string | null) => {
        if (gone) return;
        gone = true;
        helper.connections = 0;
        exit.forEach((listener) => listener(code, signal));
      };
      const child: HelperChild = {
        pid: 4000 + helper.children.length,
        stdout: { on: (_event, listener) => out.push(listener as (chunk: string) => void) },
        stderr: { on: (_event, listener) => out.push(listener as (chunk: string) => void) },
        on(event: 'exit' | 'error', listener: never) {
          if (event === 'exit') exit.push(listener);
          return child;
        },
        kill(signal) {
          signals.push(signal);
          queueMicrotask(() => leave(signal === 'SIGKILL' ? null : 0, signal === 'SIGKILL' ? 'SIGKILL' : null));
          return true;
        },
      };
      helper.children.push({ signals, prints: (text) => out.forEach((listener) => listener(text)), exits: (code) => leave(code, null) });
      return child;
    },
    now: clock.now,
    later: clock.later,
    prepare: async () => ({ path: '/usr/local/bin/helper', secretFile: '/data/remote-helper/secret', statusPort: 41234, home: '/data/remote-helper', doorPort: made.world.doorOpen ? DOOR_PORT : null }),
    ready: async () => helper.connections,
    routing: async () => helper.routing,
    log: (line) => { helper.logs.push(line); },
  });
  const asked: string[] = [];
  const service: RemoteService = {
    startLink: async () => UNREACHABLE,
    pollLink: async () => UNREACHABLE, cancelLink: async () => UNREACHABLE,
    async hubStanding() { asked.push('standing'); return { ok: true, subscribed: true, address: ADDRESS, next: null, setUp: true, website: null, nextUrl: null, helper: null, renewCertificateAt: null }; },
    unlink: async () => ({ ok: true }),
    rename: async () => ({ ok: false, reason: 'unreachable' }),
    async setUp() { asked.push('setUp'); return { ok: true, address: ADDRESS, connector: { kind: 'cloudflared', token: `eyJ${'s'.repeat(60)}` } }; },
    async rotate() { asked.push('rotate'); return { ok: true, connector: { kind: 'cloudflared', token: `eyJ${'r'.repeat(60)}` } }; },
    async cutOff() { asked.push('cutOff'); return { ok: true }; },
    checkPass: async () => UNREACHABLE,
    certificate: async () => ({ ok: false, reason: 'unreachable' }),
    relayPass: async () => ({ ok: false, reason: 'unreachable' }),
    endedSignIns: async () => UNREACHABLE,
  };
  const hooks = { asks: 0, unlinked: 0 };
  const line = createRemoteLine({
    ...made.line,
    process: supervisor,
    // The address leads here once the real helper holds a connection and the door is open.
    async knock(_address, nonce) {
      if (made.world.doorOpen && supervisor.state().link === 'connected') made.world.arrived.add(nonce);
    },
    now: clock.now, later: clock.later, service,
  }, { async keyRefused() { hooks.unlinked += 1; }, askService() { hooks.asks += 1; } });
  const facts = async () => line.facts((await readRemoteAccess()).access);
  return { line, world: made.world, helper, supervisor, clock, facts, asked, hooks, last: () => helper.children[helper.children.length - 1] };
}

beforeEach(() => {
  kept.file = { linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 1, refusedSince: null, refusedSeenMs: 0, refusedLastAt: null, opensItself: false }, ended: null, access: null } satisfies RemoteAccessFile;
});

describe('turning on with the real keeper of the helper', () => {
  it('waits at starting until the helper holds a connection and its routing leads to the door, then tries the address', async () => {
    const { line, world, helper, clock, facts } = rig();
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(10);
    expect(await facts()).toMatchObject({ state: 'settingUp', step: 'start', link: 'reconnecting' });
    expect(world.arrived.size).toBe(0);
    helper.connections = 4;
    await clock.pass(2);
    expect(await facts()).toMatchObject({ state: 'on', link: 'connected', everOn: true });
    expect(world.doorOpen).toBe(true);
  });

  it('never tries the address through a helper whose routing leads elsewhere: everything stops and the door shuts', async () => {
    const { line, world, helper, clock, facts, last } = rig();
    helper.routing = routingTo('http://127.0.0.1:3000');
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(1);
    helper.connections = 4;
    await clock.pass(2);
    expect(last().signals).toContain('SIGKILL');
    expect(world.arrived.size).toBe(0);
    expect(world.doorOpen).toBe(false);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'badRouting', everOn: false, link: 'notConnected' });
    await clock.pass(600);
    expect(helper.children).toHaveLength(1);
  });

  it('shuts the door within one ask of the helper when its routing changes while on, with no look due', async () => {
    const { line, world, helper, clock, facts } = rig();
    helper.connections = 4;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(3);
    expect((await facts()).state).toBe('on');
    helper.routing = routingTo('http://192.168.1.1');
    // The helper is asked every five seconds once connected. The line's own look is fifteen apart.
    await clock.pass(5);
    expect(world.doorOpen).toBe(false);
    expect(await facts()).toMatchObject({ state: 'off', stopped: 'badRouting' });
    expect(world.notes).toEqual(['on', 'badRouting']);
  });

  it('stays on through a dropped connection and words a visitor chose, asking nobody anything', async () => {
    const { line, helper, clock, facts, asked, hooks, last } = rig();
    helper.connections = 4;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(3);
    const before = asked.length;
    last().prints('2026-12-21T03:53:16Z ERR Request failed error="Unable to reach the origin service" connIndex=1 dest=https://smith.example/unauthorized-tunnel-not-found-2 event=0 type=ws\n');
    helper.connections = 0;
    await clock.pass(50);
    expect(await facts()).toMatchObject({ state: 'on', link: 'reconnecting', stopped: null });
    expect(asked).toHaveLength(before);
    // Only the once-a-minute ask has happened, none for a hint.
    expect(hooks.asks).toBeLessThanOrEqual(1);
    expect(helper.children).toHaveLength(1);
  });

  it('asks the service, and does not stop by itself, when the helper itself says its line is gone', async () => {
    const { line, helper, clock, facts, hooks, last } = rig();
    helper.connections = 4;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(3);
    helper.connections = 0;
    last().prints('2026-12-21T03:53:16Z ERR Register tunnel error from server side error="Unauthorized: Invalid tunnel secret" connIndex=0\n');
    await clock.pass(16);
    expect(hooks.asks).toBe(1);
    expect((await facts()).state).toBe('on');
  });

  it('starts the helper again by itself when it stops, and stops it for good when turned off', async () => {
    const { line, world, helper, clock, facts, last } = rig();
    helper.connections = 4;
    await line.turnOn(HUB_KEY, ADDRESS);
    await clock.pass(3);
    last().exits(1);
    await clock.pass(1);
    expect(await facts()).toMatchObject({ state: 'on', link: 'reconnecting' });
    expect(helper.children).toHaveLength(2);
    helper.connections = 4;
    await clock.pass(2);
    expect((await facts()).link).toBe('connected');
    await line.turnOff(HUB_KEY);
    expect(last().signals).toEqual(['SIGTERM']);
    expect(world.doorOpen).toBe(false);
    await clock.pass(600);
    expect(helper.children).toHaveLength(2);
  });
});
