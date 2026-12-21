import { getIpAllowlistConfig, passwordStandingForOutside } from './auth';
import { RefusalError } from './refusal';
import { remoteAccess } from './remote-access-runtime';
import { isRemoteRequest } from './remote-request';
import { remoteAccessBlock, type RemoteAccessStatus } from './remote-access-view';
import type { RemoteAccessOutcome } from './remote-access-controller';

/**
 * What the routes under `/api/remote-access` answer and refuse with: the
 * page's whole status, the check that nothing is in the way of linking, and
 * each refusal in the hub's usual shape. The status never holds the hub key
 * or the long code the hub asks the service with.
 */

type Asker = { headers: { get(name: string): string | null } };

async function standing(): Promise<Pick<RemoteAccessStatus, 'password' | 'onlyAllowedNetworks'>> {
  const [password, networks] = await Promise.all([passwordStandingForOutside(), getIpAllowlistConfig()]);
  // The gate only turns anyone away once the list has a network on it.
  return { password, onlyAllowedNetworks: networks.restrictAccess && networks.allowlist.length > 0 };
}

export async function readRemoteAccessStatus(request: Asker): Promise<RemoteAccessStatus> {
  const [where, facts] = await Promise.all([standing(), remoteAccess().facts()]);
  return { ...where, fromOutside: isRemoteRequest(request), ...facts };
}

/** Refuses to start linking while the password or the network rule is in the way. */
export async function refuseWhileBlocked(): Promise<void> {
  const block = remoteAccessBlock(await standing());
  if (block) {
    throw new RefusalError(409, 'remoteAccess.blocked', `Remote access cannot be set up yet (${block}).`);
  }
}

const REFUSALS: Record<Exclude<RemoteAccessOutcome, { ok: true }>['refusal'], { status: number; message: string }> = {
  serviceUnreachable: { status: 503, message: 'The remote access service could not be reached. Nothing changed.' },
  tooMany: { status: 429, message: 'Too many codes were asked for. Wait a few minutes and try again.' },
  alreadyLinked: { status: 409, message: 'This Home Screens is already linked.' },
};

/** Turns a refused change into the hub's refusal; a change that went through passes. */
export function refuseUnlessDone(outcome: RemoteAccessOutcome): void {
  if (outcome.ok) return;
  const { status, message } = REFUSALS[outcome.refusal];
  throw new RefusalError(status, `remoteAccess.${outcome.refusal}`, message);
}
