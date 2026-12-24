/**
 * Every refusal the phone app's own routes (`/api/phone/*`) say themselves:
 * the code, the status it comes with, and where its sentence is in the `core`
 * dictionary.
 *
 * The app shows `error` as it arrives for any code it has no words of its
 * own for, so that sentence is answered in the household's language
 * (`phone-answer.ts`), and a code added here needs no new build of the app.
 * `code` and `params` are what the app decides by, and never change with the
 * language.
 *
 * A guard test holds this list to the code: a `phone.*` code thrown anywhere
 * that is missing here, or a code here with no sentence in some language,
 * fails it. Refusals from the stores a phone route calls into (the picture
 * library, a full disk) are not listed: they have sentences under
 * `refusals.<code>` already, and are found there.
 *
 * No imports: the contract file is written from this.
 */
export interface PhoneRefusal {
  status: number;
  /** The key of its sentence in the `core` dictionary. */
  words: string;
}

const phone = (name: string, status: number): [string, PhoneRefusal] => [`phone.${name}`, { status, words: `refusals.phone.${name}` }];

export const PHONE_REFUSALS: Readonly<Record<string, PhoneRefusal>> = Object.fromEntries([
  phone('unknown', 401),
  phone('badRequest', 400),
  phone('nameMissing', 400),
  phone('textMissing', 400),
  phone('textTooLong', 400),
  phone('personUnknown', 400),
  phone('photoKind', 400),
  phone('kidView', 403),
  phone('onlyFromOutside', 403),
  phone('passRefused', 403),
  phone('signInAgain', 403),
  phone('albumGone', 404),
  phone('itemGone', 404),
  phone('listGone', 404),
  phone('noPhoto', 404),
  // The family's pages say these two already, in the same words.
  ['phone.requestGone', { status: 404, words: 'rewards.ask.gone' }],
  ['phone.alreadyAnswered', { status: 409, words: 'rewards.ask.already' }],
  phone('hubNotLinked', 409),
  phone('noPassword', 409),
  phone('noShoppingList', 409),
  phone('timerChanged', 409),
  phone('tooMany', 409),
  phone('usePassword', 409),
  phone('accountUnreachable', 503),
  phone('shoppingUnreachable', 503),
  phone('unreadable', 503),
  // The three an answer with no code of its own is given (`codeForBareAnswer`).
  phone('tooLarge', 413),
  // Every surface says this one already, in the same words.
  ['phone.failed', { status: 500, words: 'refusals.failed' }],
  ['app.tooOld', { status: 426, words: 'refusals.app.tooOld' }],
  ['auth.signInNeeded', { status: 401, words: 'refusals.auth.signInNeeded' }],
  ['auth.passwordSignInNeeded', { status: 403, words: 'refusals.auth.passwordSignInNeeded' }],
  // Older than the dotted names, and the apps know it by this one.
  ['rate_limited', { status: 429, words: 'refusals.phone.tooManyTries' }],
]);

/**
 * The code for an answer that left a phone route with none: a body that could
 * not be read, one that was too large, or something going wrong inside. The
 * app decides by the code and shows the sentence, so an answer with neither
 * was English it could only call "something went wrong". Null for any other
 * status, which is passed on as it is.
 */
export function codeForBareAnswer(status: number): string | null {
  if (status === 400) return 'phone.badRequest';
  if (status === 413) return 'phone.tooLarge';
  if (status === 500) return 'phone.failed';
  return null;
}

/** Where a code's sentence is: its own entry, or `refusals.<code>` like every other refusal. */
export function phoneRefusalWords(code: string): string {
  return PHONE_REFUSALS[code]?.words ?? `refusals.${code}`;
}
