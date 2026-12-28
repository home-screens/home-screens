import { describe, it, expect } from 'vitest';
import {
  createHelperSupervisor, helperArguments, helperEnvironment, scrubHelperLine,
  type HelperChild, type HelperRun, type HelperSpawnOptions,
} from '../remote-helper-process';
import { handClock } from './helpers/remote-access-rig';

const SECRET = `eyJhIjoi${'A1b2C3d4'.repeat(12)}`;
const RUN: HelperRun = { path: '/data/remote-helper/cloudflared', secretFile: '/data/remote-helper/secret', statusPort: 41234, home: '/data/remote-helper', doorPort: 3001 };

/** The helper's answer about its routing, as the real one words it, with one rule that leads to `service`. */
function routingTo(service: string) {
  return { version: 1, config: { ingress: [{ hostname: 'smith.example', path: null, service }, { hostname: '', path: null, service: 'http_status:404' }], 'warp-routing': {} } };
}

/** A made-up process: the test says when it prints and when it stops. */
function madeUpChild(pid: number) {
  const listeners = { exit: [] as Array<(code: number | null, signal: string | null) => void>, error: [] as Array<(error: Error) => void>, out: [] as Array<(chunk: string) => void> };
  const signals: string[] = [];
  let ignoresTerm = false;
  const child: HelperChild = {
    pid,
    stdout: { on: (_event, listener) => listeners.out.push(listener as (chunk: string) => void) },
    stderr: { on: (_event, listener) => listeners.out.push(listener as (chunk: string) => void) },
    on(event: 'exit' | 'error', listener: never) {
      (listeners[event] as unknown[]).push(listener);
      return child;
    },
    kill(signal) {
      signals.push(signal);
      if (signal === 'SIGKILL' || !ignoresTerm) queueMicrotask(() => listeners.exit.forEach((l) => l(signal === 'SIGKILL' ? null : 0, signal === 'SIGKILL' ? 'SIGKILL' : null)));
      return true;
    },
  };
  return {
    child, signals,
    prints: (text: string) => listeners.out.forEach((l) => l(text)),
    exits: (code: number) => listeners.exit.forEach((l) => l(code, null)),
    cannotStart: () => listeners.error.forEach((l) => l(new Error('spawn ENOENT'))),
    ignoreTerm: () => { ignoresTerm = true; },
  };
}

function rig(over: { prepare?: () => Promise<HelperRun | null> } = {}) {
  const clock = handClock();
  const spawned: Array<{ command: string; args: string[]; options: HelperSpawnOptions; proc: ReturnType<typeof madeUpChild> }> = [];
  const world = {
    connections: 0 as number | null, logs: [] as string[], said: [] as string[], pids: [] as Array<number | null>, prepared: 0, spawnThrows: false,
    /** What the helper answers about where it sends visitors, or null for no answer at all. */
    routing: routingTo('http://127.0.0.1:3001') as unknown, routingReads: 0, unsafe: 0,
  };
  const supervisor = createHelperSupervisor({
    spawn(command, args, options) {
      if (world.spawnThrows) throw new Error('EACCES');
      const proc = madeUpChild(1000 + spawned.length);
      spawned.push({ command, args, options, proc });
      return proc.child;
    },
    now: clock.now,
    later: clock.later,
    prepare: over.prepare ?? (async () => { world.prepared += 1; return RUN; }),
    ready: async () => world.connections,
    async routing() {
      world.routingReads += 1;
      if (world.routing === null) throw new Error('no answer');
      return world.routing;
    },
    path: '/usr/bin:/bin',
    log: (line) => { world.logs.push(line); },
    said: (line) => { world.said.push(line); },
    started: (pid) => { world.pids.push(pid); },
  });
  supervisor.whenUnsafe(() => { world.unsafe += 1; });
  return { supervisor, spawned, world, clock, last: () => spawned[spawned.length - 1] };
}

