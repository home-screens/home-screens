import { execFileSync } from 'child_process';
import { createPrivateKey, generateKeyPairSync } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { remoteHelperDir } from '../remote-helper-file';
import { certificateHeldFor, obtainCertificate, relayChainPath, relayKeyPath } from '../remote-relay-certificate';
import type { CertificateAnswer, ServiceFailure } from '../remote-service';
import { signingRequest } from '../remote-signing-request';

const HOST = 'smith.example';
const openssl = (args: string[], input?: string | Buffer) => execFileSync('openssl', args, { input, stdio: ['pipe', 'pipe', 'pipe'] }).toString();

/** A made-up issuer's certificate for the hub's own key, or for another. */
async function certificate(host = HOST, key?: string, days = 90): Promise<string> {
  const file = path.join(remoteHelperDir(), 'issuer-in');
  await fs.writeFile(file, key ?? await fs.readFile(relayKeyPath(), 'utf8'));
  try {
    return openssl(['req', '-new', '-x509', '-key', file, '-subj', '/CN=made up', '-days', String(days), '-addext', `subjectAltName=DNS:${host}`]);
  } finally {
    await fs.rm(file);
  }
}

/** The service, answering each ask in turn with what the test makes then. */
function rig(...answers: Array<() => Promise<CertificateAnswer | ServiceFailure>>) {
  const world = { now: Date.now(), asked: [] as string[], waits: [] as number[], live: true };
  const obtain = () => obtainCertificate(HOST, {
    now: () => world.now,
    wait: async (ms) => { world.waits.push(ms); world.now += ms; },
    ask: async (csr) => { world.asked.push(csr); return (answers.length > 1 ? answers.shift()! : answers[0])(); },
    live: () => world.live,
  });
  return { world, obtain };
}
const working = (askAgainInMs: number) => async () => ({ ok: true, state: 'working', askAgainInMs }) as const;
const ready = (chain: () => Promise<string>, host = HOST) => async () => ({ ok: true, state: 'ready', host, chain: await chain() }) as const;

beforeEach(() => fs.rm(remoteHelperDir(), { recursive: true, force: true }));

describe('the signing request', () => {
  it.each([HOST, `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.example`])('is one openssl reads and finds rightly signed, for %s and nothing else', (host) => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const read = openssl(['req', '-inform', 'DER', '-noout', '-text'], signingRequest(host, privateKey));
    expect(read).toContain('ecdsa-with-SHA256');
    expect(read.match(/DNS:\S+/g)).toEqual([`DNS:${host}`]);
    expect(() => openssl(['req', '-inform', 'DER', '-noout', '-verify'], signingRequest(host, privateKey))).not.toThrow();
  });
});

describe('getting the certificate', () => {
  it('asks until it is there, as slowly as it is told, and keeps key and certificate for the hub alone', async () => {
    const { world, obtain } = rig(working(15_000), working(5_000), ready(certificate));
    expect(await certificateHeldFor(world.now)).toBeNull();
    expect(await obtain()).toEqual({ ok: true, changed: true });
    expect(world.waits).toEqual([15_000, 5_000]);
    expect(new Set(world.asked).size).toBe(1);
    expect(await certificateHeldFor(world.now)).toEqual({ host: HOST });
    for (const file of [relayKeyPath(), relayChainPath()]) expect((await fs.stat(file)).mode & 0o777).toBe(0o600);
  });

  it('asks with the same request again, so a restart or a renewal is never one more new certificate', async () => {
    const { world, obtain } = rig(ready(certificate));
    await obtain();
    const chain = await fs.readFile(relayChainPath(), 'utf8');
    const again = rig(ready(async () => chain));
    expect(await again.obtain()).toEqual({ ok: true, changed: false });
    const renewed = rig(ready(certificate));
    expect(await renewed.obtain()).toEqual({ ok: true, changed: true });
    expect(new Set([...world.asked, ...again.world.asked, ...renewed.world.asked]).size).toBe(1);
  });

  it('makes a new key when the one there is belongs to another request', async () => {
    const { world, obtain } = rig(ready(certificate));
    await obtain();
    await fs.writeFile(relayKeyPath(), generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
    await obtain();
    expect(new Set(world.asked).size).toBe(2);
    expect(await certificateHeldFor(world.now)).toEqual({ host: HOST });
  });

  it.each<[string, () => Promise<string>, string?]>([
    ['for another key', async () => certificate(HOST, generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())],
    ['for another address', () => certificate('jones.example')],
    ['said to be for another address', certificate, 'jones.example'],
    ['that is nonsense', async () => 'nonsense'],
  ])('keeps no certificate %s', async (_name, chain, host) => {
    const { world, obtain } = rig(ready(chain, host));
    expect(await obtain()).toEqual({ ok: false, reason: 'unreachable' });
    expect(await certificateHeldFor(world.now)).toBeNull();
  });

  it('counts one that has run out as none', async () => {
    const { world, obtain } = rig(ready(certificate));
    await obtain();
    expect(await certificateHeldFor(world.now + 91 * 24 * 60 * 60_000)).toBeNull();
  });

  it('keeps the one it has when the service cannot give another', async () => {
    await rig(ready(certificate)).obtain();
    expect(await rig(async () => ({ ok: false, reason: 'unreachable' })).obtain()).toEqual({ ok: false, reason: 'unreachable' });
    expect(await certificateHeldFor(Date.now())).toEqual({ host: HOST });
  });

  it('gives up after a while, and at once when nobody wants it any more', async () => {
    const slow = rig(working(60_000));
    expect((await slow.obtain()).ok).toBe(false);
    expect(slow.world.asked).toHaveLength(10);
    const off = rig(working(1000));
    off.world.live = false;
    expect((await off.obtain()).ok).toBe(false);
    expect(off.world.asked).toEqual([]);
  });

  it('never sends the key', async () => {
    const { world, obtain } = rig(ready(certificate));
    await obtain();
    const { d } = createPrivateKey(await fs.readFile(relayKeyPath(), 'utf8')).export({ format: 'jwk' });
    expect(Buffer.from(world.asked[0], 'base64url').includes(Buffer.from(d!, 'base64url'))).toBe(false);
  });
});
