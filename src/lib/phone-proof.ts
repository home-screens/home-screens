/**
 * How this hub shows a phone who it is before the phone hands over its key.
 * An address can come to belong to somebody else, and the key must not go to
 * them. The phone sends a number it just made up, and only a hub that signed
 * this phone in can answer it. The app's side, and the example both are held
 * to, are in home-screens-app (`docs/CONTRACT.md` section 1).
 */
import crypto from 'node:crypto';

export const PROOF_USE = 'home-screens/hello/1';
/** 32 bytes in base64, written the one way they can be. */
export const PROOF_NONCE = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

export const isProofNonce = (value: unknown): value is string => typeof value === 'string' && PROOF_NONCE.test(value);

/**
 * `host` is where the phone's question arrived. Whoever took over an old
 * address could pass the question on to the family's hub and hand its answer
 * back, but that answer names the address the hub was asked at, not theirs.
 */
export function proofForPhone(phone: { id: string; sealKey: string }, nonce: string, host: string): string {
  // The key that locks notifications is not used for a second thing: this makes another from it.
  const key = crypto.createHmac('sha256', Buffer.from(phone.sealKey, 'base64')).update(PROOF_USE).digest();
  return crypto.createHmac('sha256', key).update(`${nonce}\n${phone.id}\n${host.toLowerCase()}`).digest('base64');
}
