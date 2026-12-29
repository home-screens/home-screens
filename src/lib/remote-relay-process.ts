/**
 * Keeps this hub connected to the service's relays: one helper (`frpc`) for
 * each relay that is listed, so a visit gets through while any one of them
 * is well.
 *
 * The list is a name that is looked up every minute. A relay that joins it
 * is connected to, and one that has left it is let go of a while later, as
 * visitors who still remember it may be on their way. A list that cannot be
 * looked up changes nothing.
 *
 * Each line is run by the same supervisor as the other helper
 * (`remote-helper-process.ts`), and to the rest of the hub all of them
 * together look like one helper: connected while any of them is.
 *
 * A new certificate is taken up by each line as it runs, and visits that are
 * open stay open. A new pass, or a certificate a line did not take, is taken
 * up by starting each line again, one after the other. A line that worked and
 * does not come back holds up the others that work, and a new pass nobody has
 * taken yet is given back for the old one: relays that refuse it must not
 * cost a hub its working lines.
 *
 * Everything outside is handed in, so the tests turn the clock by hand.
 */

import type { HelperProgram, HelperState, HelperSupervisor } from './remote-helper-process';
import type { Renewed } from './remote-relay-upkeep';
import { RELAY_SAYS_GONE } from './remote-relay-settings';

export const RELAY_PROGRAM: HelperProgram = {
  name: 'relay helper',
  arguments: (run) => ['-c', run.secretFile],
  lineGone: RELAY_SAYS_GONE,
  // Not the ones about a single visit that was broken off: there can be thousands, and they say nothing about the line.
  trouble: /^(?!.*\bhttp: proxy error\b).*\[[WE]\]\s+\S/,
  // The hub writes its settings, so where it sends visitors is not up to anybody else.
  routed: false,
};

/** How often the list is looked up: at a walk, and quickly while there is nobody to connect to. */
const LOOK_UP_MS = 60_000;
const LOOK_UP_SOON_MS = 5_000;
/** Each line is a program of its own, so whoever answers for the list does not decide how many there are. */
export const MAX_RELAY_LINES = 6;
/** A relay off the list is let go of after this long, and one that worked is remembered as working for as long. */
const LET_GO_AFTER_MS = 15 * 60_000;
/** How long one line gets to come back before the next is started again. */
const BACK_WITHIN_MS = 30_000;
const LOOK_MS = 500;

export interface RelayLinesDeps {
  now(): number;
  later(ms: number, run: () => Promise<void>): () => void;
  /** The relays listed now. Rejects when nobody could say. */
  relays(): Promise<string[]>;
  /** The line to one relay, not yet started. */
  line(relay: string): RelayLine;
  /**
   * Sees to a pass or certificate that is running out, a pass every relay
   * has `refused`, and a relay among `relays`, the ones there is a line to,
   * that the hub holds no pass for. Answers when there is something new for
   * the lines to take up.
   */
  upkeep(refused: boolean, relays: string[]): Promise<Renewed | null>;
}

/** The supervisor of one line, which can also have the helper read its certificate again without stopping. */
export interface RelayLine extends HelperSupervisor {
  /** False, or a failure, when the helper did not take it. */
  takeCertificate(): Promise<boolean>;
}

interface Line {
  supervisor: RelayLine;
  offListSince: number | null;
  /** It still runs on the pass or certificate from before. */
  outdated: boolean;
}

const isConnected = (line: Line) => line.supervisor.state().link === 'connected';

export interface RelayLines extends Omit<HelperSupervisor, 'stopNow'> {
  /** Tells every helper to stop without waiting. Answers their process ids. */
  stopNow(): number[];
  /** How each line is doing, and since when its relay has been off the list. */
  each(): Array<HelperState & { relay: string; leftTheListAt: number | null }>;
}

