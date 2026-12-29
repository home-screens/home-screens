import os from 'os';
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { parseJsonBody, withAuth } from '@/lib/api-utils';
import { readConfig, updateConfigAtomic } from '@/lib/config';
import { homeNameOf, withHomeName } from '@/lib/home-name';
import type { ScreenConfiguration } from '@/types/config';

export const dynamic = 'force-dynamic';

/** `name` is what the hub is called now; `unnamed` is what it goes by with no name of its own. */
function answer(config: ScreenConfiguration): NextResponse {
  const host = os.hostname();
  return NextResponse.json({ name: homeNameOf(config, host), unnamed: homeNameOf({ displays: config.displays }, host) });
}

/**
 * GET /api/hub-name -> { name, unnamed }
 *
 * What this hub is called on phones and the website (`settings.homeName`, or
 * else its main display's name, or else the computer's).
 */
export const GET = withAuth(async () => answer(await readConfig()), 'Failed to read the hub name');

/**
 * PUT /api/hub-name { name } -> { name, unnamed }
 *
 * Gives the hub a name of its own. An empty name, or the name it would have
 * anyway, takes the family's own name away again.
 */
export const PUT = withAuth(async (request: NextRequest) => {
  const body = await parseJsonBody<{ name?: unknown }>(request);
  if (body instanceof NextResponse) return body;
  if (typeof body.name !== 'string') return NextResponse.json({ error: 'Say what to call it' }, { status: 400 });
  return answer(await updateConfigAtomic((config) => withHomeName(config, body.name, os.hostname())));
}, 'Failed to save the hub name');
