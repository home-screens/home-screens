/**
 * Keeps the remote access helper running while remote access is on: starts
 * it, reads how it is doing, starts it again when it stops, and stops it
 * when asked.
 *
 * The helper is a child of the hub and nothing more: no root, no service of
 * its own. Its secret reaches it as the path of a file only the hub can
 * read. Its command line and environment hold nothing secret, and nothing
 * it prints is logged until it has been through `scrubHelperLine`.
 *
 * How it is doing comes from the helper's own answers on the hub itself
 * (`/ready`: how many connections it holds; `/config`: where it sends
 * visitors), not from reading its words. Its words are read for one thing,
 * and only as a hint: that its line may no longer exist. Some of what it
 * prints repeats what a visitor asked for, so nothing is decided on its
 * words alone and those lines are neither read nor logged.
 *
 * The helper takes its routing from the service. The hub reads that routing
 * each time it asks how the helper is doing, and a helper told to send
 * visitors anywhere but this hub's door is stopped on the spot and not
 * started again. Between two asks the hub does not know, so a change is
 * caught within one ask (a second while connecting, five once connected),
 * not before the first visitor it lets through.
 *
 * The status port is picked free a moment before the helper is started on
 * it, and nothing proves the program answering there is the helper. It is
 * for status only: no secret is ever sent to it, and an answer about routing
 * that cannot be read counts as not safe.
 *
 * Everything outside is handed in, so the tests run it with a made-up
 * process and a clock they turn by hand.
 */

import { helperWords } from './remote-access-history';
import { routingIsSafe } from './remote-helper-routing';

export interface HelperStream { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown }

export interface HelperChild {
  pid?: number;
  stdout: HelperStream | null;
  stderr: HelperStream | null;
  on(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal: 'SIGTERM' | 'SIGKILL'): boolean;
}

export interface HelperSpawnOptions {
  cwd: string;
  env: Record<string, string>;
  stdio: ['ignore', 'pipe', 'pipe'];
}

export type HelperSpawn = (command: string, args: string[], options: HelperSpawnOptions) => HelperChild;

/** What differs from one helper program to another. Everything else about keeping it running is the same. */
export interface HelperProgram {
  /** For the hub's log. */
  name: string;
  arguments(run: Pick<HelperRun, 'secretFile' | 'statusPort'>): string[];
  /** Its words for "this line no longer exists". A hint only. */
  lineGone: RegExp;
  /** A line of its output that tells of trouble, for the hub's log. */
  trouble: RegExp;
  /** It takes its routing from the service, so that is read and checked. One whose settings the hub writes has none to read. */
  routed: boolean;
}

/** One start of the helper: the program, checked just now, and what it is handed. */
export interface HelperRun {
  /** The helper itself. */
  path: string;
  /** The file holding its secret. */
  secretFile: string;
  /** The port, on the hub itself only, where the helper answers how it is doing. */
  statusPort: number;
  /** A folder of the hub's own for the helper to call home, so it never reads settings somebody left elsewhere. */
  home: string;
  /** The port of the hub's door for outside, the one place the helper may send visitors. Null when no door is open. */
  doorPort: number | null;
}

/**
 * What the helper is started with. `--no-autoupdate` keeps it from ever
 * replacing itself: a newer helper comes with a newer Home Screens. The
 * secret is named by file (`--token-file`), never by value. Its status
 * listener is bound to the hub itself. `--config /dev/null` keeps it from
 * reading a settings file somebody left on this computer.
 */
export function helperArguments(run: Pick<HelperRun, 'secretFile' | 'statusPort'>): string[] {
  return [
    'tunnel',
    '--no-autoupdate',
    '--config', '/dev/null',
    '--metrics', `127.0.0.1:${run.statusPort}`,
    '--loglevel', 'info',
    '--grace-period', `${HELPER_GRACE_SECONDS}s`,
    'run',
    '--token-file', run.secretFile,
  ];
}

