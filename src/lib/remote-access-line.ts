/**
 * Opening a linked hub's address and keeping it open: the steps of turning
 * remote access on, what stops it, and the watch kept while it is on.
 *
 * Turning on is a line of steps, each one a state the page shows and each
 * one found again from what is on the hub after a restart:
 *
 *   1. ask the service to make this hub's line, and keep the secret it
 *      hands over (once: a secret that was lost is asked for again);
 *   2. fetch the remote access helper, when this computer has none;
 *   3. check it is the real one;
 *   4. open the remote door, start the helper and wait for it to connect;
 *   5. ask for the family's address from outside and see that request
 *      arrive at this hub's own door.
 *
 * A step that fails stops everything that was started (no helper left
 * running, no door left open) and waits for "Try again". A hub whose
 * address has worked before is more patient: the service not answering or
 * the helper's download stopping is tried again by itself, since nobody may
 * be home to press anything. So is one the hub is opening by itself
 * (`byItself`, kept in the file so a restart does not lose it). Remote
 * access also turns itself off, and says
 * why, the moment the hub is no longer fit to be open: its password gone or
 * weak, "Only allow these networks" switched on, the subscription ended,
 * the service closing the address for good, or the helper being told to send
 * visitors somewhere other than this hub's door. Some of that mends
 * itself with nobody at home: a subscription that is renewed opens the
 * address again, a line the service took down to move this hub is made
 * again where it belongs now, and an address the family changed on the website is set
 * up again under its new name. Whenever the hub closes the address itself
 * it tells the service, which takes the line down. A service that could not
 * be told then is told later: the hub notes that it still owes the word
 * (`cutOffOwed`) and goes on trying, after a restart too, or the service
 * would keep the line and call this Home Screens offline. How long it goes
 * on, and how often, is `remote-cut-off.ts`: a service that says there is
 * nobody left to tell ends it, one that says no is asked once a day, and one
 * that was not reached is asked again soon.
 *
 * Everything outside is handed in (`RemoteLineDeps`), so the tests run the
 * whole thing against made-up parts and a clock they turn by hand.
 */

import {
  ACCESS_OFF, readRemoteAccess, updateAccess,
  type AccessState, type AccessStop, type TurnOnProblem, type TurnOnStep,
} from './remote-access-data';
import type { RemoteAccessBlock } from './remote-access-view';
import { cutOffEndsSecret, cutOffHeard, cutOffIsOver, cutOffRetryMs } from './remote-cut-off';
import type { Connector, ConnectorKind } from './remote-connector';
import type { HelperFileResult } from './remote-helper-file';
import type { HelperLink, HelperSupervisor } from './remote-helper-process';
import type { RemoteHelper } from './remote-helper-release';
import type { RemoteService, ServiceFailure, ServiceNeedsNewerHub } from './remote-service';

export interface RemoteLineDeps {
  service: RemoteService | null;
  now(): number;
  later(ms: number, run: () => Promise<void>): () => void;
  /** The helper this computer runs, or null when it cannot run remote access: it takes both helpers (`hasBothHelpers`). */
  helper: RemoteHelper | null;
  /** Which version that is, or null when it would not say. */
  helperVersion(): Promise<string | null>;
  files: {
    /** Whether the fetched helper on the hub is the real one. Only asked for a helper the hub fetches. */
    check(): Promise<'real' | 'absent' | 'notReal'>;
    /** Fetches the helper. Gives up when `stop` says the turn-on it was for is over. */
    bring(stop: AbortSignal): Promise<HelperFileResult>;
    hasSecret(): Promise<boolean>;
    /** Which kind of helper that secret is for. */
    kind(): Promise<ConnectorKind | null>;
    saveSecret(connector: Connector): Promise<void>;
    removeSecret(): Promise<void>;
    /** The helper the hub fetched, its secret and their folder. */
    removeAll(): Promise<void>;
  };
  /** The certificate a hub on relays needs for its address. */
  certificate: {
    /** The host this hub holds a good one for, or null. */
    heldFor(): Promise<string | null>;
    /** Asks for one until it is here. Gives up when `live` says so. */
    obtain(hubKey: string, host: string, live: () => boolean): Promise<{ ok: true } | ServiceFailure>;
  };
  door: {
    open(): Promise<{ ok: boolean }>;
    /** Closes the door if remote access is what opened it. */
    close(): Promise<void>;
    /** The hub is about to ask for its address carrying this number. */
    expect(nonce: string): void;
    /** Whether a request carrying it has arrived at the door. */
    arrived(nonce: string): boolean;
    lastOpenedAt(): number | null;
    /** Whether the door is on the port the service sends visitors to (`remote-helper-routing.ts`). */
    whereServiceSends(): boolean;
  };
  process: Pick<HelperSupervisor, 'start' | 'stop' | 'state' | 'whenUnsafe'>;
  /** Asks for the address from outside, carrying the number. Never rejects; the answer is not read. */
  knock(address: string, nonce: string): Promise<void>;
  nonce(): string;
  /** What is in the way of being open from outside right now, or null. */
  block(): Promise<RemoteAccessBlock | null>;
  /** For the hub's record. */
  note?(event: 'on' | 'off' | AccessStop): void;
  /** What the line is doing and what it was told, for whoever has to find out later why it did not work. Nothing secret. */
  trace?(words: string): void;
}

