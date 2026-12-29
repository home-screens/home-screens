import { createJsonStore } from './json-store';

/**
 * `data/remote-access.json`: this hub's link to the remote access service.
 * While a grown-up is linking it holds the code on the screen and the long
 * code the hub asks the service with; once linked it holds the hub key, the
 * one thing that proves this hub to the service.
 *
 * Mode 600 and never sent anywhere: no route answers the hub key or the long
 * code, and nothing logs them. Not part of any backup and never restored: a
 * key belongs to the one hub the service handed it to, so a rebuilt hub links
 * again with a new code, which also retires the old key.
 *
 * Nothing is written here until a grown-up starts linking, so a hub that
 * never uses remote access never has the file.
 */

/** A link a grown-up has started and not finished. */
export interface PendingLink {
  /** For the service alone. Never shown, never answered by a route. */
  deviceCode: string;
  /** The code on the screen, as `ABCD-2345`. */
  userCode: string;
  /** What this Home Screens is called on the website's confirm step. */
  label: string;
  /** The website's page for typing the code, with the code already in it. */
  linkUrl: string;
  startedAt: number;
  expiresAt: number;
}

/** The link once the website has said yes. */
export interface HubLink {
  /** Proves this hub to the service. Never shown, never answered by a route. */
  hubKey: string;
  label: string;
  linkedAt: number;
  /**
   * When the service first said it does not know this key, or null while it
   * knows it. While it is set nothing is started for this key, and the page
   * says so.
   */
  refusedSince: number | null;
  /**
   * How long the service has gone on not knowing the key, as this hub saw it
   * happen, and when it last said so. The key is given up once that adds up
   * to a day (`keyRefusedAgain`, `keyRefusalNow`). Both are nothing while
   * the service knows the key.
   */
  refusedSeenMs: number;
  refusedLastAt: number | null;
  /**
   * The hub turns remote access on by itself once it can, because it was
   * linked to do just that. Read through `stillToOpen`, which knows when
   * that is over: the first time it is turned on or off, or a few days after
   * linking.
   */
  opensItself: boolean;
}

/**
 * How long after linking a hub goes on offering to open its address by
 * itself. Three days: long enough for a family that links on a Friday
 * evening and chooses its address over the weekend, and short enough that
 * whoever linked still remembers the page saying it would. After that the
 * address opens only when a grown-up at home presses the button, so a hub
 * linked months ago is never opened by a choice made on the website alone.
 */
export const OPENS_ITSELF_FOR_MS = 3 * 24 * 60 * 60_000;

/** How long a key the service says it does not know is kept, and asked about again, before the hub gives the link up. */
const KEY_REFUSED_FORGET_MS = 24 * 60 * 60_000;
/**
 * The most one refusal adds to that day, however long the clock says it has
 * been since the one before. The hub asks every quarter of an hour, so an
 * honest gap is well under this.
 */
const KEY_REFUSED_STEP_MS = 60 * 60_000;

/** A key's refusals so far: when the first was noted, how long they have been seen to last, and when the last one was. */
export interface KeyRefusal {
  since: number;
  seenMs: number;
  lastAt: number;
}

/**
 * A key's refusals with one more, at `now`. The day a refused key is kept is
 * counted in refusals this hub saw, never as the difference between two
 * readings of the clock: a Pi has no clock of its own, and starts at the time
 * it was last turned off until the network tells it better. So a clock that
 * jumps forward a day adds an hour at most and not the whole day, one that
 * goes back adds nothing, and a first refusal stamped in the future is moved
 * to now. A hub that was off for a week has not seen a week of refusals
 * either: the service has to say no for a day of this hub running.
 */
export function keyRefusedAgain(before: KeyRefusal | null, now: number): KeyRefusal {
  if (!before) return { since: now, seenMs: 0, lastAt: now };
  const gap = now - before.lastAt;
  return {
    since: Math.min(before.since, now),
    seenMs: before.seenMs + Math.max(0, Math.min(gap, KEY_REFUSED_STEP_MS)),
    lastAt: now,
  };
}

