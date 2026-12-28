/**
 * "Send to support": the diagnostics bundle without the family's setup, sent
 * to the Home Screens Plus service this hub is linked to. Unlike a backup it
 * is not locked, since people there read it, so it only ever goes when a
 * grown-up presses the button.
 */
import { linkedService } from './remote-access-link';
import { askService } from './remote-service-fetch';

/** The most the service takes. A real one is well under a megabyte or two. */
const SUPPORT_FILE_MOST_BYTES = 8 * 1024 * 1024;
/** Long enough for the largest one over a slow home line. */
const SEND_TIMEOUT_MS = 3 * 60_000;

export type SupportFileProblem =
  | 'notLinked'
  /** Several were sent today already. */
  | 'tooMany'
  /** No answer, or one that is not an answer. */
  | 'unreachable'
  /** The service would not take it. */
  | 'notTaken';

export type SupportFileOutcome =
  /** `keptUntil` is when the service removes it, in milliseconds. */
  | { ok: true; keptUntil: number }
  | { ok: false; problem: SupportFileProblem };

/** `gather` makes the file, and is only called on a hub that has somewhere to send it. */
export async function sendSupportFile(gather: () => Promise<Uint8Array>): Promise<SupportFileOutcome> {
  const linked = await linkedService();
  if (!linked) return { ok: false, problem: 'notLinked' };
  const file = await gather();
  if (file.byteLength > SUPPORT_FILE_MOST_BYTES) return { ok: false, problem: 'notTaken' };
  try {
    const res = await askService(`${linked.serviceUrl}/v1/hub/support-files`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/zip', Authorization: `Bearer ${linked.hubKey}` },
      body: file,
    }, SEND_TIMEOUT_MS);
    if (res.status === 429) return { ok: false, problem: 'tooMany' };
    if (res.status >= 500) return { ok: false, problem: 'unreachable' };
    if (!res.ok) return { ok: false, problem: 'notTaken' };
    const { keptUntil } = await res.json() as { keptUntil?: unknown };
    return typeof keptUntil === 'number' ? { ok: true, keptUntil } : { ok: false, problem: 'unreachable' };
  } catch {
    return { ok: false, problem: 'unreachable' };
  }
}