describe('what the helper is started with', () => {
  it('is handed its secret as a file, never as a value', () => {
    expect(helperArguments(RUN)).toEqual([
      'tunnel', '--no-autoupdate', '--config', '/dev/null', '--metrics', '127.0.0.1:41234', '--loglevel', 'info', '--grace-period', '3s',
      'run', '--token-file', '/data/remote-helper/secret',
    ]);
    expect(helperArguments(RUN)).not.toContain('--token');
  });

  it('never updates itself and answers how it is doing on the hub itself only', () => {
    const args = helperArguments(RUN);
    expect(args).toContain('--no-autoupdate');
    expect(args[args.indexOf('--metrics') + 1]).toMatch(/^127\.0\.0\.1:\d+$/);
    // Those two belong to the command before "run"; the secret file belongs after it.
    expect(args.indexOf('--no-autoupdate')).toBeLessThan(args.indexOf('run'));
    expect(args.indexOf('--metrics')).toBeLessThan(args.indexOf('run'));
    expect(args.indexOf('--token-file')).toBeGreaterThan(args.indexOf('run'));
  });

  it('has an environment with nothing of the hub\'s own in it', async () => {
    process.env.HS_TEST_SECRET_THING = SECRET;
    process.env.TUNNEL_TOKEN = SECRET;
    try {
      const { supervisor, spawned, clock } = rig();
      supervisor.start();
      await clock.settle();
      expect(spawned[0].options.env).toEqual({ PATH: '/usr/bin:/bin', HOME: '/data/remote-helper', NO_AUTOUPDATE: 'true' });
      expect(spawned[0].options.cwd).toBe('/data/remote-helper');
      expect(spawned[0].options.stdio).toEqual(['ignore', 'pipe', 'pipe']);
      expect(spawned[0].command).toBe(RUN.path);
      expect(JSON.stringify(spawned[0])).not.toContain(SECRET);
    } finally {
      delete process.env.HS_TEST_SECRET_THING;
      delete process.env.TUNNEL_TOKEN;
    }
    expect(helperEnvironment(RUN, undefined).PATH).toBe('/usr/local/bin:/usr/bin:/bin');
  });
});

describe('scrubbing what the helper prints', () => {
  it('takes out anything long enough to be a secret, and colour codes', () => {
    expect(scrubHelperLine(`\u001b[31mERR\u001b[0m bad token ${SECRET} given`)).toBe('ERR bad token [hidden] given');
    expect(scrubHelperLine(`token ${'x'.repeat(40)}`)).toBe('token [hidden]');
    expect(scrubHelperLine('eyJhIjoiYWJj')).toBe('[hidden]');
  });

  it('leaves ordinary words alone and cuts a long line short', () => {
    expect(scrubHelperLine('2026-12-20T10:00:00Z ERR Connection terminated error="timeout" connIndex=0')).toBe('2026-12-20T10:00:00Z ERR Connection terminated error="timeout" connIndex=0');
    expect(scrubHelperLine('a b '.repeat(200)).length).toBe(300);
  });
});

