/**
 * Remote access offered because a grown-up said so on this hub, and not
 * because whoever installed it set `HS_REMOTE_ACCESS`.
 *
 * A family asked to try remote access gets a link to their own editor
 * (`/editor?plus=on`). Saying yes there writes `data/remote-access-offer.json`,
 * and from then on this hub offers remote access as if the setting were
 * there: every surface and route still asks `remoteAccessOffered`, which
 * reads the environment, so what is kept here is put into the environment,
 * once when the server starts and once when the grown-up says yes.
 *
 * It only ever turns the offer on. A hub whose installer set the address of
 * the service keeps that address; one that has none gets ours.
 */
import { createJsonStore } from './json-store';
import { remoteAccessOffered } from './remote-access-offer';

/** Where the service answers for a hub that was told to offer remote access and nothing else. */
const OUR_REMOTE_SERVICE_URL = 'https://account.homescreens.dev';

interface KeptOffer {
  on: true;
  /** When a grown-up said yes, in milliseconds. */
  at: number;
}

const store = createJsonStore<KeptOffer | null>({ path: 'data/remote-access-offer.json', defaultValue: null });

type Env = Record<string, string | undefined>;

/** Makes the environment say what the file says. Never takes anything out of it. */
function offerIn(env: Env): void {
  env.HS_REMOTE_ACCESS = '1';
  if (!env.HS_REMOTE_SERVICE_URL?.trim()) env.HS_REMOTE_SERVICE_URL = OUR_REMOTE_SERVICE_URL;
}

/**
 * At the start of the server, before anything asks whether remote access is
 * offered: a yes kept from before counts again. A file that cannot be read
 * is no yes.
 */
export async function takeUpKeptOffer(env: Env = process.env): Promise<void> {
  const kept = await store.read().catch(() => null);
  if (kept?.on === true) offerIn(env);
}

/**
 * A grown-up said yes. Kept first, so a hub that restarts a moment later
 * still offers it. Answers false when this hub offered remote access
 * already and nothing was written.
 */
export async function keepOffer(now: number, env: Env = process.env): Promise<boolean> {
  if (remoteAccessOffered(env)) return false;
  await store.write({ on: true, at: now });
  offerIn(env);
  return true;
}
