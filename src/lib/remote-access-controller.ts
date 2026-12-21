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
  cancelPendingLink, endPendingLink, forgetHubLink, readRemoteAccess, saveHubLink, savePendingLink,
} from './remote-access-data';
import { linkedStepFrom, type LinkedStep, type RemoteAccessStatus } from './remote-access-view';
import type { RemoteService } from './remote-service';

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
}

/** The part of the page's status that comes from the link itself. */
export type RemoteAccessLinkFacts = Pick<RemoteAccessStatus, 'serviceConfigured' | 'ended' | 'linking' | 'linked'>;

export type RemoteAccessRefusal =
  /** The service could not be asked. Nothing changed. */
  | 'serviceUnreachable'
  /** The service is turning this hub's network away for asking too often. */
  | 'tooMany'
  /** Linking was asked for on a hub that is linked. */
  | 'alreadyLinked';

export type RemoteAccessOutcome = { ok: true } | { ok: false; refusal: RemoteAccessRefusal };

export interface RemoteAccessController {
  facts(): Promise<RemoteAccessLinkFacts>;
  startLinking(): Promise<RemoteAccessOutcome>;
  cancelLinking(): Promise<void>;
  remove(): Promise<RemoteAccessOutcome>;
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

interface Standing {
  hubKey: string;
  at: number;
  reachable: boolean;
  step: LinkedStep | null;
  address: string | null;
  website: string | null;
}

export function createRemoteAccessController(deps: RemoteAccessDeps): RemoteAccessController {
  /** The code being waited on and the way to stop waiting. */
  let watching: { deviceCode: string; stop: () => void } | null = null;
  let standing: Standing | null = null;
  let standingAsk: Promise<Standing | null> | null = null;
  /** One change at a time: two presses of a button must not ask for two codes. */
  let turn: Promise<unknown> = Promise.resolve();

  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = turn.then(run, run);
    turn = next.catch(() => {});
    return next;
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
        await saveHubLink({ hubKey: answer.hubKey, label: file.linking.label, linkedAt: deps.now() });
        standing = null;
        stopWatching();
        deps.note?.('linked');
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

  async function resume(): Promise<void> {
    if (!deps.service) return;
    const file = await readRemoteAccess();
    if (file.linking && !file.linked && watching?.deviceCode !== file.linking.deviceCode) {
      watch(file.linking.deviceCode, DEFAULT_POLL_SECONDS);
    }
  }

  /** Where the service says this linked hub stands, asked at most once every few seconds. */
  async function standingFor(hubKey: string): Promise<Standing | null> {
    if (standing?.hubKey === hubKey && deps.now() - standing.at < STANDING_FRESH_MS) return standing;
    standingAsk ??= (async () => {
      const last = standing?.hubKey === hubKey ? standing : null;
      const answer = deps.service ? await deps.service.hubStanding(hubKey) : null;
      if (answer?.ok) {
        standing = {
          hubKey, at: deps.now(), reachable: true,
          step: linkedStepFrom(answer.next), address: answer.address, website: answer.website,
        };
      } else if (answer && answer.reason === 'refused' && answer.status === 401) {
        // The service no longer knows this key: the hub was unlinked on the
        // website, or another Home Screens took its place. The key is dead.
        if (await forgetHubLink(hubKey, 'unlinkedElsewhere')) deps.note?.('unlinkedElsewhere');
        standing = null;
        return null;
      } else {
        // Not reached. What it said last still shows, marked as not fresh.
        standing = {
          hubKey, at: deps.now(), reachable: false,
          step: last?.step ?? null, address: last?.address ?? null, website: last?.website ?? null,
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
      if (!now) return { serviceConfigured, ended: (await readRemoteAccess()).ended, linking: null, linked: null };
      return {
        serviceConfigured,
        ended: null,
        linking: null,
        linked: {
          label: file.linked.label,
          reachable: now.reachable,
          step: now.step,
          address: now.address,
          website: now.website ?? deps.siteFallback,
        },
      };
    }
    if (file.linking) {
      const { userCode, linkUrl, label, expiresAt } = file.linking;
      return {
        serviceConfigured,
        ended: null,
        linking: { userCode, linkUrl, label, secondsLeft: Math.max(0, Math.round((expiresAt - deps.now()) / 1000)) },
        linked: null,
      };
    }
    return { serviceConfigured, ended: file.ended, linking: null, linked: null };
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

  function cancelLinking(): Promise<void> {
    return inTurn(async () => {
      stopWatching();
      await cancelPendingLink();
    });
  }

  function remove(): Promise<RemoteAccessOutcome> {
    return inTurn(async () => {
      const file = await readRemoteAccess();
      if (!file.linked) {
        // Nothing to unlink. A code still being waited on goes too.
        stopWatching();
        await cancelPendingLink();
        return { ok: true };
      }
      if (!deps.service) return { ok: false, refusal: 'serviceUnreachable' };
      const answer = await deps.service.unlink(file.linked.hubKey);
      // A key the service no longer knows is already unlinked there.
      const gone = answer.ok || (answer.reason === 'refused' && answer.status === 401);
      if (!gone) return { ok: false, refusal: 'serviceUnreachable' };
      await forgetHubLink(file.linked.hubKey, null);
      standing = null;
      return { ok: true };
    });
  }

  return { facts, startLinking, cancelLinking, remove, resume };
}
