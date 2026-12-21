/**
 * What a password has to be before the hub can be reached from outside the
 * home.
 *
 * At home a wrong guess comes from someone already inside the house. From
 * outside it can come from anyone, all day, so the password that is fine for
 * the living room is not always fine for the internet. The rule is length
 * first, since length is what makes guessing slow, and then a short list of
 * the passwords people reach for when told to make one longer.
 *
 * This is not a strength meter and does not try to be one.
 */

export const REMOTE_MIN_PASSWORD_LENGTH = 12;

export type RemotePasswordProblem = 'short' | 'common';

/**
 * How the hub's password stands for the outside, as the Remote access page
 * says it: no password at all, too short, one lots of people use, set before
 * the hub kept a note either way (so it finds out at the next sign-in), or
 * fine.
 */
export type OutsidePasswordStanding = 'none' | RemotePasswordProblem | 'unknown' | 'ok';

/**
 * What a hub keeps about a password that is not fit for the outside: which
 * of the two reasons, and the salt of the password it was seen on. Nothing
 * about the password itself: not its length, not a piece of it. "Short" says
 * only that it is under the length the rule names, and "common" only that it
 * is on the list in this file, which anybody guessing tries first anyway.
 */
export interface OutsidePasswordNote {
  salt: string;
  why: RemotePasswordProblem;
}

/**
 * The standing of the password whose salt is `salt`, from the two notes the
 * hub keeps. A note counts only for the password it names, so a password put
 * in place some other way (a restored file, a hand edit) reads as not known.
 */
export function outsidePasswordStanding(
  password: { set: boolean; salt: unknown; fitForOutside?: unknown; unfitForOutside?: unknown },
): OutsidePasswordStanding {
  if (!password.set) return 'none';
  const { salt } = password;
  if (typeof salt !== 'string' || salt === '') return 'unknown';
  if (password.fitForOutside === salt) return 'ok';
  const note = password.unfitForOutside as Partial<OutsidePasswordNote> | null | undefined;
  if (note && typeof note === 'object' && note.salt === salt && (note.why === 'short' || note.why === 'common')) return note.why;
  return 'unknown';
}

/** Rows of keys and counting orders people type along, forwards and backwards. */
const ROWS = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiopasdfghjklzxcvbnm', 'qwertzuiopasdfghjklyxcvbnm', 'azertyuiopqsdfghjklmwxcvbn']
  .flatMap((row) => [row, [...row].reverse().join('')]);

/** What is left of a common password once the digits and marks around it are taken off. */
const COMMON_WORDS = new Set([
  'password', 'passwort', 'passwords', 'pass', 'passw', 'pw', 'iloveyou', 'letmein', 'welcome', 'welcomehome',
  'qwerty', 'qwertyuiop', 'asdfgh', 'asdfghjkl', 'zxcvbnm', 'admin', 'administrator', 'root', 'login', 'guest',
  'changeme', 'secret', 'default', 'test', 'testing', 'abc', 'abcd', 'abcdef', 'homescreens', 'homescreen',
  'raspberry', 'raspberrypi', 'family', 'myfamily', 'football', 'baseball', 'basketball', 'sunshine', 'princess',
  'dragon', 'monkey', 'superman', 'batman', 'master', 'trustno', 'whatever', 'computer', 'internet',
]);

/** True when every character is the next one along a row, going round at its end. */
function isOneRun(text: string): boolean {
  const characters = [...text];
  return ROWS.some((row) => characters.every((character, i) => {
    const at = row.indexOf(character);
    if (at < 0) return false;
    return i === 0 || row[(row.indexOf(characters[i - 1]) + 1) % row.length] === character;
  }));
}

/** True for "abcabcabcabc" and "passwordpassword": one short piece said again and again. */
function isRepeatedPiece(text: string): boolean {
  for (let size = 1; size <= text.length / 2; size++) {
    if (text.length % size === 0 && text.slice(0, size).repeat(text.length / size) === text) return true;
  }
  return false;
}

/**
 * Why this password cannot open the hub to the outside, or null when it can.
 * Length is counted in characters as a person sees them typed.
 */
export function remotePasswordProblem(password: string): RemotePasswordProblem | null {
  const characters = [...password];
  if (characters.length < REMOTE_MIN_PASSWORD_LENGTH) return 'short';
  const lower = password.toLowerCase();
  if (new Set([...lower]).size < 5) return 'common';
  if (isOneRun(lower) || isRepeatedPiece(lower)) return 'common';
  const letters = lower.replace(/[^\p{L}]/gu, '');
  if (COMMON_WORDS.has(letters)) return 'common';
  // "password" said twice with a year after it is still "password".
  if (letters.length > 0 && isRepeatedPiece(letters) && COMMON_WORDS.has(letters.slice(0, letters.length / 2))) return 'common';
  // Nothing but a run of keys with digits after it: "qwertyuiop12".
  if (letters.length >= 6 && isOneRun(letters) && isOneRun(lower.replace(/[\p{L}]/gu, '') || '0')) return 'common';
  return null;
}