/** What to do with a key the service has just refused again: go on keeping it, or give the link up. */
export function keyRefusalNow(refusal: KeyRefusal | null): 'keep' | 'forget' {
  return refusal !== null && refusal.seenMs >= KEY_REFUSED_FORGET_MS ? 'forget' : 'keep';
}

/**
 * How the last link ended, for the one notice the page shows until the next
 * try: the code ran out, somebody said no on the website, or the service
 * stopped knowing this hub (unlinked from the website, or another Home
 * Screens took its place).
 */
export type LinkEnding = 'expired' | 'refused' | 'unlinkedElsewhere';

/** Why remote access turned itself off. A grown-up turns it back on once the reason is gone. */
export type AccessStop =
  /** The password was removed, or changed to one that is not fit for outside. */
  | 'password'
  /** "Only allow these networks" was switched on. */
  | 'networks'
  /** The subscription ended. */
  | 'subscription'
  /** The service closed the address (from the website, or because it had to). */
  | 'closedByService'
  /** The helper was told to send visitors somewhere other than this hub's door for outside. */
  | 'badRouting';

/** The steps of turning on, in order. Each is a state the page shows. */
export type TurnOnStep = 'setUp' | 'fetch' | 'check' | 'start' | 'try';

export type TurnOnProblem =
  /** The service could not be asked. */
  | 'unreachable'
  /** The service is turning this hub away for asking too often. */
  | 'tooMany'
  /** The service is still making this hub's line from an earlier ask. It passes in a few minutes. */
  | 'busy'
  /** The service has nothing this release can use: this Home Screens needs an update. */
  | 'updateNeeded'
  /** The door for outside is not on the port the service sends visitors to. */
  | 'doorMoved'
  /** The family has no address yet. */
  | 'noAddress'
  /** The helper's download stopped part way. */
  | 'download'
  /** The helper that arrived, or the one on the hub, is not the real one. It was deleted. */
  | 'notReal'
  /** The hub could not keep a file it needs. */
  | 'storage'
  /** Something else on this computer has the door's port. */
  | 'doorTaken'
  /** The helper will not start on this computer. */
  | 'wontRun'
  /** The helper started and never connected. */
  | 'notConnected'
  /** The address did not lead back to this hub. */
  | 'notAnswering';

/** Whether a linked hub's address is meant to be open, and how the last try at opening it went. */
export interface AccessState {
  /** A grown-up turned remote access on and has not turned it off. */
  wanted: boolean;
  /** Why the hub turned it off by itself, until it is turned on again. */
  stopped: AccessStop | null;
  /** The step turning on stopped at, until "Try again". */
  failed: { step: TurnOnStep; problem: TurnOnProblem } | null;
  /** The address has been seen to lead back to this hub at least once. */
  proved: boolean;
  /** The family's address as the service last gave it. */
  address: string | null;
  /**
   * The hub is opening the address with nobody at home having pressed
   * anything (just linked, a subscription renewed, an address changed on the
   * website), so what passes by itself is tried again. Kept here so a
   * restart part way goes on being as patient.
   */
  byItself: boolean;
  /**
   * The hub closed the address and the service has not heard: it still holds
   * the line, and would call this Home Screens offline. Asked again until it
   * answers.
   */
  cutOffOwed: boolean;
}

export const ACCESS_OFF: AccessState = { wanted: false, stopped: null, failed: null, proved: false, address: null, byItself: false, cutOffOwed: false };

export interface RemoteAccessFile {
  linking: PendingLink | null;
  linked: HubLink | null;
  ended: LinkEnding | null;
  /** Absent on a hub where remote access was never turned on. */
  access: AccessState | null;
}

const EMPTY: RemoteAccessFile = { linking: null, linked: null, ended: null, access: null };

const STOPS: readonly AccessStop[] = ['password', 'networks', 'subscription', 'closedByService', 'badRouting'];
const STEPS: readonly TurnOnStep[] = ['setUp', 'fetch', 'check', 'start', 'try'];
const PROBLEMS: readonly TurnOnProblem[] = ['unreachable', 'tooMany', 'busy', 'updateNeeded', 'doorMoved', 'noAddress', 'download', 'notReal', 'storage', 'doorTaken', 'wontRun', 'notConnected', 'notAnswering'];

