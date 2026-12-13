/**
 * GET /api/display/health: the readings a System Health card shows.
 *
 *   ?display=<id>       the wall asking (its own computer for `computer=self`);
 *                       absent on the bare `/display` route, which renders the
 *                       main display
 *   ?computer=self|hub|display   whose readings; default `self`
 *   ?id=<displayId>     the display, with `computer=display`
 *   ?history=6|24       hours of trend to include
 *   ?all=1              every display too, for the Every display view
 *
 * Display auth: a wall shows these, and the shared-state bus publishes them
 * on every wall. The answer is temperature, load, memory, storage, power,
 * time on and the Pi's model, never a hostname, address or package list.
 */

import { NextResponse } from 'next/server';
import { withDisplayAuth } from '@/lib/api-utils';
import { readConfigCached } from '@/lib/config-cache';
import { isValidDisplayId } from '@/lib/display-filter';
import { answerHealth, type HealthTarget } from '@/lib/system-health-server';

export const dynamic = 'force-dynamic';

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

export const GET = withDisplayAuth(async (request) => {
  const params = request.nextUrl.searchParams;

  const display = params.get('display') || undefined;
  if (display !== undefined && !isValidDisplayId(display)) return badRequest('Invalid display id');

  const computer = params.get('computer') ?? 'self';
  let target: HealthTarget;
  if (computer === 'self') target = { kind: 'self', displayId: display };
  else if (computer === 'hub') target = { kind: 'hub' };
  else if (computer === 'display') {
    const id = params.get('id');
    if (!id || !isValidDisplayId(id)) return badRequest('Invalid display id');
    target = { kind: 'display', displayId: id };
  } else return badRequest('Unknown computer');

  const history = params.get('history');
  const historyHours = history === '24' ? 24 : history === '6' ? 6 : 0;
  if (history !== null && historyHours === 0) return badRequest('history must be 6 or 24');

  const answer = await answerHealth(await readConfigCached(), {
    target,
    historyHours,
    allDisplays: params.get('all') === '1',
  });
  return NextResponse.json(answer, { headers: { 'Cache-Control': 'no-store' } });
}, 'Failed to read system health');
