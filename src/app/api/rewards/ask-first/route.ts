import { NextResponse } from 'next/server';
import { parseJsonBody, withAuth } from '@/lib/api-utils';
import { RefusalError } from '@/lib/refusal';
import { setAskFirst } from '@/lib/reward-data';

export const dynamic = 'force-dynamic';

/**
 * PUT `{ on }`: "Ask a grown-up first". Saved on its own, so switching it
 * never collides with the reward list being edited on another phone. It is
 * read with the rewards (`GET /api/rewards`, `askFirst`).
 */
export const PUT = withAuth(async (request) => {
  const body = await parseJsonBody<{ on?: unknown } | null>(request);
  if (body instanceof NextResponse) return body;
  if (typeof body?.on !== 'boolean') throw new RefusalError(400, 'rewards.badRequest', 'This is either on or off.');
  const { askFirst } = await setAskFirst(body.on);
  return NextResponse.json({ askFirst: askFirst ?? false });
}, 'Failed to save asking a grown-up first');