describe('keeping the helper running', () => {
  it('starts it once, however often it is asked', async () => {
    const { supervisor, spawned, world, clock } = rig();
    supervisor.start();
    supervisor.start();
    await clock.settle();
    expect(spawned).toHaveLength(1);
    expect(world.prepared).toBe(1);
    expect(world.pids).toEqual([1000]);
    expect(supervisor.state()).toMatchObject({ running: true, link: 'reconnecting', problem: null });
  });

  it('reads how it is doing from its own answer', async () => {
    const { supervisor, world, clock } = rig();
    supervisor.start();
    await clock.pass(3);
    expect(supervisor.state().link).toBe('reconnecting');
    world.connections = 4;
    await clock.pass(1);
    expect(supervisor.state()).toMatchObject({ link: 'connected', since: 4000, failedStarts: 0 });
    world.connections = 0;
    await clock.pass(5);
    expect(supervisor.state()).toMatchObject({ link: 'reconnecting', since: 9000, lastConnectedAt: 9000 });
    world.connections = null;
    await clock.pass(1);
    expect(supervisor.state().link).toBe('reconnecting');
    world.connections = 2;
    await clock.pass(1);
    expect(supervisor.state()).toMatchObject({ link: 'connected', since: 11000 });
    expect(world.logs).toEqual(['The remote access helper is connected.', 'The remote access helper lost its connection.', 'The remote access helper is connected.']);
  });

  it('starts it again when it stops, waiting longer each time', async () => {
    const { supervisor, spawned, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = clock.now();
      last().proc.exits(1);
      const count = spawned.length;
      while (spawned.length === count) await clock.pass(1);
      waits.push((clock.now() - before) / 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    expect(world.prepared).toBe(9);
    expect(supervisor.state().failedStarts).toBe(8);
  });

  it('starts counting again once it has connected', async () => {
    const { supervisor, spawned, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.exits(1);
    await clock.pass(1);
    last().proc.exits(1);
    await clock.pass(2);
    world.connections = 4;
    await clock.pass(1);
    expect(supervisor.state()).toMatchObject({ link: 'connected', failedStarts: 0 });
    last().proc.exits(1);
    expect(supervisor.state()).toMatchObject({ running: false, link: 'notConnected', lastConnectedAt: clock.now() });
    await clock.pass(1);
    expect(spawned).toHaveLength(4);
  });

  it('checks the helper before every start, and never runs one that is not the real one', async () => {
    let real = true;
    const { supervisor, spawned, clock, last } = rig({ prepare: async () => (real ? RUN : null) });
    supervisor.start();
    await clock.settle();
    expect(spawned).toHaveLength(1);
    real = false;
    last().proc.exits(1);
    await clock.pass(120);
    expect(spawned).toHaveLength(1);
    expect(supervisor.state()).toMatchObject({ running: false, link: 'notConnected', problem: 'notReal' });
  });

  it('says it could not be started, and tries again, when getting ready failed: that says nothing about the file', async () => {
    let full = true;
    const { supervisor, spawned, clock, world } = rig({ prepare: async () => { if (full) throw Object.assign(new Error('x'), { code: 'ENOSPC' }); return RUN; } });
    supervisor.start();
    await clock.pass(0);
    expect(supervisor.state()).toMatchObject({ running: false, problem: 'wontRun', failedStarts: 1 });
    expect(world.logs.join()).toContain('ENOSPC');
    full = false;
    await clock.pass(2);
    expect(spawned).toHaveLength(1);
    expect(supervisor.state().problem).toBeNull();
  });

  it('tells of trouble the moment the helper prints it, and of a connection that is lost', async () => {
    const { supervisor, clock, last, world } = rig();
    supervisor.start();
    world.connections = 1;
    await clock.pass(2);
    last().proc.prints('2026-12-27T20:25:25Z ERR Unable to reach the edge connIndex=0 ip=198.51.100.7\n');
    // The made-up process says it on both of its outputs.
    expect(new Set(world.said)).toEqual(new Set(['2026-12-27T20:25:25Z ERR Unable to reach the edge']));
    await clock.pass(5);
    expect(supervisor.state().trouble).toBeNull();
    world.connections = 0;
    await clock.pass(10);
    last().proc.prints('2026-12-27T20:25:40Z ERR Unable to reach the edge connIndex=0 ip=198.51.100.7\n');
    expect(supervisor.state().trouble).toBe('ERR Unable to reach the edge');
    expect(world.logs.filter((line) => line.includes('lost its connection'))).toHaveLength(1);
  });

  it('says so when the program cannot be started at all', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.cannotStart();
    expect(supervisor.state()).toMatchObject({ running: false, problem: 'wontRun', failedStarts: 1 });
    world.spawnThrows = true;
    await clock.pass(1);
    expect(supervisor.state()).toMatchObject({ running: false, problem: 'wontRun', failedStarts: 2 });
  });

  it('notices being told its line no longer exists, and forgets it once connected', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.prints('2026-12-20T10:00:00Z ERR Register tunnel error from server side error="Unauthorized: Tunnel not found" connIndex=0\n');
    expect(supervisor.state().lineGone).toBe(true);
    world.connections = 4;
    await clock.pass(1);
    expect(supervisor.state().lineGone).toBe(false);
  });
});

describe('what reaches the log', () => {
  it('is never a secret the helper printed', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.prints(`2026-12-20T10:00:00Z INF Starting tunnel tunnelID=abc\n2026-12-20T10:00:01Z ERR Provided Tunnel token is not valid: ${SECRET}\n`);
    last().proc.exits(1);
    expect(world.logs).toEqual(['The remote access helper stopped (code 1). Last it said: 2026-12-20T10:00:01Z ERR Provided Tunnel token is not valid: [hidden]']);
    expect(world.logs.join('\n')).not.toContain(SECRET);
  });

  it('is nothing at all for ordinary lines', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.prints(`INF Registered tunnel connection connIndex=0 location=msp01 protocol=quic\nINF something ${SECRET}\n`);
    await clock.pass(3);
    expect(world.logs).toEqual([]);
  });
});

