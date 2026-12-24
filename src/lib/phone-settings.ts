/** What a phone may say about itself, checked. Pure: the routes save what comes back. */
import type { PhoneChange } from './phone-keys';
import type { PhoneChoices, PhoneEntry, PushAddress, QuietTime } from './phone-keys-file';
import { isRecord } from './member-references/contract';
import { limitedAnswer, type PhoneView } from './phone-session-policy';
import { RefusalError, requiredText } from './refusal';

export const MAX_PHONE_NAME = 60;
const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** Apple says a token's length may change, so only that it is hex and not absurd is asked. */
export const PUSH_TOKEN = /^(?:[0-9a-f]{2}){16,128}$/i;

const bad = (message: string) => new RefusalError(400, 'phone.badRequest', message);

/** A phone's name as it is listed: one plain line, not too long. */
export function cleanPhoneName(raw: unknown): string {
  return requiredText(
    typeof raw === 'string' ? raw.replaceAll(/[\p{Cc}\p{Cf}]/gu, ' ').replaceAll(/\s+/g, ' ') : raw,
    MAX_PHONE_NAME,
    () => new RefusalError(400, 'phone.nameMissing', 'Give this phone a name.'),
    () => new RefusalError(400, 'phone.nameTooLong', `A phone's name can be at most ${MAX_PHONE_NAME} characters.`, { params: { max: MAX_PHONE_NAME } }),
  );
}

/**
 * A phone's name as the phone itself sends it when it signs in through the
 * account: the same one plain line, and a longer one is cut where the account
 * cuts it. Nobody typed this name into a box that could say "too long"; it is
 * what the phone calls itself, and refusing it would refuse the sign-in.
 */
export function cutPhoneName(raw: unknown): string {
  const missing = () => new RefusalError(400, 'phone.nameMissing', 'Give this phone a name.');
  if (typeof raw !== 'string') throw missing();
  let name = raw.replaceAll(/[\p{Cc}\p{Cf}]/gu, ' ').replaceAll(/\s+/g, ' ').trim();
  if (name.length > MAX_PHONE_NAME) {
    name = name.slice(0, MAX_PHONE_NAME);
    // Half of a character that takes two places is no character.
    if (/[\uD800-\uDBFF]$/.test(name)) name = name.slice(0, -1);
    name = name.trim();
  }
  if (!name) throw missing();
  return name;
}

function choicesFrom(raw: unknown, before: PhoneChoices): PhoneChoices {
  if (!isRecord(raw)) throw bad('The choices need to be on or off.');
  const next = { ...before };
  for (const name of Object.keys(before) as (keyof PhoneChoices)[]) {
    if (raw[name] === undefined) continue;
    if (typeof raw[name] !== 'boolean') throw bad('The choices need to be on or off.');
    next[name] = raw[name];
  }
  return next;
}

function quietFrom(raw: unknown): QuietTime | null {
  if (raw === null) return null;
  if (!isRecord(raw) || typeof raw.from !== 'string' || typeof raw.to !== 'string' || !CLOCK_TIME.test(raw.from) || !CLOCK_TIME.test(raw.to)) {
    throw bad('Quiet time needs a start and an end, like 21:00 and 07:00.');
  }
  // The same time twice could mean always or never, so it is asked again.
  if (raw.from === raw.to) throw bad('Quiet time needs to end at a different time than it starts.');
  return { from: raw.from, to: raw.to };
}

const personUnknown = () => new RefusalError(400, 'phone.personUnknown', 'That person is not in the family any more.');

/** The view asked for: `{ kind: 'grownUp' }`, or `{ kind: 'kid' }` with a `memberId` or `everybody: true`, and never both. */
export function phoneViewFrom(raw: unknown, members: ReadonlySet<string>): PhoneView {
  if (!isRecord(raw)) throw bad('Say whose view this phone should have.');
  if (raw.kind === 'grownUp') return { kind: 'grownUp' };
  const named = raw.memberId !== undefined && raw.memberId !== null;
  if (raw.kind !== 'kid' || (raw.everybody === true) === named || (named && typeof raw.memberId !== 'string')) throw bad('Say whose view this phone should have.');
  if (!named) return { kind: 'kid', memberId: null, everybody: true };
  if (!members.has(raw.memberId as string)) throw personUnknown();
  return { kind: 'kid', memberId: raw.memberId as string, everybody: false };
}

/** What a phone in kid view may still change about itself: when it is quiet, and the two notices children get. */
export function refuseBeyondKidView(body: unknown): void {
  if (!isRecord(body)) return;
  const choices = isRecord(body.choices) ? Object.keys(body.choices) : [];
  const allowed = Object.keys(body).every((name) => name === 'quiet' || name === 'choices')
    && choices.every((name) => name === 'allDone' || name === 'timers');
  if (allowed) return;
  const { code, error } = limitedAnswer('kid');
  throw new RefusalError(403, code, error);
}

/** The change a phone asks for. Fields it leaves out stay as they are, and so do choices it does not name. */
export function phoneChangeFrom(body: unknown, before: PhoneEntry, members: ReadonlySet<string>): PhoneChange {
  if (!isRecord(body)) throw bad('There is nothing here to save.');
  const change: PhoneChange = {};
  if (body.name !== undefined) change.name = cleanPhoneName(body.name);
  if (body.memberId !== undefined) {
    if (body.memberId !== null && (typeof body.memberId !== 'string' || !members.has(body.memberId))) {
      throw personUnknown();
    }
    change.memberId = body.memberId;
  }
  if (body.choices !== undefined) change.choices = choicesFrom(body.choices, before.choices);
  if (body.quiet !== undefined) change.quiet = quietFrom(body.quiet);
  return change;
}

export function pushAddressFrom(body: unknown): PushAddress {
  if (!isRecord(body) || typeof body.token !== 'string' || !PUSH_TOKEN.test(body.token) || (body.environment !== 'sandbox' && body.environment !== 'production')) {
    throw bad('That is not an address for notifications.');
  }
  return { token: body.token.toLowerCase(), environment: body.environment };
}