export interface RemoteLineHooks {
  /** The service says it does not know this hub's key. */
  keyRefused(hubKey: string): Promise<void>;
  /** Time to ask the service where this hub stands; the answer comes back through `heard`. */
  askService(hubKey: string): void;
}

/** What the page is told about the address being open. Nothing here is secret. */
export interface AccessFacts {
  state: 'off' | 'settingUp' | 'failed' | 'on';
  /** The step being worked on, or the one that failed. */
  step: TurnOnStep | null;
  problem: TurnOnProblem | null;
  stopped: AccessStop | null;
  /** The address has worked at least once since this hub was linked. */
  everOn: boolean;
  link: HelperLink;
  /** Remote access was started a moment ago and the helper has not connected yet: on its way, not in trouble. */
  starting: boolean;
  /** The step being worked on did not go through, and the hub is trying it again by itself. */
  retrying: boolean;
  /** When `link` became what it is. */
  linkSince: number;
  lastConnectedAt: number | null;
  /** When somebody signed in last came through from outside, since the hub started. */
  lastOpenedAt: number | null;
}

export type TurnOnRefusal = 'cannotRun' | 'blocked' | 'doorMoved';

export interface RemoteLine {
  facts(access: AccessState | null): AccessFacts;
  /** Starts turning on, or tries again. The steps carry on after this answers. */
  turnOn(hubKey: string, address: string | null, keepTrying?: boolean): Promise<{ ok: true } | { ok: false; refusal: TurnOnRefusal }>;
  /** A grown-up turned it off, or cancelled turning on. Link, helper and address are kept. */
  turnOff(hubKey: string): Promise<void>;
  /** Stops everything and removes the helper and its secret, before the hub is unlinked. */
  remove(): Promise<void>;
  /** Stops everything and forgets the secret: the hub is no longer linked. The helper itself is kept for next time. */
  shutDown(): Promise<void>;
  /** After a restart: a hub that was on, or part way through turning on, carries on. */
  resume(hubKey: string, access: AccessState | null): Promise<void>;
  /** The password or the network rule may have changed: turn off if the hub is no longer fit to be open. */
  recheck(): Promise<void>;
  /** What the service just said about this hub. `ready` is nothing left to do on the website. */
  heard(hubKey: string, standing: { subscribed: boolean; setUp: boolean; ready: boolean; address: string | null }): Promise<void>;
  /** The address was closed from here: the service is told, after whatever is under way, so it takes the line down. */
  letGo(hubKey: string): void;
}

/** How long a helper that has never connected is given to. */
const CONNECT_WAIT_MS = 90_000;
/** How long, and how often, the hub tries its address from outside. A new address takes a little while to work everywhere. */
const TRY_FOR_MS = 3 * 60_000;
const TRY_EVERY_MS = 5_000;
/** How often the hub looks at whether it is still fit to be open, and every how many looks it asks the service. */
const WATCH_MS = 15_000;
const ASK_SERVICE_EVERY = 4;
/** How often a hub whose subscription ended asks whether it is running again: every minute for the first hour, then four times an hour. */
const RENEWAL_ASK_MS = 60_000;
const RENEWAL_ASKS_SOON = 60;
const RENEWAL_ASK_LATER_MS = 15 * 60_000;
/** A line the service took down while the hub was open is made again by itself this many times an hour. More is not a move any more. */
const REMAKES = 3;
const REMAKES_WITHIN_MS = 60 * 60_000;
const LOOK_MS = 500;
/** A helper that has stopped this many times in a row without connecting will not run here. */
const STARTS_BEFORE_GIVING_UP = 3;
/** How long a helper the hub has just started may take to connect before the page calls it a problem. */
const STARTING_GRACE_MS = 30_000;
/** The waits, in seconds, between one try and the next when a hub that has been open before keeps trying by itself. */
const RETRY_SECONDS = [5, 15, 30, 60, 120, 300];

/** A problem that passes by itself: the service or the internet not answering just now, or the service still busy with an earlier ask. */
const passes = (problem: TurnOnProblem) => problem === 'unreachable' || problem === 'tooMany' || problem === 'busy';
const retryWait = (tries: number) => RETRY_SECONDS[Math.min(tries, RETRY_SECONDS.length - 1)] * 1000;

const STOP_FOR_BLOCK: Record<RemoteAccessBlock, AccessStop> = {
  noPassword: 'password', shortPassword: 'password', commonPassword: 'password', unknownPassword: 'password', onlyAllowedNetworks: 'networks',
};

type Secret =
  | { ok: true; connector: Connector; address: string | null }
  | { ok: false; problem: TurnOnProblem }
  | { ok: false; stop: AccessStop }
  | { ok: false; unlinked: true };

