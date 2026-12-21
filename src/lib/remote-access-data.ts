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
}

/**
 * How the last link ended, for the one notice the page shows until the next
 * try: the code ran out, somebody said no on the website, or the service
 * stopped knowing this hub (unlinked from the website, or another Home
 * Screens took its place).
 */
export type LinkEnding = 'expired' | 'refused' | 'unlinkedElsewhere';

export interface RemoteAccessFile {
  linking: PendingLink | null;
  linked: HubLink | null;
  ended: LinkEnding | null;
}

const EMPTY: RemoteAccessFile = { linking: null, linked: null, ended: null };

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
  const file = raw as { linking?: Partial<PendingLink> | null; linked?: Partial<HubLink> | null; ended?: unknown };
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
      }
    : null;
  const ended = file.ended === 'expired' || file.ended === 'refused' || file.ended === 'unlinkedElsewhere' ? file.ended : null;
  return { linking, linked, ended };
}

export async function readRemoteAccess(): Promise<RemoteAccessFile> {
  return clean(await store.read());
}

/** A new code is on the screen. Whatever the last try ended with is forgotten. */
export async function savePendingLink(linking: PendingLink): Promise<void> {
  await store.updateAtomic((before) => ({ ...clean(before), linking, ended: null }));
}

/**
 * The website said yes: keep the key. A key always wins, whatever else the
 * file held, since the service hands it over once and never again.
 */
export async function saveHubLink(linked: HubLink): Promise<void> {
  await store.updateAtomic(() => ({ linking: null, linked, ended: null }));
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
    return { ...file, linked: null, ended };
  });
  return was;
}
