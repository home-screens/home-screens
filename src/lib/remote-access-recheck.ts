import { after } from 'next/server';
import { remoteAccessOffered } from './remote-access-offer';

/**
 * Called after the password or "Only allow these networks" has changed.
 * Remote access turns itself off, and says why on its page, when the hub is
 * no longer fit to be open from outside. On a hub that does not offer remote
 * access nothing is loaded and nothing happens.
 */
async function recheckRemoteAccess(): Promise<void> {
  if (!remoteAccessOffered()) return;
  try {
    const { remoteAccess } = await import('./remote-access-runtime');
    await remoteAccess().recheck();
  } catch {
    // The hub looks again by itself within a few seconds while remote access is on.
  }
}

/**
 * The same, once the request under way has been answered. Turning remote
 * access off closes the door, and a grown-up who made the change from
 * outside came in through that door: they get their answer first. Nothing
 * is left open meanwhile, since the door itself asks about the password on
 * every request.
 */
export function recheckRemoteAccessOnceAnswered(): void {
  if (!remoteAccessOffered()) return;
  try {
    after(recheckRemoteAccess);
  } catch {
    // Not inside a request: there is no answer to wait for.
    void recheckRemoteAccess();
  }
}

/**
 * Whether a family's address is open, being opened, or waiting on "Try
 * again": what a change to the password or the network rule would close.
 * Read from the hub's own file, so asking starts nothing.
 */
export async function remoteAccessIsWanted(): Promise<boolean> {
  if (!remoteAccessOffered()) return false;
  try {
    const { readRemoteAccess } = await import('./remote-access-data');
    const file = await readRemoteAccess();
    return file.linked !== null && file.access?.wanted === true;
  } catch {
    return false;
  }
}

/** What a save is refused with (409) until the grown-up has agreed to remote access being turned off by it. */
export const WOULD_CLOSE_REMOTE_ACCESS = 'remote_access_would_close';
