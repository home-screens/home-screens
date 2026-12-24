/**
 * Handing locked notifications to the remote access service, which passes
 * them on to Apple or Google (`POST /v1/hub/push`). Every answer is checked
 * before it is believed, and nothing here logs: a token or a sealed message never ends
 * up in a file.
 *
 * No imports, and the fetch is handed in, as in `remote-service.ts`.
 */

export interface PushMessage {
  token: string;
  environment: 'sandbox' | 'production' | 'android';
  sealed: string;
  /** A later message with the same one takes the earlier one's place on the phone. */
  collapseId?: string;
  urgent?: true;
  /** How long the message is worth sending for. Left out, Apple keeps trying for as long as it likes. */
  ttlSeconds?: number;
}

/** `notReady`: the service cannot reach phones of this kind yet. The others in the batch are not held up by it. */
const STATUSES = ['sent', 'gone', 'failed', 'tooMany', 'notReady'] as const;
export type PushStatus = (typeof STATUSES)[number];

export type PushAnswer =
  /** One status for each message, in the order they were sent. */
  | { ok: true; statuses: PushStatus[] }
  /** This hub's notifications are not taken just now, and asking again soon will not change that. */
  | { ok: false; reason: 'notNow'; code: string }
  /** No answer, or one that is not an answer. */
  | { ok: false; reason: 'unreachable' };

export type PushFetch = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<Response>;

/** The most messages the service takes in one call. */
export const PUSH_BATCH = 20;
const RETRY_WAIT_MS = 1000;

/** No subscription, a hub the service does not know, a service without this route, or asked too often. */
const NOT_NOW = new Set([401, 402, 404, 429]);

const isStatus = (value: unknown): value is PushStatus => (STATUSES as readonly unknown[]).includes(value);

/** One call. Sent again once when the connection dropped, but not after running out of time: by then it may well have been sent. */
export async function pushToPhones(serviceUrl: string, hubKey: string, messages: readonly PushMessage[], fetchImpl: PushFetch): Promise<PushAnswer> {
  const send = () => fetchImpl(`${serviceUrl}/v1/hub/push`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${hubKey}` },
    body: JSON.stringify({ messages }),
  });
  try {
    const res = await send().catch(async (error: unknown) => {
      if (error instanceof Error && error.name === 'TimeoutError') throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_WAIT_MS));
      return send();
    });
    const json = await res.json().catch(() => null) as { results?: unknown; error?: { code?: unknown } } | null;
    if (!res.ok) {
      const code = json?.error?.code;
      if (NOT_NOW.has(res.status) || code === 'push.notReady') {
        return { ok: false, reason: 'notNow', code: typeof code === 'string' ? code : String(res.status) };
      }
      return { ok: false, reason: 'unreachable' };
    }
    const statuses = Array.isArray(json?.results) ? json.results.map((result: { status?: unknown } | null) => result?.status) : [];
    // Answers are matched to phones by their place, so a list of another length says nothing.
    if (statuses.length !== messages.length || !statuses.every(isStatus)) return { ok: false, reason: 'unreachable' };
    return { ok: true, statuses };
  } catch {
    return { ok: false, reason: 'unreachable' };
  }
}
