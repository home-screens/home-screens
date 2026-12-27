/**
 * The rules of the remote door, as pure functions: what may pass with no
 * sign-in, what a refusal looks like, and what is taken off a request and
 * its answer on the way through. `remote-door.ts` is the server that applies
 * them.
 *
 * The door refuses by default. At home the hub answers a good deal with no
 * sign-in on purpose (the kids' chore page, a Pi asking for its kiosk files,
 * every picture under `public/`), and each of those is right for a home
 * network and wrong for the internet. Listing what to close would miss the
 * next route someone adds; listing what is open cannot.
 */
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';
import { limitedAnswer, limitedPage, sessionMay, type SessionKind } from './phone-session-policy';
import { tooOldForPhoneRoutes } from './phone-app';
import { DOOR_DIRECT_HEADER, DOOR_SECRET_HEADER } from './remote-request';
import { DEVIOUS_PATH, matchesRoute } from './route-patterns';

/* ─── What passes with no sign-in ─────────────── */

interface OpenRoute {
  methods: readonly string[];
  /** An exact path, or a prefix when it ends in `/`. */
  path: string;
  /** Why a stranger may have it. */
  reason: string;
}

const READ: readonly string[] = ['GET', 'HEAD'];

/**
 * Everything the sign-in page needs and nothing else. All of it is the same
 * for every household. `remote-door-policy.test.ts` pins this list: adding
 * to it is a decision, not a fix.
 */
export const REMOTE_OPEN_ROUTES: readonly OpenRoute[] = [
  { methods: READ, path: '/login', reason: 'the sign-in page.' },
  { methods: READ, path: '/_next/static/', reason: 'the app\'s own scripts, styles and fonts, identical on every hub of this version.' },
  { methods: READ, path: '/favicon.ico', reason: 'the browser tab icon.' },
  { methods: READ, path: '/icon.svg', reason: 'the browser tab icon.' },
  { methods: READ, path: '/icons/', reason: 'the app icons a phone shows on its home screen.' },
  { methods: READ, path: '/manifest/', reason: 'names the app and its icons for a phone\'s home screen; nothing about the household.' },
  { methods: ['POST'], path: '/api/auth/login', reason: 'the door: it is how a sign-in is obtained.' },
  { methods: ['POST'], path: '/api/auth/logout', reason: 'clearing your own cookie needs no proof of who you are.' },
  { methods: READ, path: '/api/auth/status', reason: 'answers only whether a password is set, whether this browser is signed in and whether its address is turned away, which the sign-in page asks first.' },
  { methods: READ, path: '/api/i18n/', reason: 'the words on the sign-in page, the same for every household.' },
  { methods: READ, path: '/api/plugins/auth/callback', reason: 'where a plugin\'s account sign-in returns to; its signed state is the proof.' },
  { methods: READ, path: '/api/phone/hello', reason: 'tells the phone app that this is a Home Screens new enough for it, in one number, before anybody signs in.' },
  { methods: ['POST'], path: '/api/phone/hello', reason: 'how a phone checks that this is still its own Home Screens before it sends its key: the answer is worth nothing to anybody but that phone.' },
  { methods: ['POST'], path: '/api/phone/sign-in', reason: 'how a phone signed in to the account gets its key: the pass it carries is the proof, and the account\'s service is asked about it.' },
];

/**
 * Whether a stranger may have this. Judged on the path exactly as it was
 * sent as well as on the parsed one: `/icons//../api/chores` parses to
 * something under `/icons/`, and a second parser that folds the doubled
 * slash first reads it as `/api/chores`. A path the parser had to change at
 * all is never open.
 */
function isOpen(method: string, target: { pathname: string; rawPath: string }): boolean {
  if (target.rawPath !== target.pathname || DEVIOUS_PATH.test(target.rawPath)) return false;
  return REMOTE_OPEN_ROUTES.some((route) => route.methods.includes(method) && matchesRoute(route.path, target.pathname));
}

/**
 * The most a request with no sign-in may send. A password and a tick box
 * fit many times over. Before any route runs, the hub keeps a copy of each
 * request's body in memory, up to the size of the largest upload it takes,
 * so without this a stranger could fill a Pi's memory through the sign-in
 * route without making a single guess.
 */
const OPEN_BODY_BYTES = 8 * 1024;

/* ─── What a phone's key opens ────────────────── */

interface PhoneRoute {
  method: string;
  /** The exact path. A `:name` stands for one piece of it, never for a slash. */
  path: string;
  /** The most the request may send. */
  maxBodyBytes: number;
}

