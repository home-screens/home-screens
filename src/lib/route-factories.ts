import { NextRequest, NextResponse } from 'next/server';
import { withAuth, parseTagParam } from '@/lib/api-utils';
import { SYSTEM_UPDATING_CODE, isSystemUpdateActive } from '@/lib/system-update-state';
import { UPGRADE_RUNNING_CODE } from '@/lib/upgrade-refusal';
import { getHostCapabilities, hostUnavailableBody } from '@/lib/host-capabilities';
import { RefusalError } from '@/lib/refusal';
import { remoteAccessOffered } from '@/lib/remote-access-offer';
import { isRemoteRequest } from '@/lib/remote-request';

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

    if (await isSystemUpdateActive()) {
      return NextResponse.json({ error: 'The Raspberry Pi is being updated', code: SYSTEM_UPDATING_CODE }, { status: 409 });
    }

    const tag = await parseTagParam(request);
    if (tag instanceof NextResponse) return tag;

    actionFn(tag).catch(() => {
      // Error is captured in progress state
    });

    return NextResponse.json({ ok: true, message: `${opts.verb} to ${tag} started` });
  }, opts.errorMsg);
}

/**
 * Every handler under `/api/remote-access`: a signed-in grown-up, and only
 * on a hub that offers remote access. With the switch off the route answers
 * as a path that does not exist, before anything else is looked at, so a hub
 * that does not offer it is the hub it was before.
 *
 * `homeOnly` is for the handlers that change the link (start, cancel,
 * remove): linking is something a grown-up does at home, so a request that
 * came in through the remote door is refused whoever sent it.
 */
export function remoteAccessRoute(
  handler: (request: NextRequest) => Promise<Response>,
  errorMsg: string,
  opts: { homeOnly?: boolean } = {},
) {
  const guarded = withAuth(async (request: NextRequest) => {
    if (opts.homeOnly && isRemoteRequest(request)) {
      throw new RefusalError(403, 'remoteAccess.homeOnly', 'Remote access can only be linked or removed at home.');
    }
    return handler(request);
  }, errorMsg);
  return async (request: NextRequest): Promise<Response> => {
    if (!remoteAccessOffered()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
    return guarded(request);
  };
}
