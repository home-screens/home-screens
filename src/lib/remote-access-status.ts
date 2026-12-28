import { outsideSignInPausedUntil } from './outside-sign-in';
import { RefusalError } from './refusal';
import { outsideStanding as standing, remoteAccess } from './remote-access-runtime';
import { isRemoteRequest } from './remote-request';
import { remoteAccessBlock, type RemoteAccessStatus } from './remote-access-view';
import type { RemoteAccessOutcome } from './remote-access-controller';
import { getHostCapabilities } from './host-capabilities';
import { SERVICE_DOOR_PORT } from './remote-helper-routing';

/**
 * What the routes under `/api/remote-access` answer and refuse with: the
 * page's whole status, the check that nothing is in the way of linking, and
 * each refusal in the hub's usual shape. The status never holds the hub key
 * or the long code the hub asks the service with.
 */

type Asker = { headers: { get(name: string): string | null } };

export async function readRemoteAccessStatus(request: Asker): Promise<RemoteAccessStatus> {
  // A password or network change answers before remote access has been turned
  // off for it. The page never reads the moment in between.
  await remoteAccess().recheck().catch(() => {});
  const [where, facts] = await Promise.all([standing(), remoteAccess().facts()]);
  // Only when it ends: how many tried, and from where, is nobody's to read here.
  return {
    ...where, fromOutside: isRemoteRequest(request), signInPausedUntil: outsideSignInPausedUntil(),
    canUpdateItself: getHostCapabilities().selfUpdate, ...facts,
  };
}

/** Refuses to start linking while the password or the network rule is in the way of remote access. */
export async function refuseWhileBlocked(): Promise<void> {
  const block = remoteAccessBlock(await standing());
  // A computer the helper cannot run on links for backup storage alone, and nothing comes in from outside.
  if (block && (await remoteAccess().facts()).helper !== 'none') {
    throw new RefusalError(409, 'remoteAccess.blocked', `Remote access cannot be set up yet (${block}).`);
  }
}

const REFUSALS: Record<Exclude<RemoteAccessOutcome, { ok: true }>['refusal'], { status: number; message: string }> = {
  serviceUnreachable: { status: 503, message: 'The remote access service could not be reached. Nothing changed.' },
  stillLinked: { status: 503, message: 'The remote access service could not be reached, so this Home Screens is still linked. Its address is off. Try again in a little while.' },
  tooMany: { status: 429, message: 'Too many codes were asked for. Wait a few minutes and try again.' },
  alreadyLinked: { status: 409, message: 'This Home Screens is already linked.' },
  notLinked: { status: 409, message: 'This Home Screens is not linked to an account.' },
  notReady: { status: 409, message: 'Remote access needs a subscription and an address chosen on the website first.' },
  updateNeeded: { status: 409, message: 'This Home Screens needs an update before remote access can be turned on.' },
  doorMoved: { status: 409, message: `Remote access only works with the door for outside on port ${SERVICE_DOOR_PORT}. Take HS_REMOTE_PORT out of this Home Screens' settings file and restart it.` },
  cannotRun: { status: 409, message: 'This computer does not have both of the remote access helpers.' },
  blocked: { status: 409, message: 'Remote access cannot be turned on yet: the password or "Only allow these networks" is in the way.' },
};

/** Turns a refused change into the hub's refusal; a change that went through passes. */
export function refuseUnlessDone(outcome: RemoteAccessOutcome): void {
  if (outcome.ok) return;
  const { status, message } = REFUSALS[outcome.refusal];
  throw new RefusalError(status, `remoteAccess.${outcome.refusal}`, message);
}