export function createRelayLines(deps: RelayLinesDeps): RelayLines {
  const lines = new Map<string, Line>();
  let run = 0;
  let wanted = false;
  let cancel: (() => void) | null = null;
  let tending = false;
  let since = deps.now();
  let link: HelperState['link'] = 'notConnected';
  let lastConnectedAt: number | null = null;
  /** Goes back to the old pass. Only there until a relay has taken the new one. */
  let takeBack: Renewed['takeBack'] = null;
  /** A line that worked, was started again with something new, and had not come back when last looked at. */
  let missing: Line | null = null;

  const wait = (ms: number) => new Promise<void>((resolve) => { deps.later(ms, async () => resolve()); });

  /** Whether it was connected a short while ago. */
  function worked(line: Line): boolean {
    const { lastConnectedAt: last } = line.supervisor.state();
    return last !== null && deps.now() - last < LET_GO_AFTER_MS;
  }

  async function lookUp(): Promise<void> {
    const mine = run;
    const live = () => wanted && mine === run;
    const listed = await deps.relays().catch(() => null);
    if (!live()) return;
    if (listed) {
      for (const relay of listed) {
        const line = lines.get(relay);
        if (line) line.offListSince = null;
      }
      const reached = listed.some((relay) => lines.has(relay) && isConnected(lines.get(relay)!));
      // The list can be wrong. The last way in is only let go of once a relay on the list has taken over, and an interruption does not change that.
      const lastWayIn = (line: Line) => !reached && (isConnected(line) || worked(line));
      const letGo = (relay: string, line: Line) => {
        lines.delete(relay);
        void line.supervisor.stop();
      };
      for (const [relay, line] of lines) {
        if (listed.includes(relay)) continue;
        line.offListSince ??= deps.now();
        if (deps.now() - line.offListSince >= LET_GO_AFTER_MS && !lastWayIn(line)) letGo(relay, line);
      }
      for (const relay of listed) {
        if (lines.has(relay)) continue;
        if (lines.size >= MAX_RELAY_LINES) {
          // One that is off the list and does not work makes room at once.
          const spare = [...lines].find(([, line]) => line.offListSince !== null && !isConnected(line) && !lastWayIn(line));
          if (!spare) break;
          letGo(...spare);
        }
        const supervisor = deps.line(relay);
        lines.set(relay, { supervisor, offListSince: null, outdated: false });
        supervisor.start();
      }
    }
    void tend(live);
    cancel = deps.later(lines.size > 0 ? LOOK_UP_MS : LOOK_UP_SOON_MS, lookUp);
  }

  async function startAgain(line: Line, held: () => boolean): Promise<void> {
    await line.supervisor.stop();
    if (!held()) return;
    line.outdated = false;
    line.supervisor.start();
  }

  /** Beside the list, not in its way: a certificate can take minutes to come. */
  async function tend(live: () => boolean): Promise<void> {
    if (tending) return;
    tending = true;
    try {
      const states = [...lines.values()].map(({ supervisor }) => supervisor.state());
      const renewed = await deps.upkeep(states.length > 0 && states.every((one) => one.lineGone), [...lines.keys()]);
      if (!live()) return;
      if (renewed?.what === 'certificate') {
        // One that is to start again anyway takes it up then.
        await Promise.all([...lines.values()].filter((line) => !line.outdated).map(async (line) => {
          line.outdated = !isConnected(line) || !(await line.supervisor.takeCertificate().catch(() => false));
        }));
      } else if (renewed) {
        takeBack = renewed.takeBack;
        for (const line of lines.values()) line.outdated = true;
      }
      for (const [relay, line] of [...lines]) {
        // Let go of, or all of them turned off, meanwhile: it must not be started again.
        const held = () => live() && lines.get(relay) === line;
        if (!held() || !line.outdated) continue;
        const working = isConnected(line);
        // Held up until that one is back or let go of. The rest is done at a later look.
        if (working && missing && [...lines.values()].includes(missing) && !isConnected(missing)) continue;
        await startAgain(line, held);
        const until = deps.now() + BACK_WITHIN_MS;
        while (held() && !isConnected(line) && deps.now() < until) await wait(LOOK_MS);
        if (!held()) continue;
        if (isConnected(line)) {
          takeBack = null;
        } else if (working) {
          missing = line;
          if (!takeBack) continue;
          await takeBack();
          takeBack = null;
          for (const each of lines.values()) each.outdated = false;
          await startAgain(line, held);
        }
      }
    } catch {
      // Tried again at the next look.
    } finally {
      tending = false;
    }
  }

  function state(): HelperState {
    const states = [...lines.values()].map(({ supervisor }) => supervisor.state());
    const some = (test: (one: HelperState) => boolean) => states.some(test);
    const every = (test: (one: HelperState) => boolean) => states.length > 0 && states.every(test);
    const now: HelperState['link'] = some((one) => one.link === 'connected') ? 'connected' : wanted ? 'reconnecting' : 'notConnected';
    if (now !== link) {
      if (link === 'connected') lastConnectedAt = deps.now();
      link = now;
      since = deps.now();
    }
    return {
      running: some((one) => one.running),
      link,
      since,
      lastConnectedAt,
      // One relay that says so is not enough while another may still answer.
      lineGone: link === 'reconnecting' && every((one) => one.lineGone),
      problem: link === 'connected' ? null : some((one) => one.problem === 'notReal') ? 'notReal' : every((one) => one.problem === 'wontRun') ? 'wontRun' : null,
      failedStarts: link === 'connected' || states.length === 0 ? 0 : Math.min(...states.map((one) => one.failedStarts)),
      trouble: link === 'connected' ? null : [...new Set(states.flatMap((one) => one.trouble ?? []))].join('; ') || null,
    };
  }

  return {
    start() {
      if (wanted) return;
      wanted = true;
      run += 1;
      takeBack = null;
      missing = null;
      state();
      void lookUp();
    },
    async stop() {
      wanted = false;
      run += 1;
      cancel?.();
      cancel = null;
      const going = [...lines.values()];
      lines.clear();
      await Promise.all(going.map(({ supervisor }) => supervisor.stop()));
      state();
    },
    stopNow() {
      wanted = false;
      run += 1;
      cancel?.();
      return [...lines.values()].flatMap(({ supervisor }) => supervisor.stopNow() ?? []);
    },
    each: () => [...lines].map(([relay, { supervisor, offListSince }]) => ({ relay, leftTheListAt: offListSince, ...supervisor.state() })),
    state,
    // Its settings are the hub's own, so there is never anything unsafe to tell of.
    whenUnsafe() {},
  };
}
