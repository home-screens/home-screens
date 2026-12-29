/**
 * What the service hands a hub to connect with. There are two kinds, and
 * which one a hub gets is the service's choice:
 *
 *   cloudflared   a tunnel at Cloudflare. A visit is unlocked there and sent
 *                 on to the hub.
 *   frp           a line to each of the service's own relays (`frpc`). A
 *                 visit passes the relay still locked and is unlocked here,
 *                 so the hub also holds a certificate for its address
 *                 (`remote-relay-certificate.ts`). Each relay is shown a
 *                 pass of its own, which no other relay takes: one relay
 *                 that somebody got into cannot sign in to the others as
 *                 this hub.
 *
 * Every field is checked before it is believed: some of them end up in a
 * settings file for a program the hub runs. Pure.
 */

export interface TunnelConnector {
  kind: 'cloudflared';
  /** The secret the helper signs in with. */
  token: string;
}

export interface RelayConnector {
  kind: 'frp';
  /** The name to look up for the relays. The hub connects to every address listed there. */
  join: string;
  /** The one address this hub may serve, such as `smith.example`, and the name it serves it under. */
  host: string;
  hub: string;
  /**
   * The pass for each relay, by the relay's address as `join` lists it. The secret of this kind. A relay is shown
   * its own and nothing else, so one with no pass here is not signed in to until the service has been asked again.
   */
  passes: Record<string, string>;
  /** The service's own certificate authority, in PEM, or a few of them. A relay that cannot show it was signed by one of these is not the service's, and is never shown the pass. */
  relayAuthority: string;
  /** When the pass runs out. A new one is asked for well before. */
  passUntil: number;
}

export type Connector = TunnelConnector | RelayConnector;
export type ConnectorKind = Connector['kind'];

/** One run of base64, with nothing that could be read as anything else. */
const TUNNEL_TOKEN = /^[A-Za-z0-9+/_=-]{16,4096}$/;
const RELAY_PASS = /^v1\.[A-Za-z0-9_-]{16,4000}\.[A-Za-z0-9_-]{16,200}$/;
/** One to four, one after the other: while the authority is being replaced, both are good. */
const CERTIFICATES = /^(?:-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]{100,8000}\n-----END CERTIFICATE-----\n){1,4}$/;
const HUB_ID = /^[A-Za-z0-9-]{8,64}$/;
/** As `join` lists them. */
const RELAY_ADDRESS = /^(?:\d{1,3}\.){3}\d{1,3}$/;
/** Far more than a group has, and a hub connects to a few of them. */
const MAX_PASSES = 64;
/** A whole name in lower case, never a bare word and never a number address. */
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

export const isHostName = (value: unknown): value is string => typeof value === 'string' && HOST.test(value);

/** The passes by relay, or null when any of it is not what it should be. None at all is what a hub was handed before there was one for each relay. */
function readPasses(value: unknown): Record<string, string> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const each = Object.entries(value);
  if (each.length > MAX_PASSES || !each.every(([relay, pass]) => RELAY_ADDRESS.test(relay) && typeof pass === 'string' && RELAY_PASS.test(pass))) return null;
  return Object.fromEntries(each) as Record<string, string>;
}

/** Whether both hold the same passes, and so came from one answer of the service. */
export const samePasses = (one: RelayConnector, other: RelayConnector): boolean =>
  JSON.stringify([one.passUntil, one.passes]) === JSON.stringify([other.passUntil, other.passes]);

/** `newer` is a kind this release has never heard of: the service is ahead of it. Null is no answer at all. */
export function readConnector(value: unknown): Connector | 'newer' | null {
  if (!value || typeof value !== 'object') return null;
  const { kind, token, join, host, hub, relayAuthority, passUntil } = value as Record<string, unknown>;
  const passes = readPasses((value as { passes?: unknown }).passes);
  if (kind === 'cloudflared') return typeof token === 'string' && TUNNEL_TOKEN.test(token) ? { kind, token } : null;
  if (kind === 'frp') {
    if (!isHostName(join) || !isHostName(host)) return null;
    if (typeof hub !== 'string' || !HUB_ID.test(hub)) return null;
    if (typeof relayAuthority !== 'string' || !CERTIFICATES.test(relayAuthority)) return null;
    if (typeof passUntil !== 'number' || !Number.isFinite(passUntil) || !passes) return null;
    return { kind, join, host, hub, passes, relayAuthority, passUntil };
  }
  return typeof kind === 'string' && kind !== '' ? 'newer' : null;
}
