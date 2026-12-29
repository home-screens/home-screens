/**
 * The hub's link to the remote access service, as the things a grown-up can
 * do to it (start linking, cancel, stop and remove) and the waiting the hub
 * does by itself in between.
 *
 * The hub asks the service, never the browser: the page asks the hub, and the
 * hub keeps asking the service whether the website has said yes, whether or
 * not the page is still open. So a grown-up can show the code, walk off to
 * finish on a phone and find the hub linked when they come back.
 *
 * Everything the outside world is needed for is handed in (`RemoteAccessDeps`),
 * so the tests run the whole thing against a made-up service and a clock they
 * turn by hand. `remote-access-runtime.ts` hands in the real ones.
 */

import {
  cancelPendingLink, endPendingLink, forgetHubLink, keyRefusalNow, noteKeyStanding, OPENS_ITSELF_FOR_MS, readRemoteAccess, saveHubLabel,
  saveHubLink, savePendingLink, stillToOpen,
} from './remote-access-data';
import { createRemoteLine, type RemoteLineDeps } from './remote-access-line';
import { linkedStepFrom, type LinkedStep, type RemoteAccessStatus } from './remote-access-view';
import type { RemoteService } from './remote-service';
import { helperIsOlderThan } from './remote-helper-release';

export interface RemoteAccessDeps {
  /** The service, or null when the hub has not been told where it is. */
  service: RemoteService | null;
  /** The website to send a grown-up to when the service's answer does not name one. */
  siteFallback: string | null;
  now(): number;
  /** Runs `run` once, `ms` from now. Answers a way to call it off. `run` never rejects. */
  later(ms: number, run: () => Promise<void>): () => void;
  /** What this Home Screens calls itself on the website. */
  label(): Promise<string>;
  /** Told when the link changes without a grown-up pressing anything here, for the hub's record. */
  note?(event: 'linked' | 'unlinkedElsewhere'): void;
  /** The parts that open a linked hub's address: the helper, its files, the door. */
  line: Omit<RemoteLineDeps, 'service' | 'now' | 'later'>;
}

/** The part of the page's status that comes from the link itself. */
export type RemoteAccessLinkFacts = Pick<RemoteAccessStatus, 'serviceConfigured' | 'helper' | 'ended' | 'linking' | 'linked'>;

export type RemoteAccessRefusal =
  /** The service could not be asked. Nothing changed. */
  | 'serviceUnreachable'
  /** Removing was asked for and the service could not be told. The address is closed; the link and the helper are kept to try again with. */
  | 'stillLinked'
  /** The service is turning this hub's network away for asking too often. */
  | 'tooMany'
  /** Linking was asked for on a hub that is linked. */
  | 'alreadyLinked'
  /** Turning on was asked for on a hub that is not linked. */
  | 'notLinked'
  /** Turning on was asked for before the website's part is done: no subscription, or no address chosen. */
  | 'notReady'
  /** The service is ahead of this release: this Home Screens needs an update first. */
  | 'updateNeeded'
  /** The door for outside was moved off the port the service sends visitors to. */
  | 'doorMoved'
  /** This computer is missing one of the two remote access helpers, or both. */
  | 'cannotRun'
  /** The password or "Only allow these networks" is in the way. */
  | 'blocked';

export type RemoteAccessOutcome = { ok: true } | { ok: false; refusal: RemoteAccessRefusal };

export interface RemoteAccessController {
  facts(): Promise<RemoteAccessLinkFacts>;
  startLinking(): Promise<RemoteAccessOutcome>;
  cancelLinking(): Promise<void>;
  remove(): Promise<RemoteAccessOutcome>;
  /** Starts opening the address, or tries again after a step failed. The steps carry on after this answers. */
  turnOn(): Promise<RemoteAccessOutcome>;
  /** Closes the address for now, or cancels turning on. The link, the helper and the address are kept. */
  turnOff(): Promise<void>;
  /** The password or the network rule changed: turns remote access off if the hub is no longer fit to be open, and on if a hub that was just linked was waiting on that. */
  recheck(): Promise<void>;
  /** Picks the waiting back up after a restart. Safe to call at any time. */
  resume(): Promise<void>;
}

