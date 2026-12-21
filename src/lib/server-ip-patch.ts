/**
 * Stamps the real TCP peer address onto every incoming HTTP request as
 * `x-hs-client-ip`, whether that peer is a trusted proxy as
 * `x-hs-via-trusted-proxy`, whether a forwarding header came with it as
 * `x-hs-forwarded`, the address the request arrived on as `x-hs-local-ip`,
 * and whether it came in through the remote door as `x-hs-remote`, before
 * Next.js (proxy or route handlers) sees it.
 *
 * Why a prototype patch: App Router route handlers receive a web-standard
 * Request with no socket access, and the bundled Next server only fills
 * `x-forwarded-for` from the socket when the header is ABSENT
 * (`req.headers['x-forwarded-for'] ??= socket.remoteAddress`), so a
 * client-supplied value passes through untouched. Hooking
 * `Server.prototype.emit('request', …)` is the one place the socket and the
 * headers coexist for every request, regardless of whether the server was
 * created before or after this module loads.
 *
 * Installed once at boot by `src/instrumentation.ts` (nodejs runtime only).
 */
import http from 'node:http';
import https from 'node:https';
import {
  CLIENT_IP_HEADER,
  FORWARDED_HEADER,
  LOCAL_IP_HEADER,
  VIA_TRUSTED_PROXY_HEADER,
  isTrustedProxyPeer,
  parseTrustedProxies,
  remoteVisitorIp,
  resolveClientIp,
} from './client-ip';
import { normalizeIp } from './ip-allowlist';
import { DOOR_SECRET_HEADER, REMOTE_HEADER, getDoorSecret } from './remote-request';
import { safeEqual } from './signed-payload';

const LOOPBACK_PEERS: ReadonlySet<string> = new Set(['127.0.0.1', '::1']);

/**
 * Whether the remote door passed this request on. Its secret is the proof,
 * and it only ever sends from the hub itself. The header is removed either
 * way, so no route or log ever holds the secret.
 *
 * `unproved` is a request that carries a door secret the hub does not hold:
 * the door closed while the request was on its way through it, or somebody
 * made the header up. It is marked as from outside, which only ever takes
 * trust away, so a visitor is never taken for someone at home because the
 * door shut behind them. Nothing else it says about itself is believed.
 */
function cameThroughTheDoor(req: http.IncomingMessage): 'door' | 'unproved' | 'no' {
  const carried = req.headers[DOOR_SECRET_HEADER];
  delete req.headers[DOOR_SECRET_HEADER];
  if (carried === undefined) return 'no';
  const secret = getDoorSecret();
  if (!secret || typeof carried !== 'string') return 'unproved';
  const peer = req.socket?.remoteAddress ? normalizeIp(req.socket.remoteAddress) : '';
  return LOOPBACK_PEERS.has(peer) && safeEqual(carried, secret) ? 'door' : 'unproved';
}

const INSTALLED_FLAG = Symbol.for('home-screens.clientIpPatchInstalled');

type EmitFn = (event: string | symbol, ...args: unknown[]) => boolean;

/** @internal Exported for its tests. */
export function stampClientIp(req: http.IncomingMessage, trustedProxies: string[]): void {
  const xff = req.headers['x-forwarded-for'];
  // Overwrites any client-supplied value, like the headers below.
  const local = req.socket?.localAddress;
  req.headers[LOCAL_IP_HEADER] = local ? normalizeIp(local) : '';
  const through = cameThroughTheDoor(req);
  if (through === 'door') {
    // The door is the proxy here, whatever HS_TRUSTED_PROXIES says: the
    // visitor is whoever the tunnel named, and the host and scheme the
    // tunnel forwarded are the ones the visitor used.
    req.headers[REMOTE_HEADER] = '1';
    req.headers[CLIENT_IP_HEADER] = remoteVisitorIp(Array.isArray(xff) ? xff.join(',') : xff);
    req.headers[FORWARDED_HEADER] = '1';
    req.headers[VIA_TRUSTED_PROXY_HEADER] = '1';
    return;
  }
  req.headers[REMOTE_HEADER] = through === 'unproved' ? '1' : '0';
  req.headers[CLIENT_IP_HEADER] = resolveClientIp(
    req.socket?.remoteAddress,
    Array.isArray(xff) ? xff.join(',') : xff,
    trustedProxies,
  );
  req.headers[FORWARDED_HEADER] = xff || req.headers['forwarded'] || req.headers['x-real-ip'] ? '1' : '0';
  req.headers[VIA_TRUSTED_PROXY_HEADER] = isTrustedProxyPeer(req.socket?.remoteAddress, trustedProxies) ? '1' : '0';
}

function wrapEmit(proto: { emit: EmitFn }, trustedProxies: string[]): void {
  const originalEmit = proto.emit;
  proto.emit = function (event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'request' && args[0]) {
      stampClientIp(args[0] as http.IncomingMessage, trustedProxies);
    }
    return originalEmit.call(this, event, ...args);
  };
}

/** Idempotent: the flag lives on globalThis so dev-mode module reloads don't double-wrap. */
export function installClientIpStamping(): void {
  const g = globalThis as { [INSTALLED_FLAG]?: boolean };
  if (g[INSTALLED_FLAG]) return;
  g[INSTALLED_FLAG] = true;

  const trustedProxies = parseTrustedProxies(process.env.HS_TRUSTED_PROXIES);
  wrapEmit(http.Server.prototype as unknown as { emit: EmitFn }, trustedProxies);
  // https.Server extends tls.Server, not http.Server; patch it separately.
  wrapEmit(https.Server.prototype as unknown as { emit: EmitFn }, trustedProxies);
}
