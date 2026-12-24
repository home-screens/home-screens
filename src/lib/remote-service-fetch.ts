/**
 * The one way this hub sends a request to the remote access service: linking,
 * the line, passes, sign-ins, notifications and backups all go through here,
 * so each of them says which Home Screens and which helper is asking
 * (`remote-service-agent.ts`), is never sent anywhere else, and gives up
 * after its own deadline. `src/__tests__/service-calls-guard.test.ts` holds
 * every caller to it.
 */
import { REMOTE_HELPER_VERSION, remoteHelperFor } from './remote-helper-release';
import { serviceUserAgent } from './remote-service-agent';
import { getPackageVersion } from './version';

export interface ServiceRequest {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
}

let agent: Promise<string> | null = null;

/** Worked out once: neither the release nor the helper changes while the hub runs. */
function hubUserAgent(): Promise<string> {
  agent ??= getPackageVersion().catch(() => '').then((version) => {
    const helper = remoteHelperFor();
    // A helper that came with the install is the one this release pins: the image is built from the same table.
    return serviceUserAgent(version, helper ? REMOTE_HELPER_VERSION : null);
  });
  return agent;
}

/**
 * One try, with no retry of its own: each caller knows whether its request
 * is safe to send twice. Rejects with a `TimeoutError` once `timeoutMs` is up,
 * and as soon as `giveUp` says the caller has stopped waiting.
 */
export async function askService(url: string, init: ServiceRequest, timeoutMs: number, giveUp?: AbortSignal): Promise<Response> {
  return fetch(url, {
    method: init.method,
    headers: { ...init.headers, 'User-Agent': await hubUserAgent() },
    body: init.body as BodyInit | undefined,
    cache: 'no-store',
    // The service answers where it is asked; anything else is not the service.
    redirect: 'error',
    // `giveUp` is the caller no longer wanting the answer: the ask ends then, deadline or not.
    signal: giveUp ? AbortSignal.any([AbortSignal.timeout(timeoutMs), giveUp]) : AbortSignal.timeout(timeoutMs),
  });
}