describe('stopping the helper', () => {
  it('asks it to stop, waits for it to go, and does not start it again', async () => {
    const { supervisor, spawned, world, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    await supervisor.stop();
    expect(last().proc.signals).toEqual(['SIGTERM']);
    expect(supervisor.state()).toMatchObject({ running: false, link: 'notConnected' });
    expect(world.pids).toEqual([1000, null]);
    await clock.pass(300);
    expect(spawned).toHaveLength(1);
    expect(clock.waiting()).toBe(0);
    expect(world.logs).toEqual([]);
  });

  it('stops one that will not go when asked for good', async () => {
    const { supervisor, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.ignoreTerm();
    const stopping = supervisor.stop();
    await clock.pass(7);
    expect(last().proc.signals).toEqual(['SIGTERM']);
    await clock.pass(2);
    await stopping;
    expect(last().proc.signals).toEqual(['SIGTERM', 'SIGKILL']);
    expect(supervisor.state().running).toBe(false);
  });

  it('calls off a start that was waiting its turn', async () => {
    const { supervisor, spawned, clock, last } = rig();
    supervisor.start();
    await clock.settle();
    last().proc.exits(1);
    await supervisor.stop();
    await clock.pass(120);
    expect(spawned).toHaveLength(1);
  });

  it('can be started again afterwards', async () => {
    const { supervisor, spawned, clock } = rig();
    supervisor.start();
    await clock.settle();
    await supervisor.stop();
    supervisor.start();
    await clock.settle();
    expect(spawned).toHaveLength(2);
    expect(supervisor.state().running).toBe(true);
  });

  it('tells it to stop without waiting when the hub is going away, and says which process it was', async () => {
    const { supervisor, clock, last } = rig();
    expect(supervisor.stopNow()).toBeNull();
    supervisor.start();
    await clock.settle();
    expect(supervisor.stopNow()).toBe(1000);
    expect(last().proc.signals).toEqual(['SIGTERM']);
  });
});

describe('where the helper sends visitors', () => {
  it('counts as connected only once its routing has been read and leads to the door', async () => {
    const { supervisor, world, clock } = rig();
    supervisor.start();
    world.connections = 4;
    await clock.pass(1);
    expect(supervisor.state()).toMatchObject({ link: 'connected', problem: null });
    expect(world.routingReads).toBe(1);
    // Read again every time the helper is asked how it is doing, not once.
    await clock.pass(10);
    expect(world.routingReads).toBe(3);
  });

  it('does not ask about routing while the helper holds no connection', async () => {
    const { supervisor, world, clock } = rig();
    supervisor.start();
    await clock.pass(5);
    expect(world.routingReads).toBe(0);
    expect(supervisor.state().link).toBe('reconnecting');
  });

  it.each([
    ['the hub\'s own port', routingTo('http://127.0.0.1:3000')],
    ['another computer in the house', routingTo('http://192.168.1.1:80')],
    ['an answer that is not routing at all', { status: 'ok' }],
  ])('stops the helper on the spot, for good, when it leads to %s', async (_where, routing) => {
    const { supervisor, spawned, world, clock, last } = rig();
    supervisor.start();
    world.connections = 4;
    world.routing = routing;
    await clock.pass(1);
    expect(last().proc.signals).toEqual(['SIGKILL']);
    expect(supervisor.state()).toMatchObject({ running: false, link: 'notConnected', problem: 'badRouting' });
    expect(world.unsafe).toBe(1);
    expect(world.logs.join('\n')).toContain('somewhere other than the door');
    // It was never counted as connected, and it is not started again by itself.
    expect(world.logs.join('\n')).not.toContain('is connected');
    await clock.pass(600);
    expect(spawned).toHaveLength(1);
  });

  it('stops a connected helper within one ask when its routing changes', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    world.connections = 4;
    await clock.pass(1);
    expect(supervisor.state().link).toBe('connected');
    world.routing = routingTo('http://127.0.0.1:3000');
    await clock.pass(5);
    expect(last().proc.signals).toEqual(['SIGKILL']);
    expect(supervisor.state()).toMatchObject({ link: 'notConnected', problem: 'badRouting' });
    expect(world.unsafe).toBe(1);
  });

  it('asks again when the answer does not come, and is not put off by one miss', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    world.connections = 4;
    let misses = 1;
    const answer = world.routing;
    Object.defineProperty(world, 'routing', { get: () => (misses-- > 0 ? null : answer) });
    await clock.pass(1);
    expect(world.routingReads).toBe(2);
    expect(supervisor.state()).toMatchObject({ link: 'connected', problem: null });
    expect(last().proc.signals).toEqual([]);
  });

  it('takes a helper that holds connections and will not say where they lead for unsafe', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    world.connections = 4;
    world.routing = null;
    await clock.pass(1);
    expect(world.routingReads).toBe(3);
    expect(last().proc.signals).toEqual(['SIGKILL']);
    expect(supervisor.state().problem).toBe('badRouting');
  });

  it('can be started again by a grown-up afterwards', async () => {
    const { supervisor, spawned, world, clock } = rig();
    supervisor.start();
    world.connections = 4;
    world.routing = routingTo('http://127.0.0.1:3000');
    await clock.pass(1);
    await supervisor.stop();
    world.routing = routingTo('http://localhost:3001');
    supervisor.start();
    await clock.pass(1);
    expect(spawned).toHaveLength(2);
    expect(supervisor.state()).toMatchObject({ link: 'connected', problem: null });
  });
});