/** How often the hub asks when the file holds a code but no pace (after a restart). The service says so when that is too often. */
const DEFAULT_POLL_SECONDS = 5;
/** The slowest the hub asks while the service is turning it away for asking too often. */
const SLOWEST_POLL_SECONDS = 60;
/**
 * How long past a code's own end the hub keeps trying a service it cannot
 * reach. The service lets a code that was said yes to be collected for a
 * while after it ran out, and a key not collected is a key lost.
 */
const COLLECT_GRACE_MS = 10 * 60_000;
/** How long an answer about where a linked hub stands is good for. */
const STANDING_FRESH_MS = 10_000;
/** How long a hub whose new name the service did not take waits before saying it again. */
const RENAME_AGAIN_MS = 15 * 60_000;
/** How often a hub whose key the service did not know asks again, until the service knows it or a day is up. */
const KEY_REFUSED_ASK_MS = 15 * 60_000;
/**
 * How often a hub that was just linked looks whether it can open its address
 * yet: soon while somebody is likely choosing it on the website, now and
 * then for the rest of the day, and once an hour after that until the offer
 * runs out (`OPENS_ITSELF_FOR_MS`). Every look asks the service, and every
 * linked hub that has not opened yet is looking.
 */
const OPEN_ASK_SOON_MS = 15_000;
const OPEN_ASK_LATER_MS = 5 * 60_000;
const OPEN_ASK_RARELY_MS = 60 * 60_000;
const OPEN_ASK_SOON_FOR_MS = 60 * 60_000;
const OPEN_ASK_LATER_FOR_MS = 24 * 60 * 60_000;

/**
 * What stops the hub opening its address by itself that no amount of
 * waiting changes: somebody at home has to set a password, switch a rule
 * off, or restart Home Screens with other settings or a newer release.
 */
const NEEDS_SOMEBODY_AT_HOME: readonly RemoteAccessRefusal[] = ['blocked', 'doorMoved', 'cannotRun', 'updateNeeded'];

interface Standing {
  hubKey: string;
  at: number;
  reachable: boolean;
  /** The service says it does not know this hub's key, and the hub is still keeping it. */
  keyRefused: boolean;
  step: LinkedStep | null;
  address: string | null;
  website: string | null;
  nextUrl: string | null;
  /** The day this hub's helper stops working, when the service says it is too old. */
  helperStopsOn: string | null;
}

const HELPER_KIND = { pinned: 'fetched', provided: 'provided' } as const;

