/**
 * "Safe to send twice" for what a phone does: a widget's button and a request
 * that lost its answer both send again with the same `clientId`, and get the
 * first one's answer instead of a second minute or a second picture.
 *
 * In memory and small on purpose. It covers a phone trying again a moment
 * later; after a restart the worst is one repeat.
 */
import { RefusalError } from './refusal';

const KEEP_MS = 60 * 60 * 1000;
const MAX_KEPT = 200;
export const CLIENT_ID = /^[\w-]{1,64}$/;

const done = new Map<string, { at: number; answer: Promise<unknown> }>();

/**
 * Runs `act` once for this phone, job and `clientId`. One that failed is
 * forgotten, so trying again tries again. With no `clientId` it always runs.
 */
export function oncePerClientId<T>(phoneId: string, job: string, clientId: unknown, act: () => Promise<T>): Promise<T> {
  if (clientId === undefined || clientId === null) return act();
  if (typeof clientId !== 'string' || !CLIENT_ID.test(clientId)) {
    throw new RefusalError(400, 'phone.badRequest', 'The clientId is not one this Home Screens can use.');
  }
  const key = `${phoneId} ${job} ${clientId}`;
  const now = Date.now();
  // Oldest first, so everything past its time is at the front.
  for (const [old, { at }] of done) {
    if (now - at < KEEP_MS && done.size < MAX_KEPT) break;
    done.delete(old);
  }
  const before = done.get(key);
  if (before) return before.answer as Promise<T>;
  const answer = act();
  done.set(key, { at: now, answer });
  answer.catch(() => done.delete(key));
  return answer;
}
