import { readRemoteAccess } from './remote-access-data';
import { remoteAccessOffered, remoteServiceUrl } from './remote-access-offer';

/** Where the service is and the key this hub proves itself with, or null on a hub that is not linked or does not offer remote access. */
export async function linkedService(): Promise<{ serviceUrl: string; hubKey: string } | null> {
  if (!remoteAccessOffered()) return null;
  const serviceUrl = remoteServiceUrl();
  if (!serviceUrl) return null;
  const { linked } = await readRemoteAccess();
  return linked ? { serviceUrl, hubKey: linked.hubKey } : null;
}
