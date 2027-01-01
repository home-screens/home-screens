import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { readFileSync, statSync } from 'fs';
import path from 'path';
import { ADDRESS_NOT_ALLOWED, CROSS_ORIGIN } from '@/lib/access-refusals';
import { authPosture, sessionSecret } from '@/lib/auth-posture';
import { CLIENT_IP_HEADER } from '@/lib/client-ip';
import { getDataRoot } from '@/lib/data-root';
import { isIpAllowed } from '@/lib/ip-allowlist';
import { APP_TOO_OLD_STATUS, appTooOldBody, tooOldForPhoneRoutes } from '@/lib/phone-app';
import { limitedAnswer, limitedPage, provenByKey, sessionMay } from '@/lib/phone-session-policy';
import { addressAsked, doorOf, readSession, sessionCookieName, sessionOnOpenHub } from '@/lib/session-cookie';
import { statSignature } from '@/lib/stat-signature';
import { isDisallowedCrossOriginWrite, MUTATING_METHODS, parseAllowedOrigins } from '@/lib/same-origin';

/* ─── Cached auth config ─────────────────────── */

interface AuthConfig {
  enabled: boolean;
  /** What a session cookie is signed with (`sessionSecret`); null when the file holds none, and then no cookie is good. */
  cookieSecret: string | null;
  sessionEpoch: number | undefined;
  ipAllowlist: string[];
  ipRestrictAccess: boolean;
}

let authConfigCache: { value: AuthConfig; signature: string } | null = null;
let unreadableStats = 0;

/**
 * Identity of auth.json on disk. Every writer replaces the file (the store's
 * tmp + rename, the reset script's rename) or rewrites it in place, so any
 * change moves at least one of inode, size and mtime. A stat that fails for a
 * reason other than "no file" gets a one-off signature: the cache never
 * answers for a file it could not look at.
 */
function authFileSignature(filePath: string): string {
  try {
    return statSignature(statSync(filePath, { throwIfNoEntry: false }));
  } catch {
    return `unreadable:${++unreadableStats}`;
  }
}

/**
 * Read auth config from data/auth.json, cached against the file's identity
 * rather than a clock. The auth-state reader in src/lib/auth.ts keeps its own
 * cache of the same file; a timed cache on each meant the two could disagree
 * for up to 5s after a write, and this gate kept answering 401 to cookie-less
 * writes after the password had already been turned off.
 * Reads synchronously: the gate runs on every request, and after the first
 * read the common case is one stat call against the cached signature.
 * Returns auth-enabled flag plus IP allowlist state for access restriction.
 */
function getAuthConfig(): AuthConfig {
  const filePath = path.join(getDataRoot(), 'data', 'auth.json');
  const signature = authFileSignature(filePath);
  if (authConfigCache && authConfigCache.signature === signature) {
    return authConfigCache.value;
  }

  let enabled = false;
  let cookieSecret: string | null = null;
  let sessionEpoch: number | undefined;
  let ipAllowlist: string[] = [];
  let ipRestrictAccess = false;
  try {
    // The one rule for "is a password set", shared with the guards in
    // src/lib/auth.ts so the gate and the routes behind it always agree.
    const state = JSON.parse(readFileSync(filePath, 'utf-8'));
    ({ enabled, ipAllowlist, ipRestrictAccess } = authPosture(state));
    cookieSecret = sessionSecret(state);
    if (typeof state?.sessionEpoch === 'number') sessionEpoch = state.sessionEpoch;
  } catch (e: unknown) {
    // ENOENT = file doesn't exist → auth disabled (default state)
    // Any other error (corrupt JSON, permission denied) → fail closed
    if (e && typeof e === 'object' && 'code' in e && (e as NodeJS.ErrnoException).code === 'ENOENT') {
      enabled = false;
    } else {
      enabled = true;
    }
  }

  const value: AuthConfig = { enabled, cookieSecret, sessionEpoch, ipAllowlist, ipRestrictAccess };
  authConfigCache = { value, signature };
  return value;
}

/* ─── IP allowlist helpers ───────────────────── */

