/**
 * Asks the family's account now and then which of the phones that came in
 * through it have been signed out there since, and signs those out here too.
 * So "Remove" and "Sign out everywhere" on the account's website reach the
 * phones that are already in.
 *
 * Only a clear answer signs anybody out. A service that is out of reach, or
 * a hub it no longer knows, says nothing about the phones.
 */
import { audit } from './audit';
import { logger } from './logger';
import { removePhone } from './phone-keys';
import { phoneKeysFile } from './phone-keys-file';
import { linkedService } from './remote-access-link';
import { createRemoteService, type ServiceFetch } from './remote-service';
import { askService } from './remote-service-fetch';

const log = logger('phone-sign-in-check');

const EVERY_MS = 15 * 60_000;
const ASK_TIMEOUT_MS = 8_000;

/**
 * The most sign-ins the service takes in one ask. Its own number, not this
 * hub's: however many phones a hub lets in, it asks in pieces of this size,
 * or the service would refuse the whole question and nobody would ever be
 * signed out.
 */
export const SIGN_INS_PER_ASK = 50;

const realFetch: ServiceFetch = (url, init) => askService(url, init, ASK_TIMEOUT_MS);

/** A list as pieces of at most `size`, in order. */
function inPieces<T>(list: readonly T[], size: number): T[][] {
  const pieces: T[][] = [];
  for (let at = 0; at < list.length; at += size) pieces.push(list.slice(at, at + size));
  return pieces;
}

export async function checkPhoneSignIns(): Promise<void> {
  try {
    const signIns = [...new Set(phoneKeysFile().phones.map((phone) => phone.signIn).filter((signIn) => signIn !== null))];
    if (signIns.length === 0) return;
    const hub = await linkedService();
    if (!hub) return;
    const service = createRemoteService(hub.serviceUrl, realFetch);
    for (const piece of inPieces(signIns, SIGN_INS_PER_ASK)) {
      const answer = await service.endedSignIns(hub.hubKey, piece);
      if (!answer.ok) {
        // Said out loud: a service that keeps refusing means nobody removed on the account is ever signed out here.
        if (answer.reason === 'refused') log.warn(`the account would not say which phones are still signed in (${answer.code}); trying again later`);
        return;
      }
      // Looked up again: a phone may have signed in to the account anew while the service was answering.
      for (const phone of phoneKeysFile().phones.filter(({ signIn }) => signIn !== null && answer.ended.includes(signIn))) {
        await removePhone(phone.id, { forGood: true });
        audit({ action: 'phone_signed_out', phone: phone.id, through: 'account' });
      }
    }
  } catch (error) {
    log.warn('could not ask the account which phones are still signed in; trying again later', error);
  }
}

const key = Symbol.for('home-screens.phone-sign-in-check.v1');
const globals = globalThis as typeof globalThis & { [key]?: ReturnType<typeof setInterval> };

/** Called once by the boot hook. Only the first call starts anything. */
export function startPhoneSignInCheck(): void {
  if (globals[key]) return;
  globals[key] = setInterval(() => { void checkPhoneSignIns(); }, EVERY_MS);
  globals[key].unref();
  void checkPhoneSignIns();
}
