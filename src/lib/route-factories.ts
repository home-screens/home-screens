import { NextRequest, NextResponse } from 'next/server';
import { withAuth, parseTagParam } from '@/lib/api-utils';
import { UPGRADE_RUNNING_CODE } from '@/lib/upgrade-refusal';
import { getHostCapabilities, hostUnavailableBody } from '@/lib/host-capabilities';

/**
 * Factory for upgrade/rollback POST handlers that share the same
 * parse-tag → check-busy → run-in-background pattern.
 */
export function createTagActionRoute(
  actionFn: (tag: string) => Promise<void>,
  opts: { busyCheck: () => boolean; verb: string; errorMsg: string },
) {
  return withAuth(async (request: NextRequest) => {
    // An install that is updated from outside (the Docker image) starts
    // nothing: a half-run update inside a container leaves new data on old
    // code the next time the container is replaced.
    if (!getHostCapabilities().selfUpdate) {
      return NextResponse.json(hostUnavailableBody(), { status: 409 });
    }
    if (opts.busyCheck()) {
      return NextResponse.json(
        { error: 'An upgrade is already in progress', code: UPGRADE_RUNNING_CODE },
        { status: 409 },
      );
    }

    const tag = await parseTagParam(request);
    if (tag instanceof NextResponse) return tag;

    actionFn(tag).catch(() => {
      // Error is captured in progress state
    });

    return NextResponse.json({ ok: true, message: `${opts.verb} to ${tag} started` });
  }, opts.errorMsg);
}
