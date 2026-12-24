import { withPhoneAuth } from '@/lib/phone-auth';
import { dinnerPhoto } from '@/lib/phone-today';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

/** GET ?photo=<name>: the photo of a dinner, by the name that `today` gave it. */
export const GET = withPhoneAuth(async (request) => {
  const photo = await dinnerPhoto(request.nextUrl.searchParams.get('photo') ?? '');
  if (!photo) throw new RefusalError(404, 'phone.noPhoto', 'There is no such photo of a dinner that is planned.');
  return new Response(photo as BodyInit, { headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'private, no-store' } });
}, 'Failed to read the photo');