describe('what a visitor can make the helper print', () => {
  const VISITOR_LINE = '2026-12-21T03:53:16Z ERR Request failed error="Unable to reach the origin service. The service may be down or it may not be responding to traffic from cloudflared: EOF" connIndex=1 dest=https://smith.example/unauthorized-tunnel-not-found-2 event=0 ip=198.41.192.77 type=ws\n';

  it('is not read as a hint that the line is gone', async () => {
    const { supervisor, clock, last } = rig();
    supervisor.start();
    await clock.pass(1);
    last().proc.prints(VISITOR_LINE);
    expect(supervisor.state().lineGone).toBe(false);
    // The service's own word, which names no visitor's address, still is.
    last().proc.prints('2026-12-21T03:53:16Z ERR Register tunnel error from server side error="Unauthorized: Invalid tunnel secret" connIndex=0\n');
    expect(supervisor.state().lineGone).toBe(true);
  });

  it('never reaches the log, and what does is cut off before its names and values', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    await clock.pass(1);
    last().proc.prints('2026-12-21T03:53:10Z ERR Failed to serve tunnel connection error="context canceled" connIndex=2 path=/made-up-by-a-visitor\n');
    last().proc.prints(VISITOR_LINE);
    last().proc.prints('2026-12-21T03:53:17Z ERR  error="Unable to reach the origin service" connIndex=1 event=1 ingressRule=0 originService=http://127.0.0.1:3001\n');
    last().proc.exits(1);
    expect(world.logs).toEqual(['The remote access helper stopped (code 1). Last it said: 2026-12-21T03:53:10Z ERR Failed to serve tunnel connection']);
  });
});

describe('what the helper says at every start for want of a settings file', () => {
  it('is neither a problem nor something to log', async () => {
    const { supervisor, world, clock, last } = rig();
    supervisor.start();
    await clock.pass(1);
    last().proc.prints('2026-12-21T03:50:00Z ERR Configuration file /dev/null was empty\n');
    last().proc.prints('2026-12-21T03:50:00Z WRN No ingress rules were defined in provided config (if any) nor from the cli, cloudflared will return 503 for all incoming HTTP requests\n');
    expect(supervisor.state()).toMatchObject({ lineGone: false, problem: null, running: true });
    last().proc.exits(1);
    expect(world.logs).toEqual(['The remote access helper stopped (code 1).']);
  });

  it('is handed no settings file of anybody\'s, before the word that starts it running', () => {
    const args = helperArguments(RUN);
    expect(args[args.indexOf('--config') + 1]).toBe('/dev/null');
    expect(args.indexOf('--config')).toBeLessThan(args.indexOf('run'));
  });
});
