/** What a phone may say about itself, checked. Pure: the routes save what comes back. */
import type { PhoneChange } from './phone-keys';
import type { PhoneChoices, PhoneEntry, PushAddress, QuietTime, ReminderChoice, SummaryChoice } from './phone-keys-file';
import { MAX_REMINDER_CALENDARS, REMINDER_MINUTES } from './phone-schedule';
import { isRecord } from './member-references/contract';
import { limitedAnswer, type PhoneView } from './phone-session-policy';
import { RefusalError } from './refusal';

export const MAX_PHONE_NAME = 60;
const CLOCK_TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** Apple says a token's length may change, so only that it is hex and not absurd is asked. */
export const PUSH_TOKEN = /^(?:[0-9a-f]{2}){16,128}$/i;
/** Firebase says nothing of how its tokens look, so only their letters and a sensible length are asked. */
export const ANDROID_PUSH_TOKEN = /^[\w:-]{20,4096}$/;

const bad = (message: string) => new RefusalError(400, 'phone.badRequest', message);

/**
 * A phone's name as it is listed: one plain line, and a longer one is cut to
 * what fits, never in the middle of a character. The one rule for every way a
 * phone gets its name (the password's sign-in, the account's, a rename), and
 * what the account's service does as well. A name is never refused for its
 * length: half of them are what the phone calls itself, and refusing one
 * would refuse the sign-in.
 */
export function cleanPhoneName(raw: unknown): string {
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

function summaryFrom(raw: unknown): SummaryChoice | null {
  if (raw === null) return null;
  if (!isRecord(raw) || typeof raw.at !== 'string' || !CLOCK_TIME.test(raw.at) || (raw.about !== 'today' && raw.about !== 'tomorrow')) {
    throw bad('The daily summary needs a time, like 07:00, and whether it is about today or tomorrow.');
  }
  return { at: raw.at, about: raw.about };
}

/** A calendar that is gone since the phone last looked is left out, not refused: the person did nothing wrong. */
function remindersFrom(raw: unknown, calendars: ReadonlySet<string>): ReminderChoice | null {
  if (raw === null) return null;
  const ids = isRecord(raw) ? raw.calendarIds : null;
  if (!isRecord(raw) || !(REMINDER_MINUTES as readonly unknown[]).includes(raw.minutes) || !Array.isArray(ids) || ids.length > MAX_REMINDER_CALENDARS || !ids.every((id) => typeof id === 'string')) {
    throw bad('Event reminders need how long before, and which calendars.');
  }
  return { minutes: raw.minutes as number, calendarIds: [...new Set(ids as string[])].filter((id) => calendars.has(id)) };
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

/** What a phone in kid view may still change about itself: when it is quiet, and the two notices children get. Never the summary or reminders: the calendar is not a child's to see. */
export function refuseBeyondKidView(body: unknown): void {
  if (!isRecord(body)) return;
  const choices = isRecord(body.choices) ? Object.keys(body.choices) : [];
  const allowed = Object.keys(body).every((name) => name === 'quiet' || name === 'choices')
    && choices.every((name) => name === 'allDone' || name === 'timers');
  if (allowed) return;
  const { code, error } = limitedAnswer('kid');
  throw new RefusalError(403, code, error);
}

/** The change a phone asks for. Fields it leaves out stay as they are, and so do choices it does not name. `calendars` are the ones it may be reminded about. */
export function phoneChangeFrom(body: unknown, before: PhoneEntry, members: ReadonlySet<string>, calendars: ReadonlySet<string>): PhoneChange {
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
  if (body.summary !== undefined) change.summary = summaryFrom(body.summary);
  if (body.reminders !== undefined) change.reminders = remindersFrom(body.reminders, calendars);
  return change;
}

export function pushAddressFrom(body: unknown): PushAddress {
  if (isRecord(body) && typeof body.token === 'string') {
    const { token, environment } = body;
    if (body.widgets !== undefined && typeof body.widgets !== 'boolean') throw bad('That is not an address for notifications.');
    // Capitals mean something in Google's, so it is kept as it came.
    if (environment === 'android' && ANDROID_PUSH_TOKEN.test(token)) return { token, environment, ...(body.widgets ? { widgets: true } : {}) };
    if ((environment === 'sandbox' || environment === 'production') && PUSH_TOKEN.test(token)) return { token: token.toLowerCase(), environment };
  }
  throw bad('That is not an address for notifications.');
}