/**
 * Client IP for the access-restriction gate. Mirrors getClientIP in
 * api-utils.ts: reads only the server-stamped `x-hs-client-ip` header
 * (written from the TCP peer by the instrumentation patch in
 * `lib/server-ip-patch.ts`), never the spoofable `X-Forwarded-For` /
 * `X-Real-IP`. Missing header fails closed as 'unknown' (never allowlisted).
 */
function extractIp(request: NextRequest): string {
  return request.headers.get(CLIENT_IP_HEADER) || 'unknown';
}

/* ─── Route classification ───────────────────── */

/**
 * Public auth routes that must always be reachable (even without a session cookie).
 */
const PUBLIC_AUTH_ROUTES = [
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/status',
  // Shared OAuth2 redirect target for plugins. The provider redirects the
  // user's browser here with no session cookie; the route only acts on a
  // validly HMAC-signed `state` (see the route file for the full rationale).
  '/api/plugins/auth/callback',
  // A phone signed in to the account asking for its key. It has nothing yet
  // but the pass in its body, which the route has the service check.
  '/api/phone/sign-in',
  // A phone asking the hub to show who it is before it sends its key. It holds
  // the key back until then, so there is nothing for this gate to check.
  '/api/phone/hello',
];

/**
 * POST routes accessible without auth: used by display-side plugins and
 * display-only Pi reporters.
 *
 * - /api/plugins/proxy/…: display-side plugin network proxy. The plugin
 *   proxy validates the plugin is installed + enabled and enforces its own
 *   domain allowlist + rate limiting.
 * - /api/display/hw-stats: the per-Pi bash reporter's endpoint. Gated
 *   route-side by requireAdoptedDisplay (displayId must appear in
 *   config.displays), which replaces password auth for this one path. The
 *   reporter runs on a display-only Pi with no session and no bearer token.
 * - /api/display/claim: a wall page with no cookie asking to be let in. It
 *   has nothing to prove itself with yet; the route decides what, if
 *   anything, it gets (src/lib/display-admission.ts).
 */
function isDisplayAccessiblePost(pathname: string): boolean {
  if (pathname.startsWith('/api/plugins/proxy/')) return true;
  if (pathname === '/api/display/hw-stats') return true;
  if (pathname === '/api/display/claim') return true;
  // Wi-Fi setup on the hub's own touchscreen. The route answers only that
  // screen, and only while the hub has no network (src/lib/wall-wifi-join.ts).
  if (pathname === '/api/display/wifi') return true;
  return false;
}

/**
 * POST routes the unauthenticated /chores kid view needs:
 *   /api/chores       → toggle a chore completion
 *   /api/chores/grab  → grab a bonus chore, or let it go
 *   /api/rewards      → redeem a reward
 *   /api/grown-up-code/unlock → check the grown-up code before a ticked job
 *                        (rate limited per address and per hub)
 *
 * Exact match (not prefix): the admin-only sub-paths /api/chores/data and
 * /api/rewards/data must stay protected, since reward editing and manual
 * balance adjustments live there. Both handlers do their own input
 * validation and (for redemptions) balance checks.
 */
const KID_VIEW_POST_ROUTES = new Set(['/api/chores', '/api/chores/grab', '/api/rewards', '/api/rewards/goal', '/api/grown-up-code/unlock']);

function isKidViewPost(pathname: string): boolean {
  return KID_VIEW_POST_ROUTES.has(pathname);
}

function isPublicAuthRoute(pathname: string): boolean {
  return PUBLIC_AUTH_ROUTES.some((r) => pathname === r);
}

/**
 * Protected GET routes: editor-only or expose sensitive info.
 * Every write method (`MUTATING_METHODS`: POST, PUT, PATCH, DELETE) on /api/*
 * is protected by default (except public auth routes and the display and
 * kid-view POSTs above), so only GET routes need explicit listing here.
 */
