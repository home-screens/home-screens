/**
 * Trying, from this hub, everything a connection from outside depends on,
 * and saying how each went: names, ports, certificates and the clock. Run
 * when somebody makes a diagnostics bundle, so that one file tells a home
 * network that is in the way from a service that is down.
 *
 * Each check answers for itself, never rejects and gives up by itself, and
 * they run side by side. None sends anything that proves who this hub is.
 */

import { promises as dns, Resolver } from 'node:dns';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import { isPrivateAddressLiteral } from './private-address';
import { whyItFailed } from './remote-access-history';

const PUBLIC_LOOKUPS = ['1.1.1.1', '1.0.0.1'];
const LOOKUP_MS = 4_000;
const CONNECT_MS = 5_000;

/** Addresses found, or the reason none were. */
export interface NameFound { addresses: string[]; failed: string | null; ms: number }
export interface NameCheck {
  /** As every program on this computer looks names up. */
  here: NameFound;
  /** As the hub looks up the list of relays: asking the same name servers, past anything this computer keeps. */
  direct: NameFound;
  /** As a public name server answers, past whatever this home uses. */
  elsewhere: NameFound;
}
export interface PortCheck { host: string; port: number; open: boolean; failed: string | null; ms: number }
export interface CertificateCheck {
  host: string;
  /** This computer trusts what it was shown. */
  trusted: boolean;
  failed: string | null;
  issuer: string | null;
  validTo: string | null;
  ms: number;
}

async function timed<T>(ms: number, ask: () => Promise<T>): Promise<{ value: T | null; failed: string | null; ms: number }> {
  const began = Date.now();
  let timer: NodeJS.Timeout | undefined;
  try {
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(), { code: 'timed out' })), ms); });
    return { value: await Promise.race([ask(), late]), failed: null, ms: Date.now() - began };
  } catch (error) {
    return { value: null, failed: whyItFailed(error), ms: Date.now() - began };
  } finally {
    clearTimeout(timer);
  }
}

async function found(ask: () => Promise<string[]>): Promise<NameFound> {
  const { value, failed, ms } = await timed(LOOKUP_MS, ask);
  // Which address at home it was is nobody's business. That it was one is the finding.
  return { addresses: [...new Set((value ?? []).map((ip) => (isPrivateAddressLiteral(ip) ? 'an address inside this home' : ip)))].sort(), failed, ms };
}

export async function checkName(host: string): Promise<NameCheck> {
  const outside = new Resolver({ timeout: LOOKUP_MS, tries: 1 });
  outside.setServers(PUBLIC_LOOKUPS);
  const [here, direct, elsewhere] = await Promise.all([
    found(async () => (await dns.lookup(host, { all: true })).map(({ address }) => address)),
    found(() => dns.resolve4(host)),
    found(() => new Promise((resolve, reject) => { outside.resolve4(host, (error, addresses) => (error ? reject(error) : resolve(addresses))); })),
  ]);
  return { here, direct, elsewhere };
}

export async function checkPort(host: string, port: number): Promise<PortCheck> {
  let socket: net.Socket | undefined;
  const { failed, ms } = await timed(CONNECT_MS, () => new Promise<void>((resolve, reject) => {
    socket = net.connect({ host, port });
    socket.once('connect', resolve);
    socket.on('error', reject);
  }));
  socket?.destroy();
  return { host, port, open: failed === null, failed, ms };
}

/** What this host proves itself with, as seen from here: a home whose network opens secure connections shows itself in the issuer. */
export async function checkCertificate(host: string, port = 443): Promise<CertificateCheck> {
  let socket: tls.TLSSocket | undefined;
  const { value, failed, ms } = await timed(CONNECT_MS, () => new Promise<Omit<CertificateCheck, 'host' | 'ms' | 'failed'> & { why: string | null }>((resolve, reject) => {
    // Looked at whether it is trusted or not. Nothing is sent over this connection.
    socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false }, () => {
      const shown = socket!.getPeerCertificate();
      const trusted = socket!.authorized;
      const issuer = [shown.issuer?.O, shown.issuer?.CN].flat().filter(Boolean).join(', ');
      resolve({ trusted, issuer: issuer || null, validTo: shown.valid_to ?? null, why: trusted ? null : String(socket!.authorizationError ?? 'not trusted') });
    });
    socket.on('error', reject);
  }));
  socket?.destroy();
  return { host, trusted: value?.trusted ?? false, failed: failed ?? value?.why ?? null, issuer: value?.issuer ?? null, validTo: value?.validTo ?? null, ms };
}

/** The public name servers people choose by hand. Any other may be this home's own router, under its public address. */
const PUBLIC_NAME_SERVERS = [
  '1.1.1.1', '1.0.0.1', '2606:4700:4700::1111', '2606:4700:4700::1001', '8.8.8.8', '8.8.4.4', '2001:4860:4860::8888', '2001:4860:4860::8844',
  '9.9.9.9', '149.112.112.112', '2620:fe::fe', '2620:fe::9', '208.67.222.222', '208.67.220.220',
];

function whichNameServer(server: string): string {
  // `[address]:port`, `address:port` or an address alone.
  const address = /^\[(.*)\](?::\d+)?$/.exec(server)?.[1] ?? /^([\d.]+):\d+$/.exec(server)?.[1] ?? server;
  if (PUBLIC_NAME_SERVERS.includes(address)) return address;
  return isPrivateAddressLiteral(address) ? 'one inside this home' : 'another one';
}

/** What kind of network this is, without a single address of this home. */
export function networkHere(env: Record<string, string | undefined> = process.env) {
  const addresses = Object.values(os.networkInterfaces()).flatMap((list) => list ?? []).filter(({ internal }) => !internal);
  return {
    ipv4: addresses.some(({ family }) => family === 'IPv4'),
    ipv6: addresses.some(({ family, address }) => family === 'IPv6' && !isPrivateAddressLiteral(address)),
    nameServers: dns.getServers().map(whichNameServer),
    proxySettings: ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'NODE_TLS_REJECT_UNAUTHORIZED'].filter((name) => env[name] || env[name.toLowerCase()]),
  };
}