export function createRemoteAccessController(deps: RemoteAccessDeps): RemoteAccessController {
  /** The code being waited on and the way to stop waiting. */
  let watching: { deviceCode: string; stop: () => void } | null = null;
  let standing: Standing | null = null;
  let standingAsk: Promise<Standing | null> | null = null;
  /** The key the service last said it does not know, and the wait until it is asked again. */
  let refused: { hubKey: string; stop: () => void } | null = null;
  /** The key of the hub waiting to open its address by itself, and the way to stop waiting. */
  let opening: { hubKey: string; stop: () => void } | null = null;
  /**
   * The key of a hub that would open its address by itself and cannot until
   * somebody at home changes something. No clock runs for it: the page being
   * read, the password or the network rule changing, and a restart each try
   * again.
   */
  let held: string | null = null;
  /**
   * The name last sent to the service and the name it kept for it. The two
   * tidy a name a little differently (an emoji cut in half, say), and a name
   * the service has answered is not sent again for that.
   */
  let renamed: { hubKey: string; sent: string; kept: string } | null = null;
  /** When a name the service did not take may be said again. */
  let renameNotBefore = 0;
  /** One change at a time: two presses of a button must not ask for two codes. */
  let turn: Promise<unknown> = Promise.resolve();

  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = turn.then(run, run);
    turn = next.catch(() => {});
    return next;
  }

  function askAgainLater(hubKey: string): void {
    refused?.stop();
    const mine = {
      hubKey,
      stop: deps.later(KEY_REFUSED_ASK_MS, async () => {
        if (refused !== mine) return;
        if (standing?.hubKey === hubKey) standing = { ...standing, at: 0 };
        await standingFor(hubKey).catch(() => {});
      }),
    };
    refused = mine;
  }

  function stopAskingAgain(): void {
    refused?.stop();
    refused = null;
  }

  /**
   * The service says it does not know this hub's key. The address closes at
   * once. The key is kept, and asked about again, for a day: a service that
   * lost track of this hub for a while (its records put back from an older
   * copy) knows it again afterwards, and a key thrown away could only be
   * replaced by linking anew. A hub that really was unlinked on the website,
   * or replaced by another Home Screens, is forgotten once the day is up.
   */
  async function keyRefused(hubKey: string): Promise<'kept' | 'forgotten'> {
    await line.shutDown();
    const now = deps.now();
    // A file that could not be written this once counts nothing: kept, and asked again.
    const refusal = await noteKeyStanding(hubKey, now).catch(() => null);
    if (keyRefusalNow(refusal) === 'forget') {
      stopAskingAgain();
      if (await forgetHubLink(hubKey, 'unlinkedElsewhere')) deps.note?.('unlinkedElsewhere');
      standing = null;
      return 'forgotten';
    }
    askAgainLater(hubKey);
    return 'kept';
  }

  const line = createRemoteLine({ ...deps.line, service: deps.service, now: deps.now, later: deps.later }, {
    async keyRefused(hubKey) {
      if (await keyRefused(hubKey) === 'kept' && standing?.hubKey === hubKey) standing = { ...standing, keyRefused: true };
    },
    askService(hubKey) {
      if (standing?.hubKey === hubKey) standing = { ...standing, at: 0 };
      void standingFor(hubKey).catch(() => {});
    },
  });
  const helper = deps.line.helper ? HELPER_KIND[deps.line.helper.kind] : 'none';

  function stopWaitingToOpen(): void {
    opening?.stop();
    opening = null;
  }

  /**
   * Turns remote access on for a hub that was just linked, with nobody
   * pressing anything: linking is what the family asked for. Until it can be
   * (no address chosen yet, the service out of reach) it looks again later,
   * whether or not the page is open, less and less often, and for a few days
   * at most. After that the page's own button is the way. What only somebody
   * at home can put right (a password still to set) is not waited on by the
   * clock at all.
   */
  async function openAfterLinking(): Promise<void> {
    let file = await readRemoteAccess();
    let outcome: RemoteAccessOutcome | null = null;
    if (stillToOpen(file, deps.now())) {
      outcome = await turnOn(true);
      file = await readRemoteAccess();
    }
    if (!file.linked || !stillToOpen(file, deps.now())) {
      stopWaitingToOpen();
      held = null;
      return;
    }
    if (outcome && !outcome.ok && NEEDS_SOMEBODY_AT_HOME.includes(outcome.refusal)) {
      stopWaitingToOpen();
      held = file.linked.hubKey;
      return;
    }
    held = null;
    waitToOpen(file.linked.hubKey, file.linked.linkedAt);
  }

  function waitToOpen(hubKey: string, linkedAt: number): void {
    opening?.stop();
    // A Pi whose clock has not been set yet can be before the link was made: that counts as soon.
    const age = deps.now() - linkedAt;
    if (age >= OPENS_ITSELF_FOR_MS) {
      opening = null;
      return;
    }
    const pace = age < OPEN_ASK_SOON_FOR_MS ? OPEN_ASK_SOON_MS : age < OPEN_ASK_LATER_FOR_MS ? OPEN_ASK_LATER_MS : OPEN_ASK_RARELY_MS;
    // Never past the end of the offer: the look that falls there finds it over and sets no other.
    opening = { hubKey, stop: deps.later(Math.min(pace, OPENS_ITSELF_FOR_MS - age), () => openOrWait(hubKey, linkedAt)) };
  }

  /** `openAfterLinking`, for when nobody is waiting on how it went: a file that could not be read or written this once is tried again. */
  function openOrWait(hubKey: string, linkedAt: number): Promise<void> {
    return openAfterLinking().catch(() => waitToOpen(hubKey, linkedAt));
  }

  function stopWatching(): void {
    watching?.stop();
    watching = null;
  }

  function watch(deviceCode: string, seconds: number): void {
    stopWatching();
    watching = { deviceCode, stop: deps.later(seconds * 1000, () => ask(deviceCode, seconds)) };
  }

  /** One ask of the service for one code, then whatever its answer calls for. */
  async function ask(deviceCode: string, seconds: number): Promise<void> {
    if (watching?.deviceCode !== deviceCode || !deps.service) return;
    try {
      const file = await readRemoteAccess();
      if (file.linking?.deviceCode !== deviceCode) {
        stopWatching();
        return;
      }
      const answer = await deps.service.pollLink(deviceCode);
      if (answer.ok && answer.status === 'linked') {
        // The key is handed over once. It is kept before anything else is
        // done, and whatever happened meanwhile (a cancel, a new code): the
        // website said yes, so this hub is linked.
        await saveHubLink({ hubKey: answer.hubKey, label: file.linking.label, linkedAt: deps.now(), opensItself: helper !== 'none' });
        standing = null;
        stopWatching();
        deps.note?.('linked');
        await openOrWait(answer.hubKey, deps.now());
        return;
      }
      // Anything short of a key: only if this code is still the one waited on.
      if (watching?.deviceCode !== deviceCode) return;
      if (answer.ok && (answer.status === 'expired' || answer.status === 'refused')) {
        await endPendingLink(deviceCode, answer.status);
        stopWatching();
        return;
      }
      if (answer.ok) {
        watch(deviceCode, answer.interval);
        return;
      }
      if (answer.reason === 'refused' && answer.status !== 429) {
        // The service will not hear this code at all. A new one is the only way on.
        await endPendingLink(deviceCode, 'expired');
        stopWatching();
        return;
      }
      if (deps.now() > file.linking.expiresAt + COLLECT_GRACE_MS) {
        await endPendingLink(deviceCode, 'expired');
        stopWatching();
        return;
      }
      watch(deviceCode, answer.reason === 'refused' ? Math.min(SLOWEST_POLL_SECONDS, seconds * 2) : seconds);
    } catch {
      // The file could not be read or written this once. Ask again in a while.
      if (watching?.deviceCode === deviceCode) watch(deviceCode, seconds);
    }
  }

  /**
   * Keeps the service's name for this hub the family's own. The name was
   * said once, when the hub was linked, so a home renamed since went on
   * under its old name on the website and in every email. Nothing that goes
   * wrong here may stop the hub hearing where it stands.
   */
  async function tellName(hubKey: string, theirs: string | null | undefined): Promise<void> {
    try {
      if (typeof theirs !== 'string' || !deps.service) return;
      const mine = await deps.label();
      let kept = theirs;
      const answered = renamed?.hubKey === hubKey && renamed.sent === mine && renamed.kept === theirs;
      if (mine && mine !== theirs && !answered && deps.now() >= renameNotBefore) {
        const answer = await deps.service.rename(hubKey, mine);
        if (answer.ok) {
          renamed = { hubKey, sent: mine, kept: answer.label };
          kept = answer.label;
        } else {
          renameNotBefore = deps.now() + RENAME_AGAIN_MS;
        }
      }
      // The page says the name the website says.
      await saveHubLabel(hubKey, kept);
    } catch {
      // The file could not be written or the name could not be read this once. The next answer tries again.
    }
  }

  async function resume(): Promise<void> {
    const file = await readRemoteAccess();
    // Waiting on a code needs the service. A hub that was on needs only its helper.
    if (deps.service && file.linking && !file.linked && watching?.deviceCode !== file.linking.deviceCode) {
      watch(file.linking.deviceCode, DEFAULT_POLL_SECONDS);
    }
    if (!file.linked) return;
    if (file.linked.refusedSince !== null) {
      // Nothing is started for a key the service did not know. It is asked about again by the clock, after a restart too.
      if (refused?.hubKey !== file.linked.hubKey) askAgainLater(file.linked.hubKey);
      return;
    }
    if (stillToOpen(file, deps.now()) && opening?.hubKey !== file.linked.hubKey && held !== file.linked.hubKey) {
      waitToOpen(file.linked.hubKey, file.linked.linkedAt);
    }
    await line.resume(file.linked.hubKey, file.access);
  }

  /** Where the service says this linked hub stands, asked at most once every few seconds. */
  async function standingFor(hubKey: string): Promise<Standing | null> {
    if (standing?.hubKey === hubKey && deps.now() - standing.at < STANDING_FRESH_MS) return standing;
    standingAsk ??= (async () => {
      const last = standing?.hubKey === hubKey ? standing : null;
      const answer = deps.service ? await deps.service.hubStanding(hubKey) : null;
      if (answer?.ok) {
        const helperVersion = answer.helper ? await deps.line.helperVersion() : null;
        const knownAgain = refused?.hubKey === hubKey || last?.keyRefused === true;
        if (knownAgain) {
          stopAskingAgain();
          await noteKeyStanding(hubKey, null);
        }
        standing = {
          hubKey, at: deps.now(), reachable: true, keyRefused: false,
          step: linkedStepFrom(answer.next), address: answer.address, website: answer.website, nextUrl: answer.nextUrl,
          helperStopsOn: answer.helper && helperIsOlderThan(answer.helper.oldest, helperVersion) ? answer.helper.until : null,
        };
        await tellName(hubKey, answer.label);
        const step = linkedStepFrom(answer.next);
        await line.heard(hubKey, { subscribed: answer.subscribed, setUp: answer.setUp, ready: step === 'ready', address: answer.address });
        // An address that was open when the service lost track of this hub opens again by itself.
        if (knownAgain) {
          const file = await readRemoteAccess();
          await line.resume(hubKey, file.access);
          // One that was still to open for the first time goes on waiting to.
          if (file.linked && stillToOpen(file, deps.now())) waitToOpen(hubKey, file.linked.linkedAt);
        }
      } else if (answer && answer.reason === 'refused' && answer.code === 'hub.notRecognised') {
        // The service does not know this key: the hub was unlinked on the
        // website, another Home Screens took its place, or the service has
        // lost track of it for now. The line it opened closes either way.
        if (await keyRefused(hubKey) === 'forgotten') return null;
        standing = {
          hubKey, at: deps.now(), reachable: true, keyRefused: true,
          step: last?.step ?? null, address: last?.address ?? null, website: last?.website ?? null, nextUrl: last?.nextUrl ?? null,
          helperStopsOn: last?.helperStopsOn ?? null,
        };
      } else {
        // Not reached. What it said last still shows, marked as not fresh.
        if (refused?.hubKey === hubKey) askAgainLater(hubKey);
        standing = {
          hubKey, at: deps.now(), reachable: false, keyRefused: last?.keyRefused ?? refused?.hubKey === hubKey,
          step: last?.step ?? null, address: last?.address ?? null, website: last?.website ?? null, nextUrl: last?.nextUrl ?? null,
          helperStopsOn: last?.helperStopsOn ?? null,
        };
      }
      return standing;
    })().finally(() => { standingAsk = null; });
    return standingAsk;
  }

  async function facts(): Promise<RemoteAccessLinkFacts> {
    await resume();
    const file = await readRemoteAccess();
    const serviceConfigured = deps.service !== null;
    if (file.linked) {
      const now = await standingFor(file.linked.hubKey);
      // The service stopped knowing the key while it was asked: read again.
      if (!now) return { serviceConfigured, helper, ended: (await readRemoteAccess()).ended, linking: null, linked: null };
      // An address chosen a moment ago opens now, so the page never offers a button for what happens by itself.
      if (now.step === 'ready' && now.reachable && stillToOpen(file, deps.now())) await openAfterLinking();
      // What the service said may have turned remote access off, or it keeps this hub under a new name: read again.
      const after = await readRemoteAccess();
      const access = after.access;
      return {
        serviceConfigured,
        helper,
        ended: null,
        linking: null,
        linked: {
          label: after.linked?.hubKey === file.linked.hubKey ? after.linked.label : file.linked.label,
          reachable: now.reachable,
          keyRefused: now.keyRefused,
          step: now.step,
          address: now.address ?? access?.address ?? null,
          website: now.website ?? deps.siteFallback,
          nextUrl: now.nextUrl,
          helperStopsOn: helper === 'none' ? null : now.helperStopsOn,
          access: line.facts(access),
        },
      };
    }
    if (file.linking) {
      const { userCode, linkUrl, label, expiresAt } = file.linking;
      return {
        serviceConfigured,
        helper,
        ended: null,
        linking: { userCode, linkUrl, label, secondsLeft: Math.max(0, Math.round((expiresAt - deps.now()) / 1000)) },
        linked: null,
      };
    }
    return { serviceConfigured, helper, ended: file.ended, linking: null, linked: null };
  }

  function startLinking(): Promise<RemoteAccessOutcome> {
    return inTurn(async () => {
      if (!deps.service) return { ok: false, refusal: 'serviceUnreachable' };
      const file = await readRemoteAccess();
      if (file.linked) return { ok: false, refusal: 'alreadyLinked' };
      if (file.linking && file.linking.expiresAt > deps.now()) {
        // A second press: the code on the screen is still the code.
        await resume();
        return { ok: true };
      }
      const label = await deps.label();
      const started = await deps.service.startLink(label);
      if (!started.ok) {
        return { ok: false, refusal: started.reason === 'refused' && started.status === 429 ? 'tooMany' : 'serviceUnreachable' };
      }
      const website = started.website ?? deps.siteFallback;
      if (!website) return { ok: false, refusal: 'serviceUnreachable' };
      const now = deps.now();
      await savePendingLink({
        deviceCode: started.deviceCode,
        userCode: started.userCode,
        label,
        linkUrl: `${website}/link?code=${encodeURIComponent(started.userCode)}`,
        startedAt: now,
        expiresAt: now + started.expiresIn * 1000,
      });
      watch(started.deviceCode, started.interval);
      return { ok: true };
    });
  }

  /** Stops waiting on a code and tells the service, so the code on the screen stops working on the website too. Nothing waits on the telling. */
  async function giveUpCode(): Promise<void> {
    const code = (await readRemoteAccess()).linking?.deviceCode;
    stopWatching();
    await cancelPendingLink();
    if (code) void deps.service?.cancelLink(code).catch(() => {});
  }

  function cancelLinking(): Promise<void> {
    return inTurn(giveUpCode);
  }

  function remove(): Promise<RemoteAccessOutcome> {
    return inTurn(async () => {
      const file = await readRemoteAccess();
      if (!file.linked) {
        // Nothing to unlink. A code still being waited on goes too.
        await giveUpCode();
        return { ok: true };
      }
      const { hubKey } = file.linked;
      // The address closes first, whatever the service says next.
      await line.turnOff(hubKey);
      const answer = deps.service ? await deps.service.unlink(hubKey) : null;
      // A key the service no longer knows is already unlinked there.
      const gone = answer !== null && (answer.ok || (answer.reason === 'refused' && answer.status === 401));
      if (!gone) {
        // Nothing is half removed: this is a hub that was turned off, with its link and its helper,
        // and the service is told the address closed as soon as it can be, as after turning off.
        line.letGo(hubKey);
        return { ok: false, refusal: 'stillLinked' };
      }
      await line.remove();
      await forgetHubLink(hubKey, null);
      stopAskingAgain();
      stopWaitingToOpen();
      held = null;
      standing = null;
      return { ok: true };
    });
  }

  /** `byItself` is the hub opening its address after linking: only while that is still to do, and what passes by itself is tried again. */
  function turnOn(byItself = false): Promise<RemoteAccessOutcome> {
    return inTurn(async () => {
      const file = await readRemoteAccess();
      // Turned on or off by a grown-up while this waited its turn.
      if (byItself && !stillToOpen(file, deps.now())) return { ok: true };
      if (!file.linked) return { ok: false, refusal: 'notLinked' };
      const now = await standingFor(file.linked.hubKey);
      if (!now || now.keyRefused) return { ok: false, refusal: 'notLinked' };
      // A service that names a step this release has never heard of is ahead of it.
      if (now.step === 'updateNeeded' && !file.access?.proved) return { ok: false, refusal: 'updateNeeded' };
      // A hub whose address has worked before needs nothing from the website
      // to open it again, so the service being out of reach does not stop it.
      if (!file.access?.proved) {
        if (!now.reachable && now.step === null) return { ok: false, refusal: 'serviceUnreachable' };
        if (now.step !== 'ready') return { ok: false, refusal: 'notReady' };
      } else if (now.step === 'subscribe') {
        return { ok: false, refusal: 'notReady' };
      }
      return line.turnOn(file.linked.hubKey, now.address, byItself);
    });
  }

  function turnOff(): Promise<void> {
    return inTurn(async () => {
      const file = await readRemoteAccess();
      if (!file.linked) return;
      await line.turnOff(file.linked.hubKey);
      // Not waited for: the switch has done its job once the address is closed here.
      line.letGo(file.linked.hubKey);
    });
  }

  /** The password or the network rule changed: closes an address the hub is no longer fit to have open, and opens one that was only waiting on that. */
  async function recheck(): Promise<void> {
    await line.recheck();
    if (held === null) return;
    const file = await readRemoteAccess();
    if (file.linked?.hubKey === held) await openOrWait(file.linked.hubKey, file.linked.linkedAt);
  }

  return { facts, startLinking, cancelLinking, remove, turnOn: () => turnOn(), turnOff, recheck, resume };
}