/** A few short fields fit many times over. */
const PHONE_BODY_BYTES = 8 * 1024;
/** A picture of at most 10 MB, and room for the form around it. */
export const PHONE_PHOTO_BODY_BYTES = 11 * 1024 * 1024;

/**
 * Everything the key of a phone that is signed in may ask for from outside,
 * each by its exact method and path, and nothing else: a stolen key must not
 * be worth more than what the app does with it. The app's `docs/CONTRACT.md`
 * describes them. Pinned in `remote-door-policy.test.ts` like the list above.
 *
 * Making a key is not here: that takes a sign-in with the password
 * (`POST /api/phone/keys`) or the account's pass (`/api/phone/sign-in`, on the
 * list above).
 */
export const REMOTE_PHONE_ROUTES: readonly PhoneRoute[] = [
  { method: 'POST', path: '/api/phone/session', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'GET', path: '/api/phone/today', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'GET', path: '/api/phone/dinner-photo', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'POST', path: '/api/phone/requests/:id', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'POST', path: '/api/phone/shopping', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'POST', path: '/api/phone/shopping/:itemId', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'POST', path: '/api/phone/timer', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'GET', path: '/api/phone/walls', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'POST', path: '/api/phone/photos', maxBodyBytes: PHONE_PHOTO_BODY_BYTES },
  { method: 'GET', path: '/api/phone/me', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'PUT', path: '/api/phone/me', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'DELETE', path: '/api/phone/me', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'PUT', path: '/api/phone/push', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'PUT', path: '/api/phone/view', maxBodyBytes: PHONE_BODY_BYTES },
  // A phone's key for home is asked for, and ended, with its key for outside, and here only.
  { method: 'POST', path: '/api/phone/home', maxBodyBytes: PHONE_BODY_BYTES },
  { method: 'DELETE', path: '/api/phone/home', maxBodyBytes: PHONE_BODY_BYTES },
  // Never set from outside. Listed so that the route says so itself (`400 phone.badRequest`), in words the app can show.
  { method: 'PUT', path: '/api/phone/kid-pin', maxBodyBytes: PHONE_BODY_BYTES },
];

/** The phone route a request names, or null. The door looks at a key only when there is one. */
export function phoneRouteFor(method: string, rawUrl: string | undefined): PhoneRoute | null {
  const target = parseTarget(rawUrl);
  // The same care as for an open path: one that could be read two ways is neither.
  if (!target || target.rawPath !== target.pathname || DEVIOUS_PATH.test(target.rawPath)) return null;
  return REMOTE_PHONE_ROUTES.find((route) => route.method === method.toUpperCase() && matchesRoute(route.path, target.pathname)) ?? null;
}

/* ─── The decision ────────────────────────────── */

export type DoorDecision =
  /**
   * Hand the request to the hub. `maxBodyBytes` is set for a request let
   * through with no sign-in or on a phone's key: the most it may send.
   */
  | { action: 'pass'; maxBodyBytes?: number }
  /** The hub has no password, so nothing may come in from outside. */
  | { action: 'no-password' }
  | { action: 'weak-password' }
  /** A page asked for with no sign-in: send the browser to the sign-in page. */
  | { action: 'sign-in'; location: string }
  /** An app too old for this hub, on the app's own routes, that the door would have refused for anything else. */
  | { action: 'app-too-old' }
  /** A phone's key that is not good any more, on a route of its own: the app is told to forget it. */
  | { action: 'phone-unknown' }
  /** Too many of those from one visitor. */
  | { action: 'phone-wait'; waitMs: number }
  /** A phone's key nobody can check, because the list of phones cannot be read: the app keeps its key and tries later. */
  | { action: 'phone-unreadable' }
  /** A phone's own sign-in, on something it is not for: the page to go to instead, or the refusal. */
  | { action: 'limited-page'; location: string }
  | { action: 'limited'; body: ReturnType<typeof limitedAnswer> }
  /** Anything else asked for with no sign-in. */
  | { action: 'refuse'; status: 400 | 401 };

/**
 * The request target as the door reads it, or null for one it will not
 * read: an absolute URL, a doubled leading slash (which a URL parser takes
 * for a host name), or anything that does not parse. `rawPath` is the path
 * as it was sent, before the parser folded anything.
 */
