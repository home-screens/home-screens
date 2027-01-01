import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { audit } from '@/lib/audit';
import { currentSignInMark, kidLock, phoneUnknown, type KidLock } from '@/lib/auth';
import { readConfigCached } from '@/lib/config-cache';
import { readFamilyData } from '@/lib/family-data';
import { homeAddresses } from '@/lib/hub-address';
import { withPhoneAuth } from '@/lib/phone-auth';
import { changePhone, endHomeKey, removePhone } from '@/lib/phone-keys';
import type { PhoneEntry } from '@/lib/phone-keys-file';
import { kidMayActFor } from '@/lib/phone-session-policy';
import { phoneCalendars, type PhoneCalendar } from '@/lib/phone-calendars';
import { phoneChangeFrom, refuseBeyondKidView } from '@/lib/phone-settings';
import { calendarsLastRead } from '@/lib/phone-today';
import { plainEmoji } from '@/lib/plain-emoji';
import { doorOf } from '@/lib/session-cookie';
import { linkedService } from '@/lib/remote-access-link';
import type { FamilyMember } from '@/types/family';

export const dynamic = 'force-dynamic';

/** A phone as it sees itself. Its keys and where notifications find it are never in an answer. */
function describe(phone: PhoneEntry, members: readonly FamilyMember[], hub: { lock: KidLock; canPush: boolean; home: string[]; calendars: PhoneCalendar[] }) {
  const grownUp = phone.view.kind === 'grownUp';
  return {
    id: phone.id,
    name: phone.name,
    // Somebody who has left the family is nobody's phone.
    memberId: members.some((member) => member.id === phone.memberId) ? phone.memberId : null,
    // In kid view, only the children it is for.
    people: members.filter(({ id }) => phone.view.kind === 'grownUp' || kidMayActFor(phone.view, id)).map(({ id, name, emoji }) => ({ id, name, emoji: plainEmoji(emoji) })),
    choices: phone.choices,
    quiet: phone.quiet,
    // The daily summary and the event reminders, and the calendars a reminder can be for. A grown-up's phone only:
    // in kid view neither is sent, whatever was asked for before, and the calendars are not a child's to see.
    ...(grownUp ? { summary: phone.summary, reminders: phone.reminders, calendars: hub.calendars } : {}),
    view: phone.view,
    // Whether the hub has somewhere to send this phone's notifications. The address itself is never answered.
    // `can`: whether this hub can send any at all. They go out through the account's service, so a hub that is
    // linked to no account has nowhere to send them, and the app then offers none and sends no address.
    push: { on: phone.push !== null, can: hub.canPush },
    // What kid view is left with here: the password, the household's PIN on a hub with no password, or nothing yet.
    kidLock: hub.lock,
    // Every home address this hub knows itself by, at either door and in kid view too: a router may hand the hub
    // another one, so a phone reads it here each time. Addresses only, never a key. Empty when it knows none.
    home: hub.home,
  };
}

/** What the hub says about itself in that answer. */
const aboutHub = async () => ({ lock: await kidLock(), canPush: (await linkedService()) !== null, home: homeAddresses(), calendars: await calendars() });

/** The calendars this household shows. Without one of them the answer still comes: a phone's own settings must not wait for a calendar. */
async function calendars(): Promise<PhoneCalendar[]> {
  const { settings } = await readConfigCached();
  return phoneCalendars(settings.calendar, await calendarsLastRead().catch(() => null));
}

/** GET: what this phone is called, whose it is and what it wants to be told. */
export const GET = withPhoneAuth(async (_request, phone) => {
  const { members } = await readFamilyData();
  return NextResponse.json(describe(phone, members, await aboutHub()));
}, 'Failed to read this phone');

/** PUT: change any of those but the view (`/api/phone/view`). What is left out stays as it is. */
export const PUT = withPhoneAuth(async (request, phone) => {
  const body = await parseJsonBody<unknown>(request);
  if (body instanceof NextResponse) return body;
  const { members } = await readFamilyData();
  // Its view as it is now, not as it was before the body arrived.
  if (phone.view.kind === 'kid') refuseBeyondKidView(body);
  const hub = await aboutHub();
  const change = phoneChangeFrom(body, phone, new Set(members.map((member) => member.id)), new Set(hub.calendars.map(({ id }) => id)));
  const changed = await changePhone(phone.id, await currentSignInMark(), change);
  if (!changed) throw phoneUnknown();
  return NextResponse.json(describe(changed, members, hub));
}, 'Failed to save this phone');

/**
 * DELETE: the phone signs itself out. It may come back through the account.
 *
 * At home, from a phone that holds a key for outside as well, only its key
 * for home ends: that key crosses the home network in the clear, and whoever
 * read it must not be able to sign the phone out of the hub. The phone signs
 * out through the door.
 */
export const DELETE = withPhoneAuth(async (request, phone) => {
  if (doorOf(request) === 'home' && phone.keys.remote !== null) {
    if (!(await endHomeKey(phone.id, await currentSignInMark()))) throw phoneUnknown();
    audit({ action: 'phone_home_key_ended', phone: phone.id }, request);
    return NextResponse.json({ ok: true });
  }
  await removePhone(phone.id, { forGood: false });
  audit({ action: 'phone_signed_out', phone: phone.id }, request);
  return NextResponse.json({ ok: true });
}, 'Failed to sign this phone out');
