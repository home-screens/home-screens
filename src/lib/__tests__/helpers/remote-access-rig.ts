import type { RemoteLineDeps } from '../../remote-access-line';
import type { ConnectorKind } from '../../remote-connector';
import type { HelperFileResult } from '../../remote-helper-file';
import type { HelperState } from '../../remote-helper-process';
import type { RemoteHelper } from '../../remote-helper-release';
import type { RemoteAccessBlock } from '../../remote-access-view';
import type { ServiceFailure } from '../../remote-service';

/** A clock turned by hand, with the timers set against it. */
/** Of the right shape, and nobody's. */
export const RELAY_AUTHORITY = `-----BEGIN CERTIFICATE-----\n${'A'.repeat(120)}\n-----END CERTIFICATE-----\n`;

export function handClock() {
  let now = 0;
  const timers: Array<{ at: number; run: () => Promise<void>; off: boolean }> = [];
  /** Lets everything already under way get as far as it can without the clock moving. */
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  return {
    now: () => now,
    later(ms: number, run: () => Promise<void>) {
      const timer = { at: now + ms, run, off: false };
      timers.push(timer);
      return () => { timer.off = true; };
    },
    /** Turns the clock on, running what falls due and letting each answer land. */
    async pass(seconds: number): Promise<void> {
      const until = now + seconds * 1000;
      await settle();
      for (;;) {
        const due = timers.filter((t) => !t.off && t.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        due.off = true;
        now = due.at;
        await due.run();
        await settle();
      }
      now = until;
    },
    settle,
    waiting: () => timers.filter((t) => !t.off).length,
  };
}

export const PINNED_HELPER: RemoteHelper = {
  kind: 'pinned', version: '1.0.0', asset: 'helper-linux-arm64', url: 'https://github.com/cloudflare/cloudflared/releases/download/1.0.0/helper-linux-arm64',
  size: 10, sha256: 'a'.repeat(64),
};

/**
 * Made-up parts for everything that opens an address: the helper's files,
 * the door, the helper itself and the request from outside. `did` is every
 * thing that was done, in order. The rest are the knobs a test turns.
 */
export function madeUpLine(over: { helper?: RemoteHelper | null } = {}) {
  const did: string[] = [];
  const process: HelperState = { running: false, link: 'notConnected', since: 0, lastConnectedAt: null, lineGone: false, problem: null, failedStarts: 0, trouble: null };
  const world = {
    did,
    /** What is on the hub's storage: these outlive a restart. */
    disk: { helper: 'absent' as 'real' | 'absent' | 'notReal', secret: null as string | null },
    /** Which kind that secret is, and the address this hub holds a certificate for. */
    held: { kind: 'cloudflared' as ConnectorKind, certificateFor: null as string | null },
    fetch: { ok: true, path: '/data/remote-helper/helper' } as HelperFileResult,
    /** What the next fetches answer, in order, before `fetch` is answered from then on. */
    fetches: [] as HelperFileResult[],
    /** The signal each fetch was handed, so a test can see a cancelled turn-on end its download. */
    fetchStops: [] as AbortSignal[],
    certificate: { ok: true } as { ok: true } | ServiceFailure,
    doorOpens: true,
    doorOpen: false,
    /** What the helper does when it is started. */
    onStart: 'connect' as 'connect' | 'nothing' | 'lineGone' | 'wontRun' | 'badRouting',
    /** Tells the line the helper was stopped for where it was told to send visitors, as the real one does. */
    unsafe: [] as Array<() => void>,
    lineGoneOnce: false,
    process,
    /** Whether the address leads back to this hub. */
    addressWorks: true,
    arrived: new Set<string>(),
    knocks: [] as string[],
    block: null as RemoteAccessBlock | null,
    /** Each of these holds one ask about what is in the way until the test lets it go. */
    blockHolds: [] as Array<Promise<void>>,
    /** Holds the look for the secret on the hub's storage until the test lets it go. */
    secretHold: null as Promise<void> | null,
    /** Stopping the helper goes wrong. */
    stopThrows: false,
    lastOpenedAt: null as number | null,
    /** The door is on the port the service sends visitors to. */
    doorWhereServiceSends: true,
    notes: [] as string[],
    helperVersion: '2026.12.2' as string | null,
  };
  let nonces = 0;
  const line: Omit<RemoteLineDeps, 'service' | 'now' | 'later'> = {
    helper: over.helper === undefined ? PINNED_HELPER : over.helper,
    helperVersion: async () => world.helperVersion,
    files: {
      async check() {
        did.push('check');
        // The real check throws away a file that is not the real one.
        const found = world.disk.helper;
        if (found === 'notReal') world.disk.helper = 'absent';
        return found;
      },
      async bring(stop) {
        did.push('fetch');
        world.fetchStops.push(stop);
        const answer = world.fetches.shift() ?? world.fetch;
        if (answer.ok) world.disk.helper = 'real';
        return answer;
      },
      async hasSecret() {
        await world.secretHold;
        return world.disk.secret !== null;
      },
      async kind() {
        return world.disk.secret === null ? null : world.held.kind;
      },
      async saveSecret(connector) {
        did.push('saveSecret');
        world.held.kind = connector.kind;
        world.disk.secret = connector.kind === 'frp' ? JSON.stringify(connector.passes) : connector.token;
      },
      async removeSecret() {
        did.push('removeSecret');
        world.disk.secret = null;
      },
      async removeAll() {
        did.push('removeAll');
        world.disk.secret = null;
        world.disk.helper = 'absent';
      },
    },
    certificate: {
      heldFor: async () => world.held.certificateFor,
      async obtain(_hubKey, host) {
        did.push(`certificate ${host}`);
        const answer = world.certificate;
        if (answer.ok) world.held.certificateFor = host;
        return answer;
      },
    },
    door: {
      async open() {
        did.push('door.open');
        if (world.doorOpens) world.doorOpen = true;
        return { ok: world.doorOpens };
      },
      async close() {
        did.push('door.close');
        world.doorOpen = false;
      },
      expect() {},
      arrived: (nonce) => world.arrived.has(nonce),
      lastOpenedAt: () => world.lastOpenedAt,
      whereServiceSends: () => world.doorWhereServiceSends,
    },
    process: {
      start() {
        did.push('helper.start');
        process.running = true;
        process.link = 'reconnecting';
        process.problem = null;
        process.lineGone = false;
        if (world.onStart === 'connect') process.link = 'connected';
        if (world.onStart === 'lineGone') {
          process.lineGone = true;
          // Told so once: the next start, with a new secret, goes through.
          if (world.lineGoneOnce) world.onStart = 'connect';
        }
        if (world.onStart === 'badRouting') {
          process.running = false;
          process.link = 'notConnected';
          process.problem = 'badRouting';
        }
        if (world.onStart === 'wontRun') {
          process.running = false;
          process.link = 'notConnected';
          process.problem = 'wontRun';
          process.failedStarts = 3;
        }
      },
      async stop() {
        did.push('helper.stop');
        if (world.stopThrows) throw new Error('the helper would not stop');
        process.running = false;
        process.link = 'notConnected';
      },
      state: () => ({ ...process }),
      whenUnsafe: (listener) => { world.unsafe.push(listener); },
    },
    async knock(address, nonce) {
      world.knocks.push(address);
      if (world.addressWorks && world.doorOpen && process.link === 'connected') world.arrived.add(nonce);
    },
    nonce: () => `nonce-${++nonces}`,
    async block() {
      await world.blockHolds.shift();
      return world.block;
    },
    note: (event) => { world.notes.push(event); },
  };
  return { line, world };
}
