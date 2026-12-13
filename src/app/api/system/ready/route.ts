import { NextResponse } from 'next/server';
import { failedReadinessChecks, type ReadinessCheck } from '@/lib/readiness';

export const dynamic = 'force-dynamic';

/** What `GET /api/system/ready` answers. */
export type ReadyResponse =
  | { ok: true }
  | {
      ok: false;
      /** `config`: the saved settings. `data-files`: something else in the data folder. */
      failed: ReadinessCheck[];
    };

/**
 * GET /api/system/ready: can this release read what the household saved.
 *
 * 200 when it can, 503 naming the checks that fail when it cannot. Public
 * and exempt from the IP allowlist in src/proxy.ts for the same reason as
 * `/api/health`: the update pipeline asks from the Pi's own loopback
 * address, once before it swaps releases and once after, and puts the
 * previous version back when something that could be read before no longer
 * can. The answer holds check names only, never a file name or anything
 * from the settings; the details go to the server log.
 */
export async function GET() {
  const failed = await failedReadinessChecks();
  const body: ReadyResponse = failed.length === 0 ? { ok: true } : { ok: false, failed };
  return NextResponse.json(body, {
    status: failed.length === 0 ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
