/**
 * The one way this hub sends a request to the remote access service: linking,
 * the line, passes, sign-ins, notifications and backups all go through here,
 * so each of them says which Home Screens and which helper is asking
 * (`remote-service-agent.ts`), is never sent anywhere else, gives up
 * after its own deadline, and reads no more of the answer than it was told to
 * expect. `src/__tests__/service-calls-guard.test.ts` holds
 * every caller to it.
 */
import { RELAY_HELPER_VERSION, relayHelperFor, REMOTE_HELPER_VERSION, remoteHelperFor } from './remote-helper-release';
import { serviceUserAgent } from './remote-service-agent';
import { getPackageVersion } from './version';

export interface ServiceRequest {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  /**
   * The most bytes of the answer that are read. Left out, it is
   * `SERVICE_ANSWER_MAX_BYTES`, which every answer in words fits many times
   * over. Null only for a whole backup coming back, which goes to the disk
   * as it arrives and is held to the room there.
   */
  maxAnswerBytes?: number | null;
}

/** Every answer the service gives in words is a few hundred bytes. */
const SERVICE_ANSWER_MAX_BYTES = 64 * 1024;

/** The service sent more than this hub agreed to read. */
export class ServiceAnswerTooLongError extends Error {
  constructor() {
    super('The answer from the service is longer than it may be');
    this.name = 'ServiceAnswerTooLongError';
  }
}

/** Statuses that never come with a body, and that `Response` refuses to be given one for. */
const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * The same answer, but reading it stops with an error once `maxBytes` have
 * arrived, and the connection is let go. A hub with little memory would
 * otherwise take in whatever a broken or unfriendly service sent, all of it,
 * before anything looked at what it was. An answer that says up front that
 * it is longer is refused before a byte is read.
 */
function capAnswer(res: Response, maxBytes: number): Response {
  if (!res.body || NO_BODY.has(res.status)) return res;
  const said = Number(res.headers.get('content-length') ?? NaN);
  if (said > maxBytes) {
    void res.body.cancel().catch(() => {});
    throw new ServiceAnswerTooLongError();
  }
  const reader = res.body.getReader();
  let taken = 0;
  const capped = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) return controller.close();
      taken += value.byteLength;
      if (taken > maxBytes) {
        void reader.cancel().catch(() => {});
        return controller.error(new ServiceAnswerTooLongError());
      }
      controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return new Response(capped, { status: res.status, statusText: res.statusText, headers: res.headers });
}

let agent: Promise<string> | null = null;

/** Worked out once: neither the release nor the helper changes while the hub runs. */
function hubUserAgent(): Promise<string> {
  agent ??= getPackageVersion().catch(() => '').then((version) => {
    const helper = remoteHelperFor();
    // A helper that came with the install is the one this release pins: the image is built from the same table.
    return serviceUserAgent(version, helper ? REMOTE_HELPER_VERSION : null, relayHelperFor() ? RELAY_HELPER_VERSION : null);
  });
  return agent;
}

/**
 * One try, with no retry of its own: each caller knows whether its request
 * is safe to send twice. Rejects with a `TimeoutError` once `timeoutMs` is up,
 * and as soon as `giveUp` says the caller has stopped waiting. Reading the
 * answer rejects with a `ServiceAnswerTooLongError` past `maxAnswerBytes`.
 */
export async function askService(url: string, init: ServiceRequest, timeoutMs: number, giveUp?: AbortSignal): Promise<Response> {
  const res = await fetch(url, {
    method: init.method,
    headers: { ...init.headers, 'User-Agent': await hubUserAgent() },
    body: init.body as BodyInit | undefined,
    cache: 'no-store',
    // The service answers where it is asked; anything else is not the service.
    redirect: 'error',
    // `giveUp` is the caller no longer wanting the answer: the ask ends then, deadline or not.
    signal: giveUp ? AbortSignal.any([AbortSignal.timeout(timeoutMs), giveUp]) : AbortSignal.timeout(timeoutMs),
  });
  return init.maxAnswerBytes === null ? res : capAnswer(res, init.maxAnswerBytes ?? SERVICE_ANSWER_MAX_BYTES);
}
