import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { withPhoneAuth } from '@/lib/phone-auth';
import { oncePerClientId } from '@/lib/phone-once';
import { addPhoneShopping, requirePhoneList } from '@/lib/phone-shopping';

export const dynamic = 'force-dynamic';

/** POST `{ listId?, text, clientId }`: put something on the household's shopping list. */
export const POST = withPhoneAuth(async (request, phone) => {
  const body = await parseJsonBody<{ listId?: unknown; text?: unknown; clientId?: unknown } | null>(request);
  if (body instanceof NextResponse) return body;
  requirePhoneList(body?.listId);
  const item = await oncePerClientId(phone.id, 'shopping', body?.clientId, () => addPhoneShopping(body?.text));
  return NextResponse.json({ item });
}, 'Failed to add to the shopping list');