export function parseTarget(rawUrl: string | undefined): { pathname: string; search: string; rawPath: string } | null {
  if (!rawUrl || !rawUrl.startsWith('/') || rawUrl.startsWith('//') || rawUrl.includes('\\')) return null;
  try {
    const url = new URL(rawUrl, 'http://door.invalid');
    if (url.host !== 'door.invalid') return null;
    return { pathname: url.pathname, search: url.search, rawPath: rawUrl.split(/[?#]/, 1)[0] };
  } catch {
    return null;
  }
}

export interface DoorRequest {
  method: string;
  rawUrl: string | undefined;
  /** The `Accept` header, to tell a page from everything else. */
  accept: string | undefined;
  /**
   * The hub's password as the outside sees it: none, one not yet seen to be
   * long enough (`remote-password.ts`), or one that is.
   */
  password: 'none' | 'weak' | 'ok';
  /** The sign-in the request carries, once it checks out, or null for none. */
  signedIn: SessionKind | null;
  /** What the `Authorization` header holds, as the hub sees it: a phone's key that checks out, one that does not, or nothing. */
  phoneKey: PhoneKeyFound;
  /** The `User-Agent` header, which is where the phone app says which version it is. */
  userAgent?: string | undefined;
}

export type PhoneKeyFound = 'none' | 'good' | 'unreadable' | { waitMs: number };

/**
 * What the door does with one request. Order matters: no password, or one
 * too short for the outside, closes everything, a sign-in made with the
 * password lets anything through, a phone's own sign-in lets through what
 * `phone-session-policy.ts` lists for it, and with neither only the open list
 * passes, with a small limit on what it may send. A phone's key opens the
 * phone's own routes and is worth nothing anywhere else.
 *
 * A wall's cookie, the display key and a media token are not asked about on
 * purpose. Outside the home only a grown-up's sign-in counts, or a phone one
 * of them signed in.
 *
 * One thing comes before every refusal: an app too old for this hub, on the
 * app's own routes, is told that and nothing else. Its key may be perfectly
 * good, and "this phone is not signed in" would make it throw the key away
 * when all it needs is an update. A request that passes is told the same by
 * the route (`phone-answer.ts`).
 */
export function decideAtDoor(request: DoorRequest): DoorDecision {
  const decision = decideWhoeverAsks(request);
  if (decision.action === 'pass') return decision;
  const target = parseTarget(request.rawUrl);
  return target && tooOldForPhoneRoutes(target.pathname, request.userAgent) ? { action: 'app-too-old' } : decision;
}

function decideWhoeverAsks(request: DoorRequest): DoorDecision {
  const target = parseTarget(request.rawUrl);
  if (!target) return { action: 'refuse', status: 400 };
  if (request.password === 'none') return { action: 'no-password' };
  if (request.password === 'weak') return { action: 'weak-password' };
  const method = request.method.toUpperCase();
  if (request.signedIn === 'password') return { action: 'pass' };
  if (request.signedIn && target.rawPath === target.pathname && sessionMay(request.signedIn, method, target.pathname)) {
    // Only a grown-up's pages send pictures; the others have a few words to say.
    return request.signedIn === 'phone' ? { action: 'pass' } : { action: 'pass', maxBodyBytes: OPEN_BODY_BYTES };
  }
  if (isOpen(method, target)) return { action: 'pass', maxBodyBytes: OPEN_BODY_BYTES };
  const phoneRoute = phoneRouteFor(method, request.rawUrl);
  if (phoneRoute && request.phoneKey !== 'none') {
    if (request.phoneKey === 'good') return { action: 'pass', maxBodyBytes: phoneRoute.maxBodyBytes };
    if (request.phoneKey === 'unreadable') return { action: 'phone-unreadable' };
    const { waitMs } = request.phoneKey;
    return waitMs > 0 ? { action: 'phone-wait', waitMs } : { action: 'phone-unknown' };
  }
  const wantsPage =
    (method === 'GET' || method === 'HEAD')
    && !target.pathname.startsWith('/api/')
    && (request.accept ?? '').includes('text/html');
  if (request.signedIn) {
    return wantsPage
      ? { action: 'limited-page', location: limitedPage(request.signedIn, target.pathname + target.search) }
      : { action: 'limited', body: limitedAnswer(request.signedIn) };
  }
  if (!wantsPage) return { action: 'refuse', status: 401 };
  return { action: 'sign-in', location: `/login?from=${encodeURIComponent(target.pathname + target.search)}` };
}

/* ─── Headers on the way in ───────────────────── */

/**
 * Headers that belong to one connection and must not be passed along
 * (RFC 9110 section 7.6.1), plus `Expect`, which the door has already
 * answered.
 */
const HOP_BY_HOP: ReadonlySet<string> = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'expect',
]);

/**
 * Header families a visitor must never be able to hand the hub: the hub's
 * own stamps (`x-hs-*`, which include the door's secret) and the ones Next
 * uses to talk to itself, one of which once let a caller skip the proxy
 * file entirely.
 */
const INTERNAL_PREFIXES: readonly string[] = ['x-hs-', 'x-middleware-', 'x-invoke-'];

function namedByConnection(headers: IncomingHttpHeaders | OutgoingHttpHeaders): Set<string> {
  const value = headers.connection;
  const text = Array.isArray(value) ? value.join(',') : typeof value === 'string' ? value : '';
  return new Set(text.split(',').map((name) => name.trim().toLowerCase()).filter(Boolean));
}

function dropsOnTheWay(name: string, named: Set<string>): boolean {
  const lower = name.toLowerCase();
  return HOP_BY_HOP.has(lower) || named.has(lower);
}

/**
 * Headers a tunnel uses to say who the visitor is and what address they
 * typed. The hub believes them for a request the door passed on, so they
 * count only when a tunnel wrote them.
 */
const FORWARDING_HEADERS: ReadonlySet<string> = new Set([
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'forwarded',
]);

/**
 * The headers the hub is given for a request the door lets through: the
 * visitor's own, less the connection's and the internal ones, plus the
 * secret that marks it as remote.
 *
 * `fromTunnel` is false when whoever connected to the door is not the
 * tunnel (a device that reached the door's port by itself, which a
 * published Docker port allows, or a tunnel the hub could not recognise).
 * Nothing it says about who the visitor is counts, so its forwarding
 * headers are dropped and the hub is told no address at all: the visitor is
 * `unknown`, which no list of allowed addresses matches. The address it
 * connected from is not used in their place. In a container that is a
 * private address, and a household that allows its home network would be
 * allowing every visitor.
 */
export function headersForHub(headers: IncomingHttpHeaders, secret: string, fromTunnel = true): OutgoingHttpHeaders {
  const named = namedByConnection(headers);
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || dropsOnTheWay(name, named)) continue;
    const lower = name.toLowerCase();
    if (INTERNAL_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;
    if (!fromTunnel && FORWARDING_HEADERS.has(lower)) continue;
    out[name] = value;
  }
  out[DOOR_SECRET_HEADER] = secret;
  // The hub is told, so that nothing is proved to an address such a caller chose (`cameStraightToDoor`).
  if (!fromTunnel) out[DOOR_DIRECT_HEADER] = '1';
  return out;
}

