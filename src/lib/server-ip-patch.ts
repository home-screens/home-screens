/**
 * Stamps the real TCP peer address onto every incoming HTTP request as
 * `x-hs-client-ip`, whether that peer is a trusted proxy as
 * `x-hs-via-trusted-proxy`, whether a forwarding header came with it as
 * `x-hs-forwarded`, the address the request arrived on as `x-hs-local-ip`,
 * whether it came in through the remote door as `x-hs-remote`, and whether
 * it reached that door without the tunnel as `x-hs-door-direct`, before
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
import { DOOR_DIRECT_HEADER, DOOR_SECRET_HEADER, REMOTE_HEADER, getDoorSecret } from './remote-request';
import { safeEqual } from './signed-payload';

const LOOPBACK_PEERS: ReadonlySet<string> = new Set(['127.0.0.1', '::1']);

/**
 * Whether the remote door passed this request on. Its secret is the proof,
 * and it only ever sends from the hub itself. The header is removed either
 * way, so no route or log ever holds the secret.
 *
 * `unproved` is a request that carries a door secret the hub does not hold:
 * the door closed while the request was on its way through it, or somebody
 * made the header up. It came in at neither door, and is answered here and
 * goes no further. Calling it one from outside once only took trust away;
 * since a phone's key and the proof it is shown are each good at one door,
 * that would let anybody at home pick the door with one header. Calling it
 * one from home would let a visitor in because the door shut behind them.
 *
 * The stamp is on every server in this process, the remote door's own
 * included, so a visitor who writes the header on a request to the door is
 * answered the same way there, before the door looks at it.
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

/**
 * Stamps the request. False for one that is to go no further: it said it came
 * through the door and did not, so nothing knows which door it came in at.
 * What it sent in place of the hub's own marks is removed all the same.
 *
 * @internal Exported for its tests.
 */
export function stampClientIp(req: http.IncomingMessage, trustedProxies: string[]): boolean {
  const xff = req.headers['x-forwarded-for'];
  // Overwrites any client-supplied value, like the headers below.
  const local = req.socket?.localAddress;
  req.headers[LOCAL_IP_HEADER] = local ? normalizeIp(local) : '';
  const through = cameThroughTheDoor(req);
  // Only the door's word counts for this one, and it is read before anything is written over it.
  const straightToDoor = through === 'door' && req.headers[DOOR_DIRECT_HEADER] === '1';
  if (through === 'unproved') {
    for (const mark of [REMOTE_HEADER, DOOR_DIRECT_HEADER, CLIENT_IP_HEADER, FORWARDED_HEADER, VIA_TRUSTED_PROXY_HEADER]) delete req.headers[mark];
    return false;
  }
  req.headers[DOOR_DIRECT_HEADER] = straightToDoor ? '1' : '0';
  if (through === 'door') {
    // The door is the proxy here, whatever HS_TRUSTED_PROXIES says: the
    // visitor is whoever the tunnel named, and the host and scheme the
    // tunnel forwarded are the ones the visitor used.
    req.headers[REMOTE_HEADER] = '1';
    req.headers[CLIENT_IP_HEADER] = remoteVisitorIp(Array.isArray(xff) ? xff.join(',') : xff);
    req.headers[FORWARDED_HEADER] = '1';
    req.headers[VIA_TRUSTED_PROXY_HEADER] = '1';
    return true;
  }
  req.headers[REMOTE_HEADER] = '0';
  req.headers[CLIENT_IP_HEADER] = resolveClientIp(
    req.socket?.remoteAddress,
    Array.isArray(xff) ? xff.join(',') : xff,
    trustedProxies,
  );
  req.headers[FORWARDED_HEADER] = xff || req.headers['forwarded'] || req.headers['x-real-ip'] ? '1' : '0';
  req.headers[VIA_TRUSTED_PROXY_HEADER] = isTrustedProxyPeer(req.socket?.remoteAddress, trustedProxies) ? '1' : '0';
  return true;
}

/** The answer to a request that goes no further. The connection is closed, so nothing the caller sends after it is read as a new request. */
function refuse(res: http.ServerResponse | undefined): void {
  if (!res || res.headersSent) return;
  const body = JSON.stringify({ error: 'Home Screens could not take that request.' });
  res.writeHead(400, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', Connection: 'close' });
  res.end(body);
}

function wrapEmit(proto: { emit: EmitFn }, trustedProxies: string[]): void {
  const originalEmit = proto.emit;
  proto.emit = function (event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'request' && args[0] && !stampClientIp(args[0] as http.IncomingMessage, trustedProxies)) {
      // Answered here: no proxy, route or page is ever asked.
      (args[0] as http.IncomingMessage).resume();
      refuse(args[1] as http.ServerResponse | undefined);
      return true;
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
