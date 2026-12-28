/**
 * The certificate a hub on relays unlocks its visits with.
 *
 * The hub makes the key and never sends it anywhere. It sends a signing
 * request to the service, which gets the certificate from an issuer, and
 * asks again until it is there. The key and the request are kept together:
 * the same request asked again gets the same certificate, or a renewed one
 * once it is time, and another request would be one of the few new
 * certificates a week there are for every home together.
 *
 * When to renew is the service's to say, never counted here: issuers move
 * it, and certificates are getting shorter.
 */

import { createPrivateKey, createPublicKey, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { ensureRemoteHelperDir, remoteHelperDir, writeHelperFile } from './remote-helper-file';
import { signingRequest } from './remote-signing-request';
import type { CertificateAnswer, ServiceFailure } from './remote-service';

export const relayKeyPath = () => path.join(remoteHelperDir(), 'relay-key.pem');
export const relayChainPath = () => path.join(remoteHelperDir(), 'relay-chain.pem');
/** What this hub knows the service's relays by, written afresh from the connector before each start of a line. */
export const relayAuthorityPath = () => path.join(remoteHelperDir(), 'relay-authority.pem');
const requestPath = () => path.join(remoteHelperDir(), 'relay-request.json');

/** The most the hub waits between two asks, whatever it is told. */
const MAX_ASK_MS = 60_000;
/** One that has not come by now is not coming. The service gives an order up after an hour. */
const GIVE_UP_MS = 10 * 60_000;

/** The host this hub holds a working certificate for, or null. */
export async function certificateHeldFor(now: number): Promise<{ host: string } | null> {
  try {
    const { host } = JSON.parse(await fs.readFile(requestPath(), 'utf8')) as { host: string };
    const [chain, key] = await Promise.all([fs.readFile(relayChainPath(), 'utf8'), fs.readFile(relayKeyPath(), 'utf8')]);
    return fits(chain, key, host, now) ? { host } : null;
  } catch {
    return null;
  }
}

/** Whether this chain is for this key and this address, and good now. */
function fits(chain: string, key: string, host: string, now: number): boolean {
  try {
    const first = new X509Certificate(chain);
    return first.checkPrivateKey(createPrivateKey(key)) && first.checkHost(host, { wildcards: false }) !== undefined && Date.parse(first.validTo) > now;
  } catch {
    return false;
  }
}

/** The request for `host`, made once and kept with its key. Another address gets another key. */
async function requestFor(host: string): Promise<string> {
  try {
    const kept = JSON.parse(await fs.readFile(requestPath(), 'utf8')) as { host?: unknown; csr?: unknown; publicKey?: unknown };
    // A power cut between the two files would leave a request for a key that is not here.
    const publicKey = createPublicKey(await fs.readFile(relayKeyPath(), 'utf8')).export({ type: 'spki', format: 'der' }).toString('base64');
    if (kept.host === host && typeof kept.csr === 'string' && kept.publicKey === publicKey) return kept.csr;
  } catch {
    // None yet, or one that cannot be read.
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const csr = signingRequest(host, privateKey).toString('base64url');
  await ensureRemoteHelperDir();
  await fs.rm(relayChainPath(), { force: true });
  await writeHelperFile(relayKeyPath(), privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  await writeHelperFile(requestPath(), JSON.stringify({ host, csr, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }));
  return csr;
}

export interface CertificateDeps {
  now(): number;
  wait(ms: number): Promise<void>;
  /** One ask of the service. */
  ask(csr: string): Promise<CertificateAnswer | ServiceFailure>;
  /** False once whoever wanted the certificate has given up. */
  live(): boolean;
}

/**
 * Asks for the certificate of `host` until it is here and kept. `changed`
 * says whether it is another one than the hub already had.
 */
export async function obtainCertificate(host: string, deps: CertificateDeps): Promise<{ ok: true; changed: boolean } | ServiceFailure> {
  const csr = await requestFor(host);
  const until = deps.now() + GIVE_UP_MS;
  while (deps.live() && deps.now() < until) {
    const answer = await deps.ask(csr);
    if (!answer.ok) return answer;
    if (answer.state === 'ready') {
      if (answer.host !== host || !fits(answer.chain, await fs.readFile(relayKeyPath(), 'utf8'), host, deps.now())) return { ok: false, reason: 'unreachable' };
      const before = await fs.readFile(relayChainPath(), 'utf8').catch(() => null);
      if (before === answer.chain) return { ok: true, changed: false };
      await writeHelperFile(relayChainPath(), answer.chain);
      return { ok: true, changed: true };
    }
    await deps.wait(Math.min(answer.askAgainInMs, MAX_ASK_MS));
  }
  return { ok: false, reason: 'unreachable' };
}
