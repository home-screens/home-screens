/**
 * Locking a notification for one phone. The service and Apple or Google
 * carry it, and only that phone holds the key that opens it. The app's side and
 * the test messages both are held to are in home-screens-app
 * (`docs/seal-vectors.json`).
 */
import crypto from 'node:crypto';

/** What a phone finds inside. Kept small, because Apple and Google take 4 KB with everything around it. */
export interface PhoneMessage {
  v: 1;
  id: string;
  /** `today` has no words and is never shown: the phone's widgets ask again when it comes. */
  kind: 'reward' | 'allDone' | 'note' | 'timer' | 'today' | 'summary' | 'event';
  title: string;
  body: string;
  /** The tab of `/remote` a tap opens. */
  tab: string;
  requestId?: string;
  /** `event` only: when it starts. A reminder is old news from then on, and the phone drops it. */
  startsAt?: number;
  sentAt: number;
}

const MAX_BYTES = 2000;
const NONCE_BYTES = 12;

/** `text`, or as much of its start as passes `fits`, with "…" after it. Never cuts through an emoji or an accent. */
function shortened(text: string, fits: (text: string) => boolean): string {
  if (fits(text)) return text;
  const letters = Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment);
  const cut = (length: number) => `${letters.slice(0, length).join('').trimEnd()}…`;
  let [most, tooMany] = [0, letters.length];
  while (tooMany - most > 1) {
    const middle = Math.floor((most + tooMany) / 2);
    if (fits(cut(middle))) most = middle;
    else tooMany = middle;
  }
  return most > 0 ? cut(most) : '';
}

/** A message as the text that gets locked: at most 2,000 bytes, the body giving way first. */
export function messageText(message: PhoneMessage): string {
  const fits = (change: Partial<PhoneMessage>) => Buffer.byteLength(JSON.stringify({ ...message, ...change })) <= MAX_BYTES;
  const title = shortened(message.title, (text) => fits({ title: text, body: '' }));
  const body = shortened(message.body, (text) => fits({ title, body: text }));
  return JSON.stringify({ ...message, title, body });
}

/** AES-256-GCM, as base64 of nonce, locked text and tag. The phone's id is bound in, so one phone's message is no good to another. */
export function sealForPhone(phone: { id: string; sealKey: string }, text: string, nonce: Buffer = crypto.randomBytes(NONCE_BYTES)): string {
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(phone.sealKey, 'base64'), nonce);
  cipher.setAAD(Buffer.from(phone.id));
  return Buffer.concat([nonce, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64');
}
