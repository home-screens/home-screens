import { withPhoneAuth } from '@/lib/phone-auth';
import { dinnerPhoto } from '@/lib/phone-today';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

/** GET: the photo of tonight's dinner, for the widget. `X-Photo` is the mark `today` gave it. */
export const GET = withPhoneAuth(async () => {
  const found = await dinnerPhoto();
  if (!found) throw new RefusalError(404, 'phone.noPhoto', 'There is no photo of tonight\'s dinner.');
  return new Response(found.photo as BodyInit, {
    headers: { 'Content-Type': 'image/webp', 'X-Photo': found.mark, 'Cache-Control': 'private, no-store' },
  });
}, 'Failed to read the photo');