const PROTECTED_GET_ROUTES = [
  // Saved notes are the family's keepsakes: a phone or the editor reads
  // them, a wall never does.
  '/api/saved-notes',
  '/api/secrets',
  '/api/calendars',
  // The events a family hid: titles and all, for the phone and the editor's list.
  '/api/calendar/hidden',
  '/api/backgrounds/directories',
  '/api/backup/pictures',
  // Automatic backups: their status, copies and download link token. The
  // copy a link fetches is /api/backup/latest, which proves itself with the
  // token instead.
  '/api/backup/auto',
  // Browsing Immich, Unsplash or NASA one picture at a time is for choosing
  // a picture in the editor; a wall reads /api/photo-source/media instead.
  '/api/photo-source/browse',
  // What a wall is showing, for the phone's "On the wall now" card.
  '/api/art',
  '/api/system/backups',
  // What the hub is called, for the phone's and the editor's box to show.
  '/api/hub-name',
  // The earlier saves list: when the screens were saved and how much is in each.
  '/api/config/saves',
  '/api/system/changelog',
  '/api/system/version',
  '/api/system/status',
  '/api/system/system-update',
  '/api/auth/password',
  '/api/auth/google',
  '/api/auth/google/device',
  '/api/auth/google/status',
  // The phones signed in to this hub, for the editor's list.
  '/api/phones',
  // What the phone app reads, each by name: only /api/phone/hello, the one
  // question it asks before anybody has signed in, stays out of this list.
  '/api/phone/today',
  '/api/phone/dinner-photo',
  '/api/phone/walls',
  '/api/phone/me',
  // The whole day in one answer, for the phone pages' Today page.
  '/api/today',
];

function isProtectedRoute(pathname: string, method: string): boolean {
  // Editor and remote pages: always protected. So are the setup pages: once
  // a password exists, finishing setup takes a sign-in like everything else.
  if (pathname.startsWith('/editor') || pathname.startsWith('/remote')) return true;
  if (pathname === '/setup' || pathname.startsWith('/setup/')) return true;

  // API write operations: protected (except public auth routes, display-accessible
  // POSTs, and the LAN-public kid-view POSTs the /chores route depends on).
  // The method set is the cross-origin gate's, so the two never disagree on
  // what counts as a write.
  if (pathname.startsWith('/api/') && MUTATING_METHODS.has(method)) {
    if (isPublicAuthRoute(pathname)) return false;
    if (method === 'POST' && isDisplayAccessiblePost(pathname)) return false;
    if (method === 'POST' && isKidViewPost(pathname)) return false;
    return true;
  }

  // Specific GET routes that are editor-only
  if (PROTECTED_GET_ROUTES.some((r) => pathname === r || pathname.startsWith(r + '/'))) {
    return true;
  }

  return false;
}

/* ─── Cross-origin writes ────────────────────── */

// Parsed once per process; the env var cannot change at runtime.
const allowedOrigins = parseAllowedOrigins(process.env.HS_ALLOWED_ORIGINS);

/* ─── Proxy ──────────────────────────────────── */

