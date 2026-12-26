/**
 * Signing a phone in with a pass from the family's account, with no password
 * typed. The app gets the pass from the account's service, and this hub asks
 * the same service, with its own hub key, whether the pass is meant for it.
 *
 * Asking uses the pass up, so everything the hub can refuse by itself is
 * refused first. Nothing here logs the pass, the keys or the id of the account
 * sign-in, and none of them is part of a refusal.
 */
import type { NextRequest } from 'next/server';
import { currentSignInMark, isAuthEnabled, noPhonePassword, phonesSignedOutSince } from './auth';
import { doorOf } from './session-cookie';
import { countPassTry, passWaitMs } from './pass-tries';
import { waitAnswer } from './phone-auth';
import { createPhone, phoneUsingKey, phoneWithHomeKey, refuseBeforeAsking, removePhone, signInTurnedAway, turnAway, type NewPhone } from './phone-keys';
import { phonesUnder, phonesUnreadable, type PhonePlatform } from './phone-keys-file';
import { RefusalError } from './refusal';
import { linkedService } from './remote-access-link';
import { createRemoteService, type ServiceFailure, type ServiceFetch } from './remote-service';
import { askService } from './remote-service-fetch';

export const PASS = /^hst_[A-Za-z0-9_-]{16,200}$/;
const ASK_TIMEOUT_MS = 8_000;

/** One try: a pass works once, so asking again about one whose answer got lost could only be told no. */
const realFetch: ServiceFetch = (url, init) => askService(url, init, ASK_TIMEOUT_MS);

const passRefused = () => new RefusalError(403, 'phone.passRefused', 'This sign-in is not good any more. Try again.');
const accountUnreachable = () => new RefusalError(503, 'phone.accountUnreachable', 'Home Screens cannot check your account right now. Try again in a few minutes.');

/** Trying again will not help: the family has to link this Home Screens to the account again. */
const hubNotLinked = () => new RefusalError(409, 'phone.hubNotLinked', 'This Home Screens is not linked to your account any more. Link it again in Settings > Remote access.');

/**
 * The hub's own link, or a refusal. No link is said as what it is, since no
 * amount of trying again brings one back. A link that cannot be read is "try
 * again", and why is not said: a parse error quotes the file, hub key and all.
 */
async function hubLink(): Promise<{ serviceUrl: string; hubKey: string }> {
  const hub = await linkedService().catch(() => 'unreadable' as const);
  if (hub === 'unreadable') throw accountUnreachable();
  if (!hub) throw hubNotLinked();
  return hub;
}

/** The account sign-in the service vouches for, and how old it is. Wrong passes are counted. */
async function signInOf(request: NextRequest, pass: string): Promise<{ signIn: string; ageMs: number }> {
  // Something that is not a pass is counted and refused before anything is said about this hub: whether it is
  // linked to an account is told only to a phone that came with a pass.
  if (!PASS.test(pass)) {
    const waitMs = passWaitMs(request);
    if (waitMs > 0) throw waitAnswer(waitMs);
    await countPassTry(request, async () => ({ wrong: true }));
    throw passRefused();
  }
  const { serviceUrl, hubKey } = await hubLink();
  const waitMs = passWaitMs(request);
  if (waitMs > 0) throw waitAnswer(waitMs);
  let answer: { ok: true; signIn: string; ageMs: number } | ServiceFailure | undefined;
  await countPassTry(request, async () => {
    answer = await createRemoteService(serviceUrl, realFetch).checkPass(hubKey, pass);
    return { wrong: !answer.ok && answer.reason === 'refused' && answer.code === 'pass.notGood' };
  });
  if (answer?.ok) return answer;
  // Any other no (this hub is not known, asked too often, a service without this route) says nothing about the pass.
  if (answer?.reason === 'refused' && answer.code === 'pass.notGood') throw passRefused();
  // The service does not know this hub: it was unlinked on the website.
  if (answer?.reason === 'refused' && answer.code === 'hub.notRecognised') throw hubNotLinked();
  throw accountUnreachable();
}