/* ─── Headers on the way out ──────────────────── */

/** Paths whose answers are the same for everyone and may be kept by any cache. */
function isSharedAsset(pathname: string): boolean {
  return pathname.startsWith('/_next/static/');
}

/**
 * The `Cache-Control` an answer leaves the door with.
 *
 * A tunnel service keeps a copy of anything that looks like a file (it goes
 * by the extension, and a cookie on the request does not stop it), so a
 * family picture fetched once by a signed-in parent could be handed to the
 * next stranger who asked for the same address. `private` is the word that
 * forbids a shared copy; `no-cache` and `max-age=0` do not. The hub's own
 * `max-age` is kept so the family's browser can still hold on to pictures.
 */
function cacheControlForOutside(pathname: string, value: string | undefined): string | undefined {
  if (isSharedAsset(pathname)) return value;
  const kept = (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const name = part.split('=')[0].toLowerCase();
      return part !== '' && name !== 'public' && name !== 'private' && name !== 's-maxage';
    });
  if (kept.length === 0) return 'private, no-store';
  return ['private', ...kept].join(', ');
}

/** Headers that speak to a shared cache directly and could contradict `private`. */
const SHARED_CACHE_HEADERS: ReadonlySet<string> = new Set([
  'cdn-cache-control',
  'cloudflare-cdn-cache-control',
  'surrogate-control',
]);

/** The headers a visitor is given for the hub's answer. */
export function headersForVisitor(pathname: string, headers: IncomingHttpHeaders): OutgoingHttpHeaders {
  const named = namedByConnection(headers);
  const out: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || dropsOnTheWay(name, named)) continue;
    const lower = name.toLowerCase();
    if (lower === 'cache-control') continue;
    if (!isSharedAsset(pathname) && SHARED_CACHE_HEADERS.has(lower)) continue;
    out[name] = value;
  }
  const current = headers['cache-control'];
  const cacheControl = cacheControlForOutside(pathname, Array.isArray(current) ? current.join(', ') : current);
  if (cacheControl) out['cache-control'] = cacheControl;
  return out;
}