/** What the helper's environment holds: where programs are and where home is. Nothing of the hub's own. */
export function helperEnvironment(run: Pick<HelperRun, 'home'>, path: string | undefined): Record<string, string> {
  return { PATH: path || '/usr/local/bin:/usr/bin:/bin', HOME: run.home, NO_AUTOUPDATE: 'true' };
}

/** How long the helper gives requests part way through to finish once it is told to stop. */
const HELPER_GRACE_SECONDS = 3;
/** How long the hub waits for the helper to stop by itself before stopping it for good. */
export const HELPER_STOP_MS = 8_000;
/** The waits between one start and the next when the helper keeps stopping, in seconds. */
const RESTART_SECONDS = [1, 2, 4, 8, 16, 32, 60];
/** How often the helper is asked how it is doing: quickly until it connects, then at a walk. */
const ASK_STARTING_MS = 1_000;
const ASK_CONNECTED_MS = 5_000;

const SECRET_LOOKING = /eyJ[A-Za-z0-9+/_=-]{8,}|[A-Za-z0-9+/_=-]{32,}/g;
const COLOUR_CODES = /\u001b\[[0-9;]*m/g;

/**
 * One line of the helper's output made safe to log: anything long enough to
 * be a secret is taken out, whatever it is, and the line is cut short.
 */
export function scrubHelperLine(line: string): string {
  return line.replace(COLOUR_CODES, '').replace(SECRET_LOOKING, '[hidden]').trim().slice(0, 300);
}

/**
 * A line of the helper's output as far as its first `name=value`: the words
 * it chose itself, without the parts that repeat what a visitor asked for.
 */
function messageOnly(line: string): string {
  return line.replace(/\s+[A-Za-z][A-Za-z0-9_.-]*=.*$/, '');
}

/** The service's own words for "this line no longer exists". The helper prints them and keeps trying for ever. */
const LINE_GONE = /unauthorized|tunnel not found|invalid tunnel secret/i;
/** Cloudflare's helper, for a tunnel there. */
const CLOUDFLARED: HelperProgram = { name: 'helper', arguments: helperArguments, lineGone: LINE_GONE, trouble: /\b(ERR|WRN)\s+\S/, routed: true };
/** A line about one visitor's request. It carries the address they asked for, which they chose. */
const ABOUT_A_VISITOR = /\bdest=/;
/** What the helper says at every start because it is handed no settings file. Expected, not a problem. */
const NO_SETTINGS_FILE = /Configuration file \/dev\/null was empty|No ingress rules were defined in provided config/;
/** How many times in a row the helper's routing may fail to be read before that counts as not safe. */
const ROUTING_READS = 3;

export type HelperLink =
  /** Holding at least one connection. */
  | 'connected'
  /** Running, and trying to connect. */
  | 'reconnecting'
  /** Not running. */
  | 'notConnected';

export interface HelperState {
  running: boolean;
  link: HelperLink;
  /** When `link` became what it is. */
  since: number;
  /** When it last held a connection, or null when it has not since the hub started. */
  lastConnectedAt: number | null;
  /** The helper's words hint that its line no longer exists. A hint only: the service is the one that knows. */
  lineGone: boolean;
  /**
   * Why it is not running although it was asked to: the file is not the real
   * helper, it will not start, or it was told to send visitors somewhere
   * other than this hub's door and was stopped for it.
   */
  problem: 'notReal' | 'wontRun' | 'badRouting' | null;
  /** Starts in a row that ended without ever connecting. */
  failedStarts: number;
  /** The last trouble it told of since it was last connected, in its own words. */
  trouble: string | null;
}

export interface HelperSupervisorDeps {
  /** Cloudflare's helper when left out. */
  program?: HelperProgram;
  spawn: HelperSpawn;
  now(): number;
  later(ms: number, run: () => Promise<void>): () => void;
  /** Called before every start. Answers what to run, checked just now, or null when the file is not the real helper. */
  prepare(): Promise<HelperRun | null>;
  /** How many connections the helper on this port holds, or null when it did not answer. */
  ready(statusPort: number): Promise<number | null>;
  /** Where the helper on this port is sending visitors, as it answers itself. Rejects when it cannot be read. */
  routing(statusPort: number): Promise<unknown>;
  /** The hub's own `PATH`. */
  path?: string;
  /** A line for the hub's log, already made safe. */
  log(line: string): void;
  /** Told each line of trouble the helper prints, already made safe. One that never stops tells of it nowhere else. */
  said?(line: string): void;
  /** Told the process id of each helper started, and null when it has stopped. */
  started?(pid: number | null): void;
}

export interface HelperSupervisor {
  /** Starts the helper and keeps it running. Does nothing when it is already wanted. */
  start(): void;
  /** Stops the helper and waits until it has gone. */
  stop(): Promise<void>;
  /** Tells the helper to stop without waiting, for a hub that is going away this instant. Answers its process id. */
  stopNow(): number | null;
  state(): HelperState;
  /** Called the moment a helper is stopped for where it was told to send visitors. */
  whenUnsafe(listener: () => void): void;
}

export function createHelperSupervisor(deps: HelperSupervisorDeps): HelperSupervisor {
  const program = deps.program ?? CLOUDFLARED;
  let wanted = false;
  let child: HelperChild | null = null;
  let gone: Promise<void> | null = null;
  let cancelTimer: (() => void) | null = null;
  let statusPort = 0;
  let doorPort: number | null = null;
  const unsafeListeners: Array<() => void> = [];
  /** Each start has a number, so an answer about an older one is dropped. */
  let generation = 0;
  let connectedThisRun = false;
  let lastLine = '';
  const state: HelperState = {
    running: false, link: 'notConnected', since: deps.now(), lastConnectedAt: null, lineGone: false, problem: null, failedStarts: 0, trouble: null,
  };

  function setLink(link: HelperLink): void {
    if (state.link === link) return;
    if (state.link === 'connected') state.lastConnectedAt = deps.now();
    state.link = link;
    state.since = deps.now();
  }

  function clearTimer(): void {
    cancelTimer?.();
    cancelTimer = null;
  }

  function read(chunk: Buffer | string): void {
    for (const raw of String(chunk).split('\n')) {
      if (!raw.trim() || ABOUT_A_VISITOR.test(raw) || NO_SETTINGS_FILE.test(raw)) continue;
      if (program.lineGone.test(raw)) state.lineGone = true;
      if (!program.trouble.test(raw.replace(COLOUR_CODES, ''))) continue;
      const said = scrubHelperLine(messageOnly(raw.replace(COLOUR_CODES, '')));
      // A line that is only names and values has no words of the helper's own to keep.
      if (!program.trouble.test(said)) continue;
      lastLine = said;
      state.trouble = helperWords(said);
      deps.said?.(said);
    }
  }

  /** Whether the helper is sending visitors only to this hub's door. Null when a newer start has taken over meanwhile. */
  async function routingSafe(mine: number): Promise<boolean | null> {
    for (let read = 0; read < ROUTING_READS; read++) {
      let answer: unknown;
      try {
        answer = await deps.routing(statusPort);
      } catch {
        if (mine !== generation || !child) return null;
        continue;
      }
      if (mine !== generation || !child) return null;
      return routingIsSafe(answer, doorPort);
    }
    // It holds connections and will not say where they lead.
    return false;
  }

  /** Stopped this instant, with no time to finish anything, and never started again by itself. */
  function stopForRouting(): void {
    wanted = false;
    clearTimer();
    state.problem = 'badRouting';
    child?.kill('SIGKILL');
    deps.log('The remote access helper was told to send visitors somewhere other than the door for outside. It was stopped.');
    for (const listener of unsafeListeners) listener();
  }

  function askLater(mine: number, ms: number): void {
    clearTimer();
    cancelTimer = deps.later(ms, async () => {
      if (mine !== generation || !child) return;
      const connections = await deps.ready(statusPort).catch(() => null);
      if (mine !== generation || !child) return;
      if (connections !== null && connections > 0) {
        const safe = program.routed ? await routingSafe(mine) : true;
        if (safe === null) return;
        if (!safe) return stopForRouting();
        if (state.link !== 'connected') deps.log(`The remote access ${program.name} is connected.`);
        connectedThisRun = true;
        state.failedStarts = 0;
        state.lineGone = false;
        state.trouble = null;
        setLink('connected');
      } else {
        if (state.link === 'connected') deps.log(`The remote access ${program.name} lost its connection.`);
        setLink('reconnecting');
      }
      askLater(mine, state.link === 'connected' ? ASK_CONNECTED_MS : ASK_STARTING_MS);
    });
  }

  function restartLater(): void {
    const seconds = RESTART_SECONDS[Math.min(state.failedStarts, RESTART_SECONDS.length) - 1] ?? RESTART_SECONDS[0];
    clearTimer();
    cancelTimer = deps.later(seconds * 1000, launch);
  }

  async function launch(): Promise<void> {
    if (!wanted || child) return;
    const mine = ++generation;
    let run: HelperRun | null;
    try {
      run = await deps.prepare();
    } catch (error) {
      if (!wanted || mine !== generation) return;
      // A full disk or no free port says nothing about the file. It may pass, so it is tried again.
      state.failedStarts += 1;
      state.problem = 'wontRun';
      deps.log(`The remote access ${program.name} could not be made ready to start (${scrubHelperLine(String((error as NodeJS.ErrnoException)?.code ?? error))}).`);
      restartLater();
      return;
    }
    if (!wanted || mine !== generation) return;
    if (!run) {
      // Not the real helper. It is never started, and never tried again by itself.
      wanted = false;
      state.problem = 'notReal';
      state.running = false;
      setLink('notConnected');
      return;
    }
    statusPort = run.statusPort;
    doorPort = run.doorPort;
    connectedThisRun = false;
    lastLine = '';
    let started: HelperChild;
    try {
      started = deps.spawn(run.path, program.arguments(run), { cwd: run.home, env: helperEnvironment(run, deps.path), stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      ended(mine, null, null, true);
      return;
    }
    child = started;
    state.running = true;
    state.problem = null;
    setLink('reconnecting');
    deps.started?.(started.pid ?? null);
    let over = false;
    gone = new Promise<void>((resolve) => {
      const finish = (code: number | null, signal: string | null, failedToStart: boolean) => {
        if (over) return;
        over = true;
        resolve();
        ended(mine, code, signal, failedToStart);
      };
      started.on('exit', (code, signal) => finish(code, signal, false));
      // The program could not be started at all (missing, or not allowed to run).
      started.on('error', () => finish(null, null, true));
    });
    started.stdout?.on('data', read);
    started.stderr?.on('data', read);
    askLater(mine, ASK_STARTING_MS);
  }

  function ended(mine: number, code: number | null, signal: string | null, failedToStart: boolean): void {
    if (mine !== generation) return;
    child = null;
    gone = null;
    clearTimer();
    state.running = false;
    setLink('notConnected');
    deps.started?.(null);
    if (!wanted) return;
    if (!connectedThisRun) state.failedStarts += 1;
    if (failedToStart) state.problem = 'wontRun';
    deps.log(`The remote access ${program.name} stopped (${failedToStart ? 'it could not be started' : signal ?? `code ${code ?? 'unknown'}`}).${lastLine ? ` Last it said: ${lastLine}` : ''}`);
    restartLater();
  }

  return {
    start() {
      if (wanted) return;
      wanted = true;
      state.problem = null;
      state.lineGone = false;
      state.failedStarts = 0;
      void launch();
    },

    async stop() {
      wanted = false;
      clearTimer();
      const running = child;
      const leaving = gone;
      if (!running || !leaving) {
        generation += 1;
        state.running = false;
        setLink('notConnected');
        return;
      }
      running.kill('SIGTERM');
      // One that will not go when asked is stopped for good.
      const cancelKill = deps.later(HELPER_STOP_MS, async () => { running.kill('SIGKILL'); });
      await leaving;
      cancelKill();
    },

    stopNow() {
      wanted = false;
      clearTimer();
      const pid = child?.pid ?? null;
      child?.kill('SIGTERM');
      return pid;
    },

    state: () => ({ ...state }),

    whenUnsafe(listener) {
      unsafeListeners.push(listener);
    },
  };
}
