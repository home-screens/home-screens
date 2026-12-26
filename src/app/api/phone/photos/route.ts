import { NextResponse } from 'next/server';
import { parseFormBody } from '@/lib/api-utils';
import { phoneFromKey, phoneUnknown } from '@/lib/auth';
import { withPhoneAuth } from '@/lib/phone-auth';
import { oncePerClientId } from '@/lib/phone-once';
import { addPhonePhoto } from '@/lib/phone-photos';
import { RefusalError } from '@/lib/refusal';
import { PHONE_PHOTO_BODY_BYTES } from '@/lib/remote-door-policy';
import { doorOf } from '@/lib/session-cookie';

export const dynamic = 'force-dynamic';

/**
 * POST a form with `file` (a JPEG), `album`, `wallId`, `showNow` and
 * `clientId`: a picture shared from the phone goes into the library and, with
 * `showNow`, up on a wall for a minute.
 */
export const POST = withPhoneAuth(async (request, phone) => {
  const form = await parseFormBody(request, PHONE_PHOTO_BODY_BYTES);
  if (form instanceof NextResponse) return form;
  // A picture can take a minute to arrive, and the phone may have been
  // removed meanwhile.
  if (!(await phoneFromKey(request.headers.get('authorization'), doorOf(request)))) throw phoneUnknown();

  const photo = form.get('file');
  if (!(photo instanceof File)) throw new RefusalError(400, 'phone.badRequest', 'There is no picture here.');
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' && value !== '' ? value : null;
  };
  const sent = await oncePerClientId(phone.id, 'photo', text('clientId'), () => addPhonePhoto({
    photo,
    album: text('album') ?? '',
    wallId: text('wallId'),
    showNow: text('showNow') === '1',
  }));
  return NextResponse.json(sent);
}, 'Failed to add the picture');