/** The service still has to be told the address was closed. `stop` ends whatever that is doing now: the ask itself, or the wait for the next one. */
interface Owed { hubKey: string; stop: () => void }

export function createRemoteLine(deps: RemoteLineDeps, hooks: RemoteLineHooks): RemoteLine {
  /** Counts every start and stop. Steps under way check it and give up when it has moved on. */
  let run = 0;
  /** When this hub last started the helper itself, as opposed to the helper starting again by itself. */
  let startedAt: number | null = null;
  let step: TurnOnStep | null = null;
  /** The door and the helper have been started and not stopped. */
  let up = false;
  let watching: { hubKey: string; stop: () => void } | null = null;
  let looks = 0;
  /** When the line was made again because the service had taken it down. */
  let remade: number[] = [];
  /** Off because the subscription ended: the wait between one ask of the service and the next. */
  let renewal: { hubKey: string; stop: () => void } | null = null;
  /** The service is being told the address was closed, or the wait until it is told again. */
  let owed: Owed | null = null;
  /** The last ask to make the line, for as long as it takes. */
  let making: Promise<unknown> = Promise.resolve();
  /** The service may hold a line although this hub kept no secret of it: the answer came too late, or never. */
  let mayBeMade = false;
  /** The service said, while the helper was still connecting, that it holds no line for this hub. Asked again before anything is done about it. */
  let saidGone = false;
  /** Ends the download of the turn-on under way. */
  let download: AbortController | null = null;
  /** The helper is being fetched, or a step is waiting to be tried again. */
  let fetching = false;
  let retrying = false;
  /**
   * What the file should say and could not be made to (a full disk): the
   * turn-on failed, or remote access stopped. Until a grown-up presses
   * something the page is told this, and nothing is started again.
   */
  let unsaved: { failed: NonNullable<AccessState['failed']> } | { stopped: AccessStop } | null = null;
  /** Starting and stopping the door and the helper happen one at a time, in the order asked. */
  let order: Promise<unknown> = Promise.resolve();

  function inOrder<T>(job: () => Promise<T>): Promise<T> {
    const next = order.then(job, job);
    order = next.catch(() => {});
    return next;
  }

  const wait = (ms: number) => new Promise<void>((resolve) => { deps.later(ms, async () => resolve()); });

  function awaitRenewal(hubKey: string, asks = 0): void {
    renewal?.stop();
    const mine = {
      hubKey,
      stop: deps.later(asks < RENEWAL_ASKS_SOON ? RENEWAL_ASK_MS : RENEWAL_ASK_LATER_MS, async () => {
        if (renewal !== mine) return;
        // The answer comes back through `heard`, which opens the address again when the subscription is running.
        hooks.askService(hubKey);
        awaitRenewal(hubKey, asks + 1);
      }),
    };
    renewal = mine;
  }

  function stopAwaitingRenewal(): void {
    renewal?.stop();
    renewal = null;
  }

  function stopOwing(): void {
    owed?.stop();
    owed = null;
  }

  function tearDown(): Promise<void> {
    run += 1;
    stopAwaitingRenewal();
    step = null;
    fetching = false;
    retrying = false;
    watching?.stop();
    watching = null;
    download?.abort();
    download = null;
    return inOrder(async () => {
      // The door closes whatever became of stopping the helper.
      try {
        await deps.process.stop();
      } finally {
        try {
          await deps.door.close();
        } finally {
          up = false;
        }
      }
    });
  }

  /**
   * Every change of what the hub is doing (on, off, failed, stopped) takes
   * its turn here. A step that fails, a look that finds the password gone and
   * a grown-up pressing the switch can all arrive in the same moment, and
   * each reads the file, stops things and writes the file: two at once could
   * leave the helper running under a page that says it is off.
   */
  let changes: Promise<unknown> = Promise.resolve();
  function inTurn<T>(change: () => Promise<T>): Promise<T> {
    const next = changes.then(change, change);
    changes = next.catch(() => {});
    return next;
  }

  async function stopNow(hubKey: string, why: AccessStop): Promise<void> {
    deps.trace?.(`turned itself off: ${why}`);
    await tearDown();
    // A line the service closed is gone, and its secret with it.
    if (why === 'closedByService') await deps.files.removeSecret().catch(() => {});
    // After either of these the address has to be seen leading here again before it counts as open.
    const unproved = why === 'closedByService' || why === 'badRouting';
    try {
      await updateAccess(hubKey, (access) => ({ ...access, wanted: false, stopped: why, failed: null, proved: unproved ? false : access.proved }));
      unsaved = null;
    } catch {
      unsaved = { stopped: why };
    }
    deps.note?.(why);
    if (why === 'subscription') {
      if (deps.helper) awaitRenewal(hubKey);
    } else if (why !== 'closedByService') {
      // The service closed the other two itself. These it has not heard about.
      letGo(hubKey);
    }
  }

  /**
   * One try at telling the service the address was closed, in three parts.
   * Looking at what there is to tell and writing down what came of it each
   * take a turn in the queue. The ask in between does not: the service may
   * take half a minute to answer and is asked again and again, and a grown-up
   * pressing Turn on, or the page reading how things stand, must never wait
   * behind that. `done` covers there being nothing to tell any more.
   *
   * Whatever ends the owing meanwhile (the address turned on again, the hub
   * unlinked) calls `mine.stop`, which gives the ask up, and the last part
   * then changes nothing: a secret made since is not this try's to remove.
   */
  async function tellClosed(mine: Owed): Promise<'done' | 'notHeard' | 'refused'> {
    const service = deps.service;
    if (!service) return 'done';
    const { hubKey } = mine;
    const stillMine = () => owed === mine && step === null && !up;
    const noteOwed = (cutOffOwed: boolean) => updateAccess(hubKey, (access) => (access.cutOffOwed === cutOffOwed ? access : { ...access, cutOffOwed }));

    // An ask to make the line that is still under way ends first, or the line would be made after the service was told.
    await making;
    const toTell = await inTurn(async () => {
      if (!stillMine()) return false;
      const file = await readRemoteAccess();
      // No longer linked before this got its turn.
      if (file.linked?.hubKey !== hubKey) return false;
      // No secret is no line, bar one the service made without this hub hearing of it, or was never told about.
      if (mayBeMade || file.access?.cutOffOwed || await deps.files.hasSecret()) return true;
      await noteOwed(false);
      return false;
    });
    if (!toTell) return 'done';

    const giveUp = new AbortController();
    mine.stop = () => giveUp.abort();
    const answer = await service.cutOff(hubKey, giveUp.signal);
    mine.stop = () => {};

    return inTurn(async () => {
      if (!stillMine()) return 'done';
      const heard = cutOffHeard(answer);
      // Nobody left to tell: the line was taken down, or the service holds none, or does not know this hub.
      if (cutOffIsOver(heard)) {
        mayBeMade = false;
        if (cutOffEndsSecret(heard)) await deps.files.removeSecret();
        await noteOwed(false);
        return 'done';
      }
      // A service that could not be told keeps the line, and the secret still opens it. Kept in the file, so a restart goes on trying.
      await noteOwed(true).catch(() => {});
      return heard;
    });
  }

  function letGo(hubKey: string, tries = 0): void {
    stopOwing();
    const mine: Owed = { hubKey, stop: () => {} };
    owed = mine;
    void (async () => {
      const told = await tellClosed(mine).catch(() => 'notHeard' as const);
      if (told !== 'done') deps.trace?.(`the service could not be told it is closed: ${told}`);
      if (owed !== mine) return;
      if (told === 'done') {
        owed = null;
        return;
      }
      // A service that answers no gives the same answer in a minute, and counts these asks: once a day for that one.
      mine.stop = deps.later(cutOffRetryMs(told, tries), async () => {
        if (owed === mine) letGo(hubKey, tries + 1);
      });
    })();
  }

  /** A step of run `mine` failed. Nothing happens if that run has been overtaken since. */
  function fail(hubKey: string, mine: number, at: TurnOnStep, problem: TurnOnProblem): Promise<void> {
    return inTurn(async () => {
      if (mine !== run) return;
      deps.trace?.(`failed at "${at}": ${problem}`);
      await tearDown();
      const failed = { step: at, problem };
      try {
        await updateAccess(hubKey, (access) => ({ ...access, failed }));
        unsaved = null;
      } catch {
        unsaved = { failed };
      }
    });
  }

  /** Run `mine`, or a look during it, found a reason to be off. */
  function stopBecause(hubKey: string, mine: number, why: AccessStop): Promise<void> {
    return inTurn(async () => {
      if (mine === run) await stopNow(hubKey, why);
    });
  }

  function refusal(failure: ServiceFailure | ServiceNeedsNewerHub): Exclude<Secret, { ok: true }> {
    if (failure.reason === 'unreachable') return { ok: false, problem: 'unreachable' };
    // The service handed over, or asks for, something this release cannot use. Asking again changes nothing.
    if (failure.reason === 'updateNeeded' || failure.code === 'hub.updateNeeded') return { ok: false, problem: 'updateNeeded' };
    if (failure.code === 'hub.notRecognised') return { ok: false, unlinked: true };
    if (failure.status === 429) return { ok: false, problem: 'tooMany' };
    if (failure.code === 'subscription.needed') return { ok: false, stop: 'subscription' };
    if (failure.code === 'address.needed') return { ok: false, problem: 'noAddress' };
    // Still making the line from an earlier ask whose answer never arrived.
    if (failure.code === 'hub.busy') return { ok: false, problem: 'busy' };
    return { ok: false, problem: 'unreachable' };
  }

  /**
   * The secret for this hub's line. The service hands one over when it
   * makes the line; when it says the line is already made (the answer was
   * lost on the way, or the hub restarted before keeping it), a new secret
   * for the same line is asked for instead. When this hub is to go to the
   * relays it needs a certificate first: it gets one and asks again.
   */
  async function obtainSecret(hubKey: string, live: () => boolean): Promise<Secret | null> {
    const service = deps.service;
    if (!service) return { ok: false, problem: 'unreachable' };
    let certificates = 0;
    let withoutRelays = false;
    for (let again = 0; again < 2 + certificates; again++) {
      // A turn-on that was cancelled asks for nothing more: a new secret would retire the one a later turn-on has just kept.
      if (!live()) return null;
      const asked = service.setUp(hubKey, await deps.certificate.heldFor(), withoutRelays);
      making = asked.catch(() => {});
      const made = await asked;
      mayBeMade = made.ok || made.reason !== 'refused' || made.code === 'hub.alreadySetUp' || made.code === 'hub.busy';
      if (made.ok) return made;
      if (made.reason === 'refused' && made.code === 'hub.certificateNeeded' && certificates < 2) {
        certificates += 1;
        const standing = await service.hubStanding(hubKey);
        if (!standing.ok) return refusal(standing);
        if (!standing.address) return { ok: false, problem: 'noAddress' };
        const got = await deps.certificate.obtain(hubKey, new URL(standing.address).hostname, live);
        // No more certificates for now, which can last for days. Cloudflare needs none.
        if (!got.ok && got.reason === 'refused' && got.status === 429) withoutRelays = true;
        // With no certificate to be had the service sends this hub to Cloudflare when it asks again.
        else if (!got.ok && got.reason === 'refused') return refusal(got);
        continue;
      }
      if (made.reason !== 'refused' || made.code !== 'hub.alreadySetUp') return refusal(made);
      if (!live()) return null;
      const rotated = await service.rotate(hubKey);
      if (rotated.ok) return { ok: true, connector: rotated.connector, address: null };
      // Closed in between the two asks: make it afresh, once.
      if (rotated.reason !== 'refused' || rotated.code !== 'hub.notSetUp') return refusal(rotated);
    }
    return { ok: false, problem: 'unreachable' };
  }

  /**
   * What the service says about this hub's line, asked when the helper's
   * words hint it is gone. The helper's words are never acted on alone.
   */
  async function lineStanding(hubKey: string): Promise<'there' | 'gone' | 'unlinked' | 'unknown'> {
    const answer = deps.service ? await deps.service.hubStanding(hubKey) : null;
    if (!answer) return 'unknown';
    if (answer.ok) return answer.setUp ? 'there' : 'gone';
    return answer.reason === 'refused' && answer.code === 'hub.notRecognised' ? 'unlinked' : 'unknown';
  }

  /** What comes of a service that handed over nothing to connect with. */
  async function noSecret(hubKey: string, mine: number, got: Exclude<Secret, { ok: true }>): Promise<void> {
    if ('unlinked' in got) return hooks.keyRefused(hubKey);
    if ('stop' in got) return stopBecause(hubKey, mine, got.stop);
    return fail(hubKey, mine, 'setUp', got.problem);
  }

  async function keepSecret(hubKey: string, { connector, address }: Extract<Secret, { ok: true }>): Promise<void> {
    deps.trace?.(`the service set it up, to connect with ${connector.kind}`);
    await deps.files.saveSecret(connector);
    // A line made under a new address (the family changed it while this hub was closed) has to be seen leading here.
    if (address) await updateAccess(hubKey, (access) => ({ ...access, address, proved: access.proved && (access.address === null || access.address === address) }));
  }

  async function advance(hubKey: string, mine: number, stop: AbortSignal, keepTrying: boolean): Promise<void> {
    const live = () => mine === run;
    const helper = deps.helper;
    if (!helper) return;
    try {
      const before = (await readRemoteAccess()).access ?? ACCESS_OFF;
      if (!live()) return;
      // Before anything is asked of the service: it sends visitors to one port, and a line to a door elsewhere would only be stopped again.
      if (!deps.door.whereServiceSends()) return await fail(hubKey, mine, 'setUp', 'doorMoved');
      // A hub whose address has worked before keeps trying by itself: nobody may be home to press "Try again".
      const patient = before.proved || keepTrying;
      for (let attempt = 0; ; attempt++) {
        step = 'setUp';
        let freshSecret = false;
        const hasSecret = await deps.files.hasSecret();
        if (!live()) return;
        if (!hasSecret) {
          let got: Secret;
          for (let tries = 0; ; tries++) {
            const answer = await obtainSecret(hubKey, live);
            if (!answer || !live()) return;
            got = answer;
            if (got.ok || !patient || !('problem' in got) || !passes(got.problem)) break;
            deps.trace?.(`could not be set up yet: ${got.problem}. Trying again by itself.`);
            retrying = true;
            await wait(retryWait(tries));
            if (!live()) return;
          }
          retrying = false;
          if (!got.ok) return await noSecret(hubKey, mine, got);
          await keepSecret(hubKey, got);
          freshSecret = true;
          if (!live()) return;
        }

        // The relay helper is looked for whichever way the other one came.
        if (helper.kind === 'pinned' || await deps.files.kind() === 'frp') {
          step = 'fetch';
          const have = await deps.files.check();
          if (!live()) return;
          if (have !== 'real') {
            fetching = true;
            for (let tries = 0; ; tries++) {
              const fetched = await deps.files.bring(stop);
              if (!live()) return;
              if (fetched.ok) break;
              // A download that stopped part way may go through next time. A file that is not the real one, or cannot be kept, will not.
              if (!patient || fetched.problem !== 'download') return await fail(hubKey, mine, 'fetch', fetched.problem);
              deps.trace?.('the helper could not be fetched yet. Trying again by itself.');
              retrying = true;
              await wait(retryWait(tries));
              if (!live()) return;
            }
            retrying = false;
            fetching = false;
          }
          step = 'check';
          const now = await deps.files.check();
          if (!live()) return;
          if (now !== 'real') return await fail(hubKey, mine, 'check', 'notReal');
        }

        step = 'start';
        const started = await inOrder(async () => {
          if (!live()) return 'gone';
          if (!(await deps.door.open()).ok) return 'doorTaken';
          startedAt = deps.now();
          saidGone = false;
          deps.process.start();
          up = true;
          return 'started';
        });
        if (started === 'gone') return;
        if (started === 'doorTaken') return await fail(hubKey, mine, 'start', 'doorTaken');

        // A hub whose address has worked before waits as long as it takes:
        // the home internet being down at start-up is not a failure. The
        // helper only counts as connected once the hub has read where it
        // sends visitors and found that to be this hub's door.
        const deadline = patient ? null : deps.now() + CONNECT_WAIT_MS;
        let line: Awaited<ReturnType<typeof lineStanding>> = 'unknown';
        let askAgainAt = 0;
        let renewed: Extract<Secret, { ok: true }> | null = null;
        for (;;) {
          const now = deps.process.state();
          if (now.link === 'connected' || now.problem) break;
          if ((now.lineGone || saidGone) && deps.now() >= askAgainAt) {
            askAgainAt = deps.now() + ASK_SERVICE_EVERY * WATCH_MS;
            saidGone = false;
            line = await lineStanding(hubKey);
            if (!live()) return;
            deps.trace?.(`the helper cannot get in. Asked about the line, the service says: ${line}`);
            if (line === 'unlinked' || line === 'gone') break;
            // The line is there and refuses the secret on the hub, which may be an old one: a new one is asked for, once.
            // The old one is kept until the new one is here.
            if (line === 'there' && now.lineGone && !freshSecret && attempt === 0) {
              const got = await obtainSecret(hubKey, live);
              if (!got || !live()) return;
              if (got.ok) {
                renewed = got;
                break;
              }
              if (!('problem' in got) || !passes(got.problem)) return await noSecret(hubKey, mine, got);
            }
            line = 'unknown';
          }
          if (!patient && now.failedStarts >= STARTS_BEFORE_GIVING_UP) break;
          if (deadline !== null && deps.now() >= deadline) break;
          await wait(LOOK_MS);
          if (!live()) return;
        }
        const helperNow = deps.process.state();
        if (helperNow.link === 'connected' && !renewed) break;
        if (helperNow.problem === 'badRouting') return await stopBecause(hubKey, mine, 'badRouting');
        if (helperNow.problem === 'notReal') return await fail(hubKey, mine, 'check', 'notReal');
        if (line === 'unlinked') return await hooks.keyRefused(hubKey);
        // The service made this line a moment ago, or made it again already, and says it is gone.
        if (line === 'gone' && (freshSecret || attempt > 0)) return await stopBecause(hubKey, mine, 'closedByService');
        if (line === 'gone' || renewed) {
          const stopped = await inOrder(async () => {
            if (!live()) return false;
            await deps.process.stop();
            return true;
          });
          if (!stopped) return;
          if (renewed) await keepSecret(hubKey, renewed);
          else await deps.files.removeSecret();
          if (!live()) return;
          continue;
        }
        return await fail(hubKey, mine, 'start', helperNow.problem === 'wontRun' || helperNow.failedStarts >= STARTS_BEFORE_GIVING_UP ? 'wontRun' : 'notConnected');
      }

      const access = (await readRemoteAccess()).access ?? ACCESS_OFF;
      if (!live()) return;
      if (!access.proved) {
        step = 'try';
        if (!access.address) return await fail(hubKey, mine, 'try', 'noAddress');
        const nonce = deps.nonce();
        deps.door.expect(nonce);
        const deadline = deps.now() + TRY_FOR_MS;
        for (;;) {
          await deps.knock(access.address, nonce);
          if (!live()) return;
          if (deps.door.arrived(nonce)) break;
          if (deps.now() >= deadline) return await fail(hubKey, mine, 'try', 'notAnswering');
          await wait(TRY_EVERY_MS);
          if (!live()) return;
        }
        deps.trace?.('the address leads to this hub');
        await updateAccess(hubKey, (now) => ({ ...now, proved: true }));
        if (!live()) return;
      }
      step = null;
      deps.trace?.('on');
      deps.note?.('on');
    } catch (error) {
      deps.trace?.(`a file could not be read or kept: ${String((error as NodeJS.ErrnoException)?.code ?? error)}`);
      // A file the hub could not read or keep.
      await fail(hubKey, mine, step ?? 'setUp', 'storage');
    }
  }

  async function look(hubKey: string, mine: number): Promise<void> {
    // A look still under way when remote access was turned off and on again belongs to the watch before.
    if (mine !== run || watching?.hubKey !== hubKey) return;
    try {
      const file = await readRemoteAccess();
      if (file.linked?.hubKey !== hubKey || !file.access?.wanted || file.access.failed) return;
      const block = await deps.block();
      if (mine !== run || watching?.hubKey !== hubKey) return;
      if (block) return await stopBecause(hubKey, mine, STOP_FOR_BLOCK[block]);
      // Only once the steps are done: until then they read the helper themselves.
      if (step === null && up) {
        const helper = deps.process.state();
        if (helper.problem === 'badRouting') return await stopBecause(hubKey, mine, 'badRouting');
        if (helper.problem === 'notReal') return await fail(hubKey, mine, 'check', 'notReal');
        if (helper.problem === 'wontRun' && helper.failedStarts >= STARTS_BEFORE_GIVING_UP) return await fail(hubKey, mine, 'start', 'wontRun');
        // A hint, and no more: the service is asked, and its answer comes back through `heard`.
        if (helper.lineGone && helper.link !== 'connected') hooks.askService(hubKey);
      }
      looks += 1;
      if (looks % ASK_SERVICE_EVERY === 0) hooks.askService(hubKey);
    } catch {
      // The file could not be read this once. Look again next time.
    }
    if (mine !== run || watching?.hubKey !== hubKey) return;
    watching.stop();
    watching = { hubKey, stop: deps.later(WATCH_MS, () => look(hubKey, mine)) };
  }

  /** `keepTrying` is for a start nobody at home asked for: what passes by itself is tried again. */
  function begin(hubKey: string, keepTrying = false): void {
    run += 1;
    const mine = run;
    deps.trace?.(keepTrying ? 'turning on by itself' : 'turning on');
    stopAwaitingRenewal();
    // The line is wanted again, so there is nothing left to tell the service about closing it.
    stopOwing();
    step = 'setUp';
    // From here the helper is on its way, so the page does not call it a problem while the steps before it run.
    startedAt = deps.now();
    watching?.stop();
    watching = { hubKey, stop: deps.later(WATCH_MS, () => look(hubKey, mine)) };
    download?.abort();
    download = new AbortController();
    // Whatever goes wrong in there has been kept as a failure already.
    void advance(hubKey, mine, download.signal, keepTrying).catch(() => {});
  }

  // The helper was stopped for where it was told to send visitors: the door closes now, not at the next look.
  deps.process.whenUnsafe(() => {
    const now = watching;
    if (now) void stopBecause(now.hubKey, run, 'badRouting').catch(() => {});
  });

  return {
    facts(access) {
      const helper = deps.process.state();
      let now = access ?? ACCESS_OFF;
      if (unsaved && now.wanted && !now.failed) {
        now = 'failed' in unsaved ? { ...now, failed: unsaved.failed } : { ...now, wanted: false, stopped: unsaved.stopped };
      }
      // A hub that has been open before is "on" while it starts again, unless it is
      // held up fetching the helper or trying a step again, which the page shows as steps.
      const heldUp = step !== null && (fetching || retrying);
      const state: AccessFacts['state'] = !now.wanted ? 'off' : now.failed ? 'failed' : now.proved && !heldUp ? 'on' : 'settingUp';
      return {
        state,
        step: state === 'failed' ? now.failed?.step ?? null : state === 'settingUp' ? step ?? 'setUp' : null,
        problem: state === 'failed' ? now.failed?.problem ?? null : null,
        stopped: state === 'off' ? now.stopped : null,
        everOn: now.proved,
        link: helper.link,
        starting: state === 'on' && helper.link !== 'connected' && startedAt !== null && deps.now() - startedAt < STARTING_GRACE_MS,
        retrying: state === 'settingUp' && retrying,
        linkSince: helper.since,
        lastConnectedAt: helper.lastConnectedAt,
        lastOpenedAt: deps.door.lastOpenedAt(),
      };
    },

    turnOn(hubKey, address, keepTrying = false) {
      return inTurn<{ ok: true } | { ok: false; refusal: TurnOnRefusal }>(async () => {
        if (!deps.helper) return { ok: false, refusal: 'cannotRun' };
        if (!deps.door.whereServiceSends()) return { ok: false, refusal: 'doorMoved' };
        if (await deps.block()) return { ok: false, refusal: 'blocked' };
        const before = (await readRemoteAccess()).access;
        // A second press while it is already turning on, or on.
        if (!unsaved && before?.wanted && !before.failed && (step !== null || up)) return { ok: true };
        await updateAccess(hubKey, (access) => ({
          ...access, wanted: true, stopped: null, failed: null, address: address ?? access.address, byItself: keepTrying, cutOffOwed: false,
        }));
        unsaved = null;
        begin(hubKey, keepTrying);
        return { ok: true };
      });
    },

    turnOff(hubKey) {
      return inTurn(async () => {
        await tearDown();
        const before = (await readRemoteAccess()).access;
        await updateAccess(hubKey, (access) => ({ ...access, wanted: false, stopped: null, failed: null }));
        unsaved = null;
        if (before?.wanted) {
          deps.trace?.('turned off');
          deps.note?.('off');
        }
      });
    },

    remove() {
      return inTurn(async () => {
        await tearDown();
        stopOwing();
        unsaved = null;
        await deps.files.removeAll();
      });
    },

    shutDown() {
      return inTurn(async () => {
        await tearDown();
        stopOwing();
        unsaved = null;
        await deps.files.removeSecret().catch(() => {});
      });
    },

    resume(hubKey, access) {
      // After a restart, a hub that was closed when its subscription ended goes on asking whether it is back.
      if (!unsaved && deps.helper && access && !access.wanted && access.stopped === 'subscription' && renewal?.hubKey !== hubKey) awaitRenewal(hubKey);
      // A service that was never told the address closed is told now, and then at its own pace.
      if (!unsaved && access?.cutOffOwed && !access.wanted && step === null && !up && owed === null) letGo(hubKey);
      // Asked on every read of the page: nothing to wait for when there is nothing to pick up.
      if (unsaved || !deps.helper || !access?.wanted || access.failed || step !== null || up) return Promise.resolve();
      return inTurn(async () => {
        // Whatever went before this turn may have changed what the file says.
        const now = (await readRemoteAccess()).access;
        if (unsaved || !now?.wanted || now.failed || step !== null || up) return;
        const block = await deps.block();
        if (block) return stopNow(hubKey, STOP_FOR_BLOCK[block]);
        // One the hub started by itself, and that a restart cut short, goes on trying what passes by itself.
        begin(hubKey, now.byItself);
      });
    },

    recheck() {
      return inTurn(async () => {
        const file = await readRemoteAccess();
        if (!file.linked || !file.access?.wanted) return;
        const block = await deps.block();
        if (block) await stopNow(file.linked.hubKey, STOP_FOR_BLOCK[block]);
      });
    },

    heard(hubKey, standing) {
      return inTurn(async () => {
        const file = await readRemoteAccess();
        const access = file.access;
        if (file.linked?.hubKey !== hubKey || !access) return;
        if (!access.wanted) {
          // Closed when the subscription ended, and it is running again: the address opens with nobody having to be home.
          if (unsaved || access.stopped !== 'subscription' || !standing.subscribed || !standing.ready || !deps.helper) return;
          const block = await deps.block();
          try {
            if (block) {
              // Something else is in the way now, and that one is for a grown-up to put right.
              stopAwaitingRenewal();
              await updateAccess(hubKey, (now) => ({ ...now, stopped: STOP_FOR_BLOCK[block] }));
              return;
            }
            // An address the family changed meanwhile has to be seen leading here before it counts as open.
            const moved = standing.address !== null && standing.address !== access.address;
            await updateAccess(hubKey, (now) => ({
              ...now, wanted: true, stopped: null, failed: null, address: standing.address ?? now.address, proved: now.proved && !moved, byItself: true, cutOffOwed: false,
            }));
          } catch {
            // The file could not be written this once. The next ask tries again.
            return;
          }
          begin(hubKey, true);
          return;
        }
        if (!standing.subscribed) return stopNow(hubKey, 'subscription');
        // While turning on the service may have no line yet, and that is expected. The steps look into it once they are at connecting.
        if (!standing.setUp && step !== null) saidGone = true;
        if (standing.setUp || step !== null || !up || !access.proved) return;
        const moved = standing.ready && standing.address !== null && standing.address !== access.address;
        // Taken down under the same address: the service is moving this hub, to other relays or between those and
        // Cloudflare. It sets itself up again where it belongs now, and nobody has to be home for it.
        remade = remade.filter((at) => deps.now() - at < REMAKES_WITHIN_MS);
        const again = !moved && standing.ready && standing.address !== null && remade.length < REMAKES;
        if (!moved && !again) return stopNow(hubKey, 'closedByService');
        if (again) {
          deps.trace?.('the service took the line down under the same address: this hub is being moved');
          remade.push(deps.now());
          await tearDown();
          await deps.files.removeSecret().catch(() => {});
          begin(hubKey, true);
          return;
        }
        // The family changed its address on the website, which closes the old one. The hub sets itself
        // up under the new one, and sees it lead here before calling it open.
        const { address } = standing;
        deps.trace?.('the family chose another address');
        await tearDown();
        await deps.files.removeSecret().catch(() => {});
        try {
          await updateAccess(hubKey, (now) => ({ ...now, proved: false, address, byItself: true }));
        } catch {
          return stopNow(hubKey, 'closedByService');
        }
        begin(hubKey, true);
      });
    },

    letGo: (hubKey) => letGo(hubKey),
  };
}