function cleanAccess(raw: unknown): AccessState | null {
  if (!raw || typeof raw !== 'object') return null;
  const access = raw as { wanted?: unknown; stopped?: unknown; failed?: { step?: unknown; problem?: unknown } | null; proved?: unknown; address?: unknown; byItself?: unknown; cutOffOwed?: unknown };
  const failed = access.failed && STEPS.includes(access.failed.step as TurnOnStep) && PROBLEMS.includes(access.failed.problem as TurnOnProblem)
    ? { step: access.failed.step as TurnOnStep, problem: access.failed.problem as TurnOnProblem }
    : null;
  return {
    wanted: access.wanted === true,
    stopped: STOPS.includes(access.stopped as AccessStop) ? (access.stopped as AccessStop) : null,
    failed,
    proved: access.proved === true,
    address: isText(access.address) ? access.address : null,
    byItself: access.byItself === true,
    cutOffOwed: access.cutOffOwed === true,
  };
}

const store = createJsonStore<RemoteAccessFile>({
  path: 'data/remote-access.json',
  defaultValue: EMPTY,
  chmod: 0o600,
  // A missing file is a hub that never linked; one that is there but
  // unreadable throws, so a damaged key is never mistaken for no key.
  errorHandling: 'throw-corrupt',
});

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== '';
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** What the file says, with anything that is not the shape above read as absent. */
function clean(raw: unknown): RemoteAccessFile {
  if (!raw || typeof raw !== 'object') return EMPTY;
  const file = raw as { linking?: Partial<PendingLink> | null; linked?: Partial<HubLink> | null; ended?: unknown; access?: unknown };
  const linking = file.linking && isText(file.linking.deviceCode) && isText(file.linking.userCode)
    && isText(file.linking.linkUrl) && isTime(file.linking.startedAt) && isTime(file.linking.expiresAt)
    ? {
        deviceCode: file.linking.deviceCode,
        userCode: file.linking.userCode,
        label: isText(file.linking.label) ? file.linking.label : '',
        linkUrl: file.linking.linkUrl,
        startedAt: file.linking.startedAt,
        expiresAt: file.linking.expiresAt,
      }
    : null;
  const linked = file.linked && isText(file.linked.hubKey)
    ? {
        hubKey: file.linked.hubKey,
        label: isText(file.linked.label) ? file.linked.label : '',
        linkedAt: isTime(file.linked.linkedAt) ? file.linked.linkedAt : 0,
        refusedSince: isTime(file.linked.refusedSince) ? file.linked.refusedSince : null,
        refusedSeenMs: isTime(file.linked.refusedSince) && isTime(file.linked.refusedSeenMs) ? file.linked.refusedSeenMs : 0,
        refusedLastAt: isTime(file.linked.refusedSince) && isTime(file.linked.refusedLastAt) ? file.linked.refusedLastAt : null,
        opensItself: file.linked.opensItself === true,
      }
    : null;
  const ended = file.ended === 'expired' || file.ended === 'refused' || file.ended === 'unlinkedElsewhere' ? file.ended : null;
  // Only a linked hub has an address to open.
  return { linking, linked, ended, access: linked ? cleanAccess(file.access) : null };
}

export async function readRemoteAccess(): Promise<RemoteAccessFile> {
  return clean(await store.read());
}

/**
 * Whether this hub still has to turn remote access on by itself after being
 * linked. Over for good the first time it is turned on or off, by the hub or
 * by a grown-up: either writes `access`. Over as well once the link is a few
 * days old (`OPENS_ITSELF_FOR_MS`): from then the page offers the button. A
 * clock that reads earlier than the link was made (a Pi before the network
 * has set it) counts as just linked.
 */
export function stillToOpen(file: RemoteAccessFile, now: number): boolean {
  return file.linked?.opensItself === true && file.linked.refusedSince === null && file.access === null
    && now - file.linked.linkedAt < OPENS_ITSELF_FOR_MS;
}