/**
 * Give the phone behind a pass its key. `name` is null when it sent none. The
 * key it has here already may come along, which says which phone it is after
 * it signed in to the account again. One that is not good is ignored: the pass
 * is the proof, so it is neither counted nor refused.
 *
 * Through the remote door a phone that joined at home may send its key for
 * home there instead, and is then that phone, with a key for outside as well
 * from now on. It is the one time a key for home is read on a request from
 * outside, and it opens nothing: it is looked at here and nowhere else, it
 * changes nothing until the account's service has vouched for the pass, and
 * an account sign-in from before everybody was signed out here is refused
 * with it as without. Somebody holding only that key gets nothing for it, and
 * it names only a phone that has no account sign-in yet or has the pass's own.
 *
 * The service takes a while to answer, and everything may change meanwhile. A
 * phone removed by then is on the list `createPhone` asks. A sign-in in force
 * that is no longer the one from before means everybody was signed out while
 * this phone was on its way in: it is turned away like the ones already in.
 */
export async function issuePhoneKeyForPass(request: NextRequest, pass: string, name: string | null, platform: PhonePlatform): Promise<NewPhone> {
  // Asked of the password itself: the mark is there on a hub with no password too, once a phone has joined at home.
  if (!(await isAuthEnabled())) throw noPhonePassword();
  const mark = await currentSignInMark();
  if (mark === null) throw noPhonePassword();
  // Sending a key along is using it: a new one that arrives here ends the one before, and that is saved.
  const door = doorOf(request);
  const authorization = request.headers.get('authorization');
  const known = (await phoneUsingKey(authorization, mark, door))?.id ?? null;
  // Only looked at: nothing is used up, ended or counted by sending a key for home here.
  const heldAtHome = known === null && door === 'remote' ? phoneWithHomeKey(authorization, mark) : null;
  // The account sign-in that phone came with, before anything can change it. Null for one that only ever joined at home.
  const cameWith = heldAtHome === null ? null : phonesUnder(mark).find((phone) => phone.id === heldAtHome)?.signIn ?? null;
  refuseBeforeAsking(mark, known !== null || heldAtHome !== null);
  const { signIn, ageMs } = await signInOf(request, pass);
  await refuseWhenChanged(mark, signIn);
  // From before everybody was signed out here, by a phone this hub may never have seen or that had signed itself
  // out by then. One with a good key here came in after that, or its key would be over.
  if (known === null && await phonesSignedOutSince(ageMs)) throw signInTurnedAway();
  // The phone was removed meanwhile, under a sign-in the hub knew it by. This one is the same phone's.
  // A key for home names a phone only when that phone has no account sign-in yet, or has this one (an answer that
  // got lost can be asked for again). It travels the home network in the clear, so whoever read another phone's is
  // not that phone: the pass decides alone then, exactly as if no key had been sent.
  const atHome = heldAtHome !== null && (cameWith === null || cameWith === signIn) ? heldAtHome : null;
  const named = known ?? atHome;
  if (named !== null && !phonesUnder(mark).some((phone) => phone.id === named) && !phonesUnreadable()) {
    await turnAway(signIn);
    throw signInTurnedAway();
  }
  // Its key for home ended while the service was asked: it says nothing any more, and the pass decides alone.
  // Or it was given to another account sign-in meanwhile.
  const sameStill = (id: string) => { const now = phonesUnder(mark).find((phone) => phone.id === id)?.signIn ?? null; return now === null || now === signIn; };
  const joinedAtHome = atHome !== null && phoneWithHomeKey(authorization, mark) === atHome && sameStill(atHome);

  const made = await createPhone({ name, platform, mark, signIn, known: known ?? (joinedAtHome ? atHome : null), door, joinedAtHome });
  await refuseWhenChanged(mark, signIn, made.phone.id);
  // Removed while the key was being saved.
  if (!phonesUnder(mark).some((phone) => phone.id === made.phone.id)) throw signInTurnedAway();
  return made;
}

/** Refuses once the sign-in in force is another one than `mark`, and leaves nothing behind that could be used later. */
async function refuseWhenChanged(mark: string, signIn: string, id?: string): Promise<void> {
  const now = await currentSignInMark();
  if (now === mark) return;
  if (id) await removePhone(id, { forGood: true });
  await turnAway(signIn);
  throw now === null || !(await isAuthEnabled()) ? noPhonePassword() : signInTurnedAway();
}
