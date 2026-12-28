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
 * A new pass or certificate is taken up by starting each line again, one
 * after the other, waiting for each to be back before the next.
 *
 * Everything outside is handed in, so the tests turn the clock by hand.
 */

import type { HelperProgram, HelperState, HelperSupervisor } from './remote-helper-process';
import { RELAY_SAYS_GONE } from './remote-relay-settings';

export const RELAY_PROGRAM: HelperProgram = {
  name: 'relay helper',
  arguments: (run) => ['-c', run.secretFile],
  lineGone: RELAY_SAYS_GONE,
  trouble: /\[[WE]\]\s+\S/,
  // The hub writes its settings, so where it sends visitors is not up to anybody else.
  routed: false,
};

/** How often the list is looked up: at a walk, and quickly while there is nobody to connect to. */
const LOOK_UP_MS = 60_000;
const LOOK_UP_SOON_MS = 5_000;
/** A relay off the list is let go of after this long. */
const LET_GO_AFTER_MS = 15 * 60_000;
/** How long one line gets to come back before the next is started again. */
const BACK_WITHIN_MS = 30_000;
/** Not connected to any relay for this long hints that this hub belongs somewhere else by now: its relays may be gone, and nobody is left to say so. */
const HINT_AFTER_MS = 60_000;
const LOOK_MS = 500;

export interface RelayLinesDeps {
  now(): number;
  later(ms: number, run: () => Promise<void>): () => void;
  /** The relays listed now. Rejects when nobody could say. */
  relays(): Promise<string[]>;
  /** The supervisor of the line to one relay, not yet started. */
  line(relay: string): HelperSupervisor;
  /**
   * Sees to a pass or certificate that is running out, or a pass every relay
   * has `refused`. True when the lines have to sign in again with a new one.
   */
  upkeep(refused: boolean): Promise<boolean>;
}

interface Line { supervisor: HelperSupervisor; offListSince: number | null }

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

  const wait = (ms: number) => new Promise<void>((resolve) => { deps.later(ms, async () => resolve()); });

  async function lookUp(): Promise<void> {
    const mine = run;
    const live = () => wanted && mine === run;
    const listed = await deps.relays().catch(() => null);
    if (!live()) return;
    if (listed) {
      for (const relay of listed) {
        const line = lines.get(relay);
        if (line) {
          line.offListSince = null;
          continue;
        }
        const supervisor = deps.line(relay);
        lines.set(relay, { supervisor, offListSince: null });
        supervisor.start();
      }
      const connected = (line: Line) => line.supervisor.state().link === 'connected';
      const reached = listed.some((relay) => connected(lines.get(relay)!));
      for (const [relay, line] of lines) {
        if (listed.includes(relay)) continue;
        line.offListSince ??= deps.now();
        if (deps.now() - line.offListSince < LET_GO_AFTER_MS) continue;
        // The list can be wrong. The last way in is only let go of once a relay on the list has taken over.
        if (connected(line) && !reached) continue;
        lines.delete(relay);
        void line.supervisor.stop();
      }
    }
    void tend(live);
    cancel = deps.later(lines.size > 0 ? LOOK_UP_MS : LOOK_UP_SOON_MS, lookUp);
  }

  /** Beside the list, not in its way: a certificate can take minutes to come. */
  async function tend(live: () => boolean): Promise<void> {
    if (tending) return;
    tending = true;
    try {
      const states = [...lines.values()].map(({ supervisor }) => supervisor.state());
      if (!(await deps.upkeep(states.length > 0 && states.every((one) => one.lineGone)))) return;
      for (const { supervisor } of [...lines.values()]) {
        if (!live()) return;
        await supervisor.stop();
        // Turned off meanwhile: it must not be started again.
        if (!live()) return;
        supervisor.start();
        const until = deps.now() + BACK_WITHIN_MS;
        while (live() && supervisor.state().link !== 'connected' && deps.now() < until) await wait(LOOK_MS);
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
      lineGone: link === 'reconnecting' && (every((one) => one.lineGone) || deps.now() - since >= HINT_AFTER_MS),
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
