/**
 * How this hub shows a phone who it is before the phone hands over its key.
 * An address can come to belong to somebody else, and the key must not go to
 * them. The phone sends a number it just made up, and only a hub that signed
 * this phone in can answer it. The app's side, and the example both are held
 * to, are in home-screens-app (`docs/CONTRACT.md` section 1).
 */
import crypto from 'node:crypto';

export const PROOF_USE = 'home-screens/hello/1';
/**
 * The same proof, for a question asked at home. At home a request can name
 * any address it likes in `Host`, so a hub makes this one only for a question
 * that did not come through its remote door, and the one above only for a
 * question that did. An answer fetched at home is then never good for an
 * address on the internet.
 */
export const HOME_PROOF_USE = 'home-screens/hello-home/1';
/**
 * What a hub at home shows a phone it has taken off its list: that it is the
 * one saying so. Never good as a proof that a key may be sent.
 */
export const GONE_USE = 'home-screens/gone-home/1';
export type ProofUse = typeof PROOF_USE | typeof HOME_PROOF_USE;
/** 32 bytes in base64, written the one way they can be. */
export const PROOF_NONCE = /^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/;

export const isProofNonce = (value: unknown): value is string => typeof value === 'string' && PROOF_NONCE.test(value);

/** The key one use of a seal key has. The key that locks notifications is not used for a second thing: this makes another from it. */
function keyFor(sealKey: string, use: string): Buffer {
  return crypto.createHmac('sha256', Buffer.from(sealKey, 'base64')).update(use).digest();
}

const answerWith = (key: Buffer, id: string, nonce: string, host: string) =>
  crypto.createHmac('sha256', key).update(`${nonce}\n${id}\n${host.toLowerCase()}`).digest('base64');

/**
 * `host` is where the phone's question arrived. Whoever took over an old
 * address could pass the question on to the family's hub and hand its answer
 * back, but that answer names the address the hub was asked at, not theirs.
 * `use` is `HOME_PROOF_USE` for a question asked at home.
 */
export function proofForPhone(phone: { id: string; sealKey: string }, nonce: string, host: string, use: ProofUse = PROOF_USE): string {
  return answerWith(keyFor(phone.sealKey, use), phone.id, nonce, host);
}

/**
 * The one thing a hub keeps of a phone it took off its list, in base64: a key
 * worked out from the seal key. Neither the seal key nor the phone's key can
 * be had from it.
 */
export function goneKeyOf(sealKey: string): string {
  return keyFor(sealKey, GONE_USE).toString('base64');
}

/** What a hub at home answers such a phone with (`gone`): the same three lines as the proof, under the kept key. */
export function goneAnswer(goneKey: string, id: string, nonce: string, host: string): string {
  return answerWith(Buffer.from(goneKey, 'base64'), id, nonce, host);
}