/** A new code is on the screen. Whatever the last try ended with is forgotten. */
export async function savePendingLink(linking: PendingLink): Promise<void> {
  await store.updateAtomic((before) => ({ ...clean(before), linking, ended: null }));
}

/**
 * The website said yes: keep the key. A key always wins, whatever else the
 * file held, since the service hands it over once and never again.
 */
export async function saveHubLink({ opensItself = false, ...linked }: Pick<HubLink, 'hubKey' | 'label' | 'linkedAt'> & { opensItself?: boolean }): Promise<void> {
  await store.updateAtomic(() => ({ linking: null, linked: { ...linked, ...KEY_KNOWN, opensItself }, ended: null, access: null }));
}

/** The service keeps this hub under another name now. Nothing changes for any other key. */
export async function saveHubLabel(hubKey: string, label: string): Promise<void> {
  await store.updateAtomic((before) => {
    const file = clean(before);
    if (file.linked?.hubKey !== hubKey || file.linked.label === label) return before;
    return { ...file, linked: { ...file.linked, label } };
  });
}

/**
 * The link with this long code is over without a key. Answers false, and
 * changes nothing, when that code is no longer the one being waited on (a
 * grown-up cancelled, or asked for a new code, while the service was
 * answering).
 */
export async function endPendingLink(deviceCode: string, ended: LinkEnding | null): Promise<boolean> {
  let was = false;
  await store.updateAtomic((before) => {
    const file = clean(before);
    if (file.linking?.deviceCode !== deviceCode) return before;
    was = true;
    return { ...file, linking: null, ended };
  });
  return was;
}

/** A grown-up cancelled: no code is waited on any more. */
export async function cancelPendingLink(): Promise<void> {
  await store.updateAtomic((before) => {
    const file = clean(before);
    return file.linking ? { ...file, linking: null, ended: null } : before;
  });
}

/**
 * The hub is no longer linked: the key with this value is forgotten. Answers
 * false when another key has taken its place meanwhile, which is left alone.
 */
export async function forgetHubLink(hubKey: string, ended: LinkEnding | null): Promise<boolean> {
  let was = false;
  await store.updateAtomic((before) => {
    const file = clean(before);
    if (file.linked?.hubKey !== hubKey) return before;
    was = true;
    return { ...file, linked: null, ended, access: null };
  });
  return was;
}

const KEY_KNOWN = { refusedSince: null, refusedSeenMs: 0, refusedLastAt: null } as const;

/**
 * Notes what the service just said about this key: `refusedAt` when it did
 * not know it, null when it did. Answers its refusals so far (null once it
 * is known again, or when that key is no longer the hub's), which
 * `keyRefusalNow` reads. Every refusal is written, since each one counts.
 */
export async function noteKeyStanding(hubKey: string, refusedAt: number | null): Promise<KeyRefusal | null> {
  let refusal: KeyRefusal | null = null;
  await store.updateAtomic((before) => {
    const file = clean(before);
    if (file.linked?.hubKey !== hubKey) return before;
    const { refusedSince, refusedSeenMs, refusedLastAt } = file.linked;
    if (refusedAt === null) return refusedSince === null ? before : { ...file, linked: { ...file.linked, ...KEY_KNOWN } };
    refusal = keyRefusedAgain(refusedSince === null ? null : { since: refusedSince, seenMs: refusedSeenMs, lastAt: refusedLastAt ?? refusedSince }, refusedAt);
    return { ...file, linked: { ...file.linked, refusedSince: refusal.since, refusedSeenMs: refusal.seenMs, refusedLastAt: refusal.lastAt } };
  });
  return refusal;
}

/**
 * Changes whether the address is meant to be open, for the hub linked with
 * this key. Answers what it is now, or null (and changes nothing) when that
 * key is no longer the hub's.
 */
export async function updateAccess(hubKey: string, change: (before: AccessState) => AccessState): Promise<AccessState | null> {
  let after: AccessState | null = null;
  await store.updateAtomic((before) => {
    const file = clean(before);
    if (file.linked?.hubKey !== hubKey) return before;
    after = change(file.access ?? ACCESS_OFF);
    return { ...file, access: after };
  });
  return after;
}
