import { NextResponse } from 'next/server';
import { audit } from '@/lib/audit';
import { currentSignInMark, phoneUnknown } from '@/lib/auth';
import { homeAddresses } from '@/lib/hub-address';
import { withPhoneAuth } from '@/lib/phone-auth';
import { endHomeKey, giveHomeKey } from '@/lib/phone-keys';

export const dynamic = 'force-dynamic';

// A phone that came through the account talks straight to the hub while it
// is at home: the pages open sooner there, and still open when the house has
// no internet. For that it holds a second key, good at home only
// (`PhoneEntry.keys`).
//
// Both are asked with the key for outside, through the remote door and
// nowhere else: at home they answer `403 phone.onlyFromOutside` before any
// key is looked at, so nothing on the home network can get a key for home
// here, and nothing from the internet can without the key for outside. From
// kid view they are refused like any route that is not on the short list
// (`KID_KEY_ROUTES`): a child does not turn this on or off.

/**
 * POST, no body: `{ home, homeKey }`. `home` is every home address this hub
 * knows itself by, and `homeKey` a key for the same phone, with the same id
 * and seal key, that is good at home only. Asking again ends the one from
 * before, and every sign-in on the pages that was asked for with it. Where
 * the hub knows no home address there is nowhere to use one: `{ home: [] }`,
 * no key, and one from before has ended all the same.
 */
export const POST = withPhoneAuth(async (request, phone) => {
  const home = homeAddresses();
  const given = await giveHomeKey(phone.id, await currentSignInMark(), { make: home.length > 0 });
  if (!given) throw phoneUnknown();
  audit({ action: given.homeKey === null ? 'phone_home_key_ended' : 'phone_home_key_made', phone: phone.id }, request);
  return NextResponse.json(given.homeKey === null ? { home } : { home, homeKey: given.homeKey }, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to make this phone a key for home', { fromOutsideOnly: true });

/** DELETE: the phone has turned home off. Ends its key for home and the sign-ins asked for with it, and nothing else. `{ ok: true }` also when there was none. */
export const DELETE = withPhoneAuth(async (request, phone) => {
  if (!(await endHomeKey(phone.id, await currentSignInMark()))) throw phoneUnknown();
  audit({ action: 'phone_home_key_ended', phone: phone.id }, request);
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to end this phone\'s key for home', { fromOutsideOnly: true });
