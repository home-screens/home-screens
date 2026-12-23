/**
 * Asks the family's account now and then which of the phones that came in
 * through it have been signed out there since, and signs those out here too.
 * So "Remove" and "Sign out everywhere" on the account's website reach the
 * phones that are already in.
 *
 * Only a clear answer signs anybody out. A service that is out of reach, or
 * a hub it no longer knows, says nothing about the phones.
 */
import { fetchWithTimeout } from './api-utils';
import { audit } from './audit';
import { logger } from './logger';
import { removePhone } from './phone-keys';
import { phoneKeysFile } from './phone-keys-file';
import { linkedService } from './remote-access-link';
import { createRemoteService, type ServiceFetch } from './remote-service';

const log = logger('phone-sign-in-check');

const EVERY_MS = 15 * 60_000;
const ASK_TIMEOUT_MS = 8_000;

const realFetch: ServiceFetch = (url, init) => fetchWithTimeout(url, { ...init, timeout: ASK_TIMEOUT_MS, retries: 0, cache: 'no-store', redirect: 'error' });

export async function checkPhoneSignIns(): Promise<void> {
  try {
    const signIns = [...new Set(phoneKeysFile().phones.map((phone) => phone.signIn).filter((signIn) => signIn !== null))];
    if (signIns.length === 0) return;
    const hub = await linkedService();
    if (!hub) return;
    const answer = await createRemoteService(hub.serviceUrl, realFetch).endedSignIns(hub.hubKey, signIns);
    if (!answer.ok) return;
    // Looked up again: a phone may have signed in to the account anew while the service was answering.
    for (const phone of phoneKeysFile().phones.filter(({ signIn }) => signIn !== null && answer.ended.includes(signIn))) {
      await removePhone(phone.id, { forGood: true });
      audit({ action: 'phone_signed_out', phone: phone.id, through: 'account' });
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