/**
 * Next.js 16 proxy.
 *
 * Three responsibilities:
 * 1. IP access restriction: blocks non-allowlisted IPs from all routes
 *    except /login, /api/auth/status, /api/health and /api/system/ready
 *    (when enabled via settings).
 * 2. Cross-origin write rejection on /api/*: the one gate that runs even
 *    with auth disabled, because it defends against attackers who are not on
 *    the LAN at all and so are not covered by the trusted-network assumption.
 * 3. Sign-in gate (only when auth is enabled): a phone's own sign-in is good
 *    for the pages and routes `phone-session-policy.ts` lists and refused
 *    everywhere else, the routes open to anybody at home included; a page
 *    needs a valid session cookie; an API route needs some credential to be
 *    there, and the guard inside its handler decides whether it is good.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method;

  // An app too old for this hub is told that in place of any refusal below:
  // "sign in again" or "not on the list" would send somebody looking for a
  // fault that an update mends. What passes is told the same by the route.
  const refuse = (body: object, status: number) => (tooOldForPhoneRoutes(pathname, request.headers.get('user-agent'))
    ? Response.json(appTooOldBody(), { status: APP_TOO_OLD_STATUS })
    : Response.json(body, { status }));

  const config = getAuthConfig();

  // ─── IP access restriction ─────────────────
  // Runs before auth checks so non-allowlisted IPs can't even reach the login page
  // via a protected route. /login and /api/auth/status are always exempt so the
  // login page can render its "IP restricted" note. /api/health is exempt
  // because the upgrade pipeline probes it from the Pi's own loopback address,
  // which an allowlist rarely names, to decide whether a new release booted;
  // it answers only the version, build, schema and uptime. /api/system/ready
  // is exempt for the same caller: it answers whether the saved data can be
  // read, as check names only.
  if (config.ipRestrictAccess && config.ipAllowlist.length > 0) {
    if (pathname !== '/login' && pathname !== '/api/auth/status' && pathname !== '/api/health' && pathname !== '/api/system/ready') {
      const clientIp = extractIp(request);
      if (!isIpAllowed(clientIp, config.ipAllowlist)) {
        if (pathname.startsWith('/api/')) {
          return refuse(ADDRESS_NOT_ALLOWED, 403);
        }
        // Page routes → redirect to /login (where the note explains the
        // situation), remembering the page so it can go back by itself once
        // this address is allowed again: the screen plugged into the hub has
        // nobody at a keyboard to find its way back to /display.
        const loginUrl = new URL('/login', request.url);
        loginUrl.searchParams.set('from', pathname + request.nextUrl.search);
        return NextResponse.redirect(loginUrl);
      }
    }
  }

  // ─── Cross-origin write gate ────────────────
  // Deliberately BEFORE the `config.enabled` early-return below: a
  // password-less install is exactly the one that needs this. "Trusted LAN" is
  // an accepted trade-off for people on the network; it says nothing about a
  // web page someone in the house happens to open, which can drive their
  // browser into issuing writes here without a preflight.
  if (
    pathname.startsWith('/api/') &&
    isDisallowedCrossOriginWrite({
      method,
      origin: request.headers.get('origin'),
      host: request.headers.get('host'),
      forwardedHost: request.headers.get('x-forwarded-host'),
      allowedOrigins,
    })
  ) {
    return refuse(CROSS_ORIGIN, 403);
  }

  // ─── Auth cookie gate ───────────────────────
  const door = doorOf(request);
  const sessionCookie = request.cookies.get(sessionCookieName(door))?.value;
  const carried = sessionCookie && config.cookieSecret ? readSession(sessionCookie, { host: addressAsked(request.headers), door }, config.cookieSecret, config.sessionEpoch) : null;
  // With no password everything is open, and the one sign-in that still
  // counts is a phone's in kid view, which only takes away.
  const session = config.enabled ? carried : sessionOnOpenHub(carried);

  // Before asking whether the route is protected at all. What a phone may do
  // is a list, so a route that is open at home, or one added tomorrow with no
  // guard, is not on it until somebody puts it there.
  if (session && !provenByKey(pathname) && !sessionMay(session.kind, method, pathname)) {
    return pathname.startsWith('/api/')
      // With no password the one sign-in that counts is a phone's in kid view, which is left with the PIN there.
      ? refuse(limitedAnswer(session.kind, { withPin: !config.enabled }), 403)
      : NextResponse.redirect(new URL(limitedPage(session.kind, pathname + request.nextUrl.search), request.url));
  }

  // If auth is not enabled, let everything else through
  if (!config.enabled) return NextResponse.next();

  if (!isProtectedRoute(pathname, method)) return NextResponse.next();

  if (pathname.startsWith('/api/')) {
    // Only that some credential is there: the route's own guard
    // (requireSession, requireDisplayAuth) checks whether it is good.
    const bearer = (request.headers.get('authorization') ?? '').startsWith('Bearer ');
    if (sessionCookie || bearer || request.cookies.get('hs-display')?.value || request.nextUrl.searchParams.has('token')) {
      return NextResponse.next();
    }
    return refuse({ error: 'Authentication required' }, 401);
  }

  // A page has no guard behind this one, and /remote carries the family's
  // screens and chores in its HTML, so here the sign-in itself is checked. A
  // display key or a wall's own cookie is not a sign-in: neither the editor
  // nor the phone page works with one.
  if (session) return NextResponse.next();

  // Page route: redirect to login (preserve query string so settings
  // params like ?section= / ?page= survive)
  const loginUrl = new URL('/login', request.url);
  const from = pathname + request.nextUrl.search;
  loginUrl.searchParams.set('from', from);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: [
    // IP restriction needs to cover ALL routes, not just auth-protected ones,
    // so we use a broad matcher that excludes only static assets.
    '/((?!_next/static|_next/image|favicon\\.ico|manifest|icons/|\\.well-known).*)',
  ],
};
