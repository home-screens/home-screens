import { NextResponse } from 'next/server';
import { parseJsonBody } from '@/lib/api-utils';
import { withPhoneAuth } from '@/lib/phone-auth';
import { requirePhoneList, tickPhoneShopping } from '@/lib/phone-shopping';
import { RefusalError } from '@/lib/refusal';

export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ itemId: string }> };

/** POST `{ listId, done }`: tick an item off, or put it back with `done: false`. */
export const POST = withPhoneAuth<RouteContext>(async (request, _phone, { params }) => {
  const { itemId } = await params;
  const body = await parseJsonBody<{ listId?: unknown; done?: unknown } | null>(request);
  if (body instanceof NextResponse) return body;
  requirePhoneList(body?.listId);
  const done = body?.done;
  if (typeof done !== 'boolean') throw new RefusalError(400, 'phone.badRequest', 'Say whether it is done or not.');
  await tickPhoneShopping(itemId, done);
  return NextResponse.json({ item: { id: itemId, done } });
}, 'Failed to tick the shopping list');
