/**
 * Asking for the family's address from outside, to see the request arrive
 * back at this hub's own door.
 *
 * The plain way is to ask for it by name, as any phone would. That can
 * fail for up to half an hour on a home whose name lookup was asked about
 * the address before it existed: the answer "no such name" is remembered,
 * by the hub's computer or by the home's router, and the hub would give
 * up on an address that works for everybody else. So when the home says
 * there is no such name, the hub asks a public lookup instead and goes
 * straight to where that points, still by the address's own name, so the
 * far end proves itself the same way.
 *
 * Nothing here reads the answer. What counts is the number arriving at
 * the door, which only happens when the address leads to this hub.
 */

import { Resolver } from 'node:dns/promises';
import https from 'node:https';
import { isPrivateAddressLiteral } from './private-address';

/** The public lookup asked when the home's own says no: Cloudflare's, which already carries the address. */
const PUBLIC_LOOKUPS = ['1.1.1.1', '1.0.0.1'];
const LOOKUP_TIMEOUT_MS = 3_000;

export interface AddressTryDeps {
  /** Asks by name. Rejects when it could not ask. */
  ask(url: string, headers: Record<string, string>, timeoutMs: number): Promise<void>;
  /** Where a public lookup says the name is, or null. */
  lookUpElsewhere(host: string): Promise<string | null>;
  /** Asks the computer at `ip`, as `host`. Rejects when it could not ask. */
  askAt(ip: string, host: string, path: string, headers: Record<string, string>, timeoutMs: number): Promise<void>;
}

/** Whether a failed ask failed because the name could not be found, as opposed to the far end not answering. */
function nameWasNotFound(error: unknown): boolean {
  for (let now: unknown = error, depth = 0; now && typeof now === 'object' && depth < 5; depth++) {
    const { code, cause } = now as { code?: unknown; cause?: unknown };
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return true;
    now = cause;
  }
  return false;
}

/**
 * One try of the address. Never rejects, and says nothing of how it went:
 * the door knows whether the request arrived.
 */
export async function tryFamilyAddress(
  address: string, path: string, headers: Record<string, string>, timeoutMs: number, parts: Partial<AddressTryDeps> = {},
): Promise<void> {
  const deps = { ...REAL, ...parts };
  let url: URL;
  try {
    url = new URL(path, address);
  } catch {
    return;
  }
  try {
    await deps.ask(url.href, headers, timeoutMs);
    return;
  } catch (error) {
    // Only an address out on the internet has a public lookup to ask.
    if (url.protocol !== 'https:' || !nameWasNotFound(error)) return;
  }
  try {
    const ip = await deps.lookUpElsewhere(url.hostname);
    // A public name that points into a home is not the family's address.
    if (!ip || isPrivateAddressLiteral(ip)) return;
    await deps.askAt(ip, url.hostname, `${url.pathname}${url.search}`, headers, timeoutMs);
  } catch {
    // Not answering yet.
  }
}

const REAL: AddressTryDeps = {
  async ask(url, headers, timeoutMs) {
    const res = await fetch(url, { headers, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel().catch(() => {});
  },

  async lookUpElsewhere(host) {
    const resolver = new Resolver({ timeout: LOOKUP_TIMEOUT_MS, tries: 1 });
    resolver.setServers(PUBLIC_LOOKUPS);
    const found = await resolver.resolve4(host).catch(() => [] as string[]);
    return found[0] ?? null;
  },

  askAt(ip, host, path, headers, timeoutMs) {
    return new Promise<void>((resolve, reject) => {
      const req = https.request({
        host: ip, port: 443, servername: host, path, method: 'GET', headers: { ...headers, host }, timeout: timeoutMs, agent: false,
      }, (res) => {
        res.resume();
        res.once('end', resolve);
        res.once('error', reject);
      });
      req.once('timeout', () => req.destroy(new Error('timed out')));
      req.once('error', reject);
      req.end();
    });
  },
};
