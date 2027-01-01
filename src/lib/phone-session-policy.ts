/**
 * What a phone's own sign-in may ask for, as pure rules.
 *
 * The app trades its key for a sign-in on the family's pages
 * (`POST /api/phone/session`). A lost phone holds that sign-in, so it is worth
 * only what those pages do: every page and every method and path is written
 * down here, and anything else is refused, a route added tomorrow included.
 * Nobody has to remember. `phone-session-policy.test.ts` pins the lists and
 * walks every route under `src/app/api`, so adding to them is a decision that
 * shows up in a review.
 *
 * The same question is asked in three places, so none of them is the only one
 * in the way: the remote door, `src/proxy.ts` (which sees every request, the
 * routes with no guard included) and the guards in `auth.ts`.
 *
 * Left off on purpose, because what they do goes on after the phone is
 * removed, or stops the hub: the whole config, plugins, keys, backups and
 * restoring one, updates, the network, restarting, letting a wall in, the
 * grown-up code, and the list of phones. The pages hide those or ask for the
 * password.
 */
import { matchesRoute } from './route-patterns';

/**
 * - `password`: somebody typed the password. Nothing here holds it back.
 * - `phone`: the sign-in a phone's key was traded for, in a grown-up's view.
 * - `kid`: the same, from a phone in kid view.
 * - `setup`: the password typed into the app itself, good for making the
 *   phone's key and nothing else.
 */
export type SessionKind = 'password' | 'phone' | 'kid' | 'setup';

interface SessionRoute {
  methods: readonly string[];
  /** An exact path, `:name` for one piece of it, or everything under it when it ends in `/`. */
  path: string;
  /** Set when a use of it outlasts the phone: what stays, and why the pages cannot do without. */
  keeps?: string;
}

const GET = ['GET'] as const;
const POST = ['POST'] as const;

/** What any page needs to draw itself. None of it says anything about the household. */
const PAGE_FILES: readonly SessionRoute[] = [
  { methods: GET, path: '/_next/static/' },
  { methods: GET, path: '/icon.svg' },
  { methods: GET, path: '/api/i18n/:locale' },
  { methods: GET, path: '/api/health' },
];

const FAMILY_DATA = 'the family\'s own lists, which these pages are for.';

/** Everything `/remote` and `/chores` ask for. */
export const PHONE_SESSION_ROUTES: readonly SessionRoute[] = [
  ...PAGE_FILES,
  { methods: GET, path: '/remote' },
  { methods: GET, path: '/chores' },

  // Signing in with the password, for what is not on this list, and out again.
  { methods: GET, path: '/login' },
  { methods: GET, path: '/api/auth/status' },
  { methods: POST, path: '/api/auth/login' },
  { methods: POST, path: '/api/auth/logout' },
  { methods: GET, path: '/api/system/address' },
  { methods: GET, path: '/api/system/stats' },
  { methods: ['GET', 'PUT'], path: '/api/hub-name', keeps: 'what the hub is called, one name in the config. A family with two hubs tells them apart by it, and typing another puts it back.' },

  // Control: the walls.
  { methods: GET, path: '/api/displays' },
  { methods: GET, path: '/api/display/status' },
  { methods: GET, path: '/api/display/wake' },
  { methods: GET, path: '/api/display/sleep' },
  { methods: GET, path: '/api/display/next-screen' },
  { methods: GET, path: '/api/display/prev-screen' },
  { methods: POST, path: '/api/display/brightness' },
  { methods: POST, path: '/api/display/alert' },
  { methods: POST, path: '/api/display/clear-alerts' },
  { methods: POST, path: '/api/display/module-command' },
  { methods: POST, path: '/api/display/show-photo' },
  { methods: POST, path: '/api/display/show-recipe' },
  { methods: POST, path: '/api/display/hide-recipe' },
  { methods: POST, path: '/api/display/profile', keeps: 'which of the saved profiles is on, one name in the config. It is a button on the Control tab, and another tap puts it back.' },
  { methods: GET, path: '/api/art/now' },
  { methods: GET, path: '/api/backgrounds/rotate' },
  { methods: POST, path: '/api/art/hidden', keeps: 'a painting not to show again.' },

  // Chores and rewards.
  { methods: ['GET', 'POST'], path: '/api/chores' },
  { methods: POST, path: '/api/chores/grab' },
  { methods: POST, path: '/api/chores/skip' },
  { methods: POST, path: '/api/chores/put-back' },
  { methods: ['GET', 'PUT'], path: '/api/chores/data', keeps: FAMILY_DATA },
  { methods: ['PUT'], path: '/api/chores/settings', keeps: 'how bonus chores are grabbed.' },
  { methods: ['GET', 'POST'], path: '/api/rewards' },
  { methods: POST, path: '/api/rewards/goal' },
  { methods: GET, path: '/api/rewards/ledger' },
  { methods: POST, path: '/api/rewards/requests/:id' },
  { methods: ['PUT', 'POST'], path: '/api/rewards/data', keeps: FAMILY_DATA },
  { methods: ['PUT'], path: '/api/rewards/ask-first', keeps: 'whether children ask before a reward is taken. The switch is on the Rewards page.' },
  { methods: GET, path: '/api/grown-up-code' },
  { methods: POST, path: '/api/grown-up-code/unlock' },

  // The family, on the settings sheet and wherever a person is picked.
  { methods: ['GET', 'PUT'], path: '/api/family', keeps: FAMILY_DATA },
  { methods: ['PUT'], path: '/api/family/groups', keeps: FAMILY_DATA },
  { methods: GET, path: '/api/timetables' },

  // Lists.
  { methods: ['GET', 'POST'], path: '/api/todo/lists', keeps: FAMILY_DATA },
  { methods: ['PATCH', 'DELETE'], path: '/api/todo/lists/:listId', keeps: FAMILY_DATA },
  { methods: POST, path: '/api/todo/lists/:listId/items', keeps: FAMILY_DATA },
  { methods: ['PATCH', 'DELETE'], path: '/api/todo/lists/:listId/items/:itemId', keeps: FAMILY_DATA },

  // Calendar.
  { methods: GET, path: '/api/calendar' },
  { methods: GET, path: '/api/calendar/entry' },
  { methods: POST, path: '/api/calendar/events', keeps: 'events in the family\'s calendar.' },
  { methods: ['GET', 'PATCH', 'DELETE'], path: '/api/calendar/events/:id', keeps: 'events in the family\'s calendar.' },
  { methods: ['GET', 'POST'], path: '/api/calendar/hidden', keeps: 'events hidden from the walls.' },
  { methods: ['DELETE'], path: '/api/calendar/hidden/:id' },

  // The Today page: the whole day in one answer.
  { methods: GET, path: '/api/today' },

  // Notes.
  { methods: ['GET', 'POST'], path: '/api/notes', keeps: FAMILY_DATA },
  { methods: ['PATCH', 'DELETE'], path: '/api/notes/:id', keeps: FAMILY_DATA },
  { methods: ['GET', 'POST'], path: '/api/day-notes', keeps: FAMILY_DATA },
  { methods: ['PATCH', 'DELETE'], path: '/api/day-notes/:id', keeps: FAMILY_DATA },
  { methods: ['GET', 'PATCH', 'POST'], path: '/api/saved-notes', keeps: FAMILY_DATA },
  { methods: GET, path: '/api/saved-notes/summary' },
  { methods: GET, path: '/api/saved-notes/export' },
  { methods: POST, path: '/api/saved-notes/remove', keeps: FAMILY_DATA },
  { methods: GET, path: '/api/saved-notes/:id/picture' },

  // Meals, and Mealie where the family uses it.
  { methods: ['GET', 'PUT'], path: '/api/meals/data', keeps: FAMILY_DATA },
  { methods: POST, path: '/api/meals/favorite', keeps: FAMILY_DATA },
  { methods: POST, path: '/api/meals/ratings', keeps: FAMILY_DATA },
  { methods: POST, path: '/api/meals/typed', keeps: FAMILY_DATA },
  { methods: POST, path: '/api/meals/grocery', keeps: FAMILY_DATA },
  { methods: ['GET', 'PUT'], path: '/api/mealie/plan', keeps: 'the menu in Mealie.' },
  { methods: POST, path: '/api/mealie/plan/suggest', keeps: 'the menu in Mealie.' },
  { methods: GET, path: '/api/mealie/categories' },
  { methods: GET, path: '/api/mealie/cookbooks' },
  { methods: GET, path: '/api/mealie/recipes' },
  { methods: GET, path: '/api/mealie/image/:recipeId' },
  { methods: GET, path: '/api/mealie/validate' },
  { methods: ['GET', 'PUT'], path: '/api/mealie/shopping', keeps: 'which Mealie list the family shops from.' },
  { methods: POST, path: '/api/mealie/shopping/items', keeps: 'the shopping list in Mealie.' },
  { methods: POST, path: '/api/mealie/shopping/recipe', keeps: 'the shopping list in Mealie.' },
  { methods: ['PATCH', 'DELETE'], path: '/api/mealie/shopping/items/:itemId', keeps: 'the shopping list in Mealie.' },

  // Timers.
  { methods: ['GET', 'PUT'], path: '/api/timers/routines', keeps: FAMILY_DATA },
  { methods: ['GET', 'POST'], path: '/api/timers/session' },

  // Photos and the family's own icons.
  { methods: ['POST', 'DELETE'], path: '/api/backgrounds', keeps: 'the family\'s pictures: adding one and deleting one is what the Photos tab is.' },
  { methods: GET, path: '/api/backgrounds/inventory' },
  { methods: ['POST', 'PATCH', 'DELETE'], path: '/api/backgrounds/directories', keeps: 'the albums on the Photos tab.' },
  { methods: POST, path: '/api/backgrounds/move', keeps: 'the albums on the Photos tab.' },
  { methods: GET, path: '/api/backgrounds/serve' },
  { methods: GET, path: '/api/google-picker/status' },
  { methods: ['GET', 'POST', 'DELETE'], path: '/api/google-picker/session' },
  { methods: ['GET', 'POST'], path: '/api/google-picker/import', keeps: 'pictures added to the library, with the Google account a grown-up connected on a computer.' },
  { methods: ['GET', 'POST'], path: '/api/icloud/import', keeps: 'pictures added to the library.' },
  { methods: ['GET', 'POST'], path: '/api/custom-icons', keeps: 'the family\'s own icons.' },
  { methods: ['PATCH', 'DELETE'], path: '/api/custom-icons/:id', keeps: 'the family\'s own icons.' },
  { methods: GET, path: '/api/custom-icons/serve' },
];

/** The kids' page and what it asks for. A write is also held to the children the phone is for (`kidMayActFor`). */
export const KID_SESSION_ROUTES: readonly SessionRoute[] = [
  ...PAGE_FILES,
  { methods: GET, path: '/chores' },
  { methods: ['GET', 'POST'], path: '/api/chores' },
  { methods: POST, path: '/api/chores/grab' },
  { methods: ['GET', 'POST'], path: '/api/rewards' },
  { methods: POST, path: '/api/rewards/goal' },
  { methods: GET, path: '/api/rewards/ledger' },
  { methods: GET, path: '/api/grown-up-code' },
  { methods: POST, path: '/api/grown-up-code/unlock' },
  { methods: GET, path: '/api/custom-icons/serve' },
];

/** Making the phone's key: what the password typed into the app is for. The sign-in page is there for whoever ends up on it. */
const SETUP_SESSION_ROUTES: readonly SessionRoute[] = [
  ...PAGE_FILES,
  { methods: GET, path: '/login' },
  { methods: GET, path: '/api/auth/status' },
  { methods: POST, path: '/api/auth/login' },
  { methods: POST, path: '/api/auth/logout' },
  { methods: POST, path: '/api/phone/keys' },
];

const ROUTES: Record<Exclude<SessionKind, 'password'>, readonly SessionRoute[]> = {
  phone: PHONE_SESSION_ROUTES,
  kid: KID_SESSION_ROUTES,
  setup: SETUP_SESSION_ROUTES,
};

/** What a phone in kid view may still do with its key. Everything else under `/api/phone` is refused. */
const KID_KEY_ROUTES: readonly SessionRoute[] = [
  { methods: ['GET', 'PUT', 'DELETE'], path: '/api/phone/me' },
  { methods: ['PUT'], path: '/api/phone/push' },
  { methods: ['PUT'], path: '/api/phone/view' },
  { methods: GET, path: '/api/phone/today' },
  { methods: POST, path: '/api/phone/session' },
];

/**
 * An id may hold an encoded slash (a calendar's own event ids do), and stays
 * one piece of the path. A piece that is only dots, however its slashes are
 * written, a backslash, or a doubled slash could be read as another path, so it is never on a list.
 */
const UNSAFE_PATH = /%5c|\\|\/\/|(?:\/|%2f)(?:\.|%2e){1,2}(?:\/|%2f|$)/i;

function listed(routes: readonly SessionRoute[], method: string, pathname: string): boolean {
  // Next answers HEAD with the GET handler.
  const asked = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  return !UNSAFE_PATH.test(pathname) && routes.some((route) => route.methods.includes(asked) && matchesRoute(route.path, pathname));
}

/** Whether a sign-in of this kind may ask for this. */
export function sessionMay(kind: SessionKind, method: string, pathname: string): boolean {
  return kind === 'password' || listed(ROUTES[kind], method, pathname);
}

/** Whether the key of a phone in kid view may ask for this. */
export function kidKeyMay(method: string, pathname: string): boolean {
  return listed(KID_KEY_ROUTES, method, pathname);
}

/**
 * Routes the phone's key is the proof for, whatever cookie comes along
 * (`withPhoneAuth`), or the account's pass on `/api/phone/sign-in`. Making a
 * key with the password is not one.
 */
export function provenByKey(pathname: string): boolean {
  return pathname.startsWith('/api/phone/') && pathname !== '/api/phone/keys';
}

/** What a key that is not good any more is told, by the hub and by its remote door. True for a phone that came in with the password and through the account. */
export const PHONE_UNKNOWN = { error: 'This phone is not signed in any more. Sign in again in the Home Screens app.', code: 'phone.unknown' } as const;

/**
 * What a sign-in is told about something it is not for. On a hub with no
 * password kid view is left with the household's PIN (`withPin`), and the
 * sentence says so; the code is the same.
 */
export function limitedAnswer(kind: SessionKind, { withPin = false }: { withPin?: boolean } = {}): { error: string; code: string } {
  if (kind !== 'kid') return { error: 'Sign in with the password to do this.', code: 'auth.passwordSignInNeeded' };
  return withPin
    ? { error: 'This phone is in kid view. Switch it back with the PIN for kid view to do this.', code: 'phone.kidView' }
    : { error: 'This phone is in kid view. Switch it back with the password to do this.', code: 'phone.kidView' };
}

/**
 * Where a browser is sent from a page its sign-in is not for: the password
 * sign-in, or the kids' page from a phone in kid view. `needs=password` tells
 * the sign-in page to ask although this phone is signed in, and tells the app
 * to show that page rather than renew a sign-in that has not run out.
 */
export function limitedPage(kind: SessionKind, from: string): string {
  if (kind === 'kid') return '/chores';
  return `/login?from=${encodeURIComponent(from)}${kind === 'phone' ? '&needs=password' : ''}`;
}

/* ─── Kid view ────────────────────────────────── */

/**
 * What a phone is for: a grown-up's phone, or one handed to a child. A kid's
 * phone is for one child (`memberId`) or for all of them (`everybody`). With
 * neither it is for nobody and may change nothing, which is what is left when
 * its child leaves the family: that must never turn into more.
 */
export type PhoneView = { kind: 'grownUp' } | { kind: 'kid'; memberId: string | null; everybody: boolean };

/** Whether a phone in kid view may act for this person. */
export function kidMayActFor(view: PhoneView, memberId: unknown): boolean {
  if (view.kind !== 'kid' || typeof memberId !== 'string' || memberId === '') return false;
  return view.everybody || view.memberId === memberId;
}

/** A saved view. Anything that does not read as one is a kid's phone for nobody: never a way to more. */
export function cleanPhoneView(value: unknown): PhoneView {
  const view = (value && typeof value === 'object' ? value : {}) as Partial<{ kind: unknown; memberId: unknown; everybody: unknown }>;
  if (view.kind === 'grownUp') return { kind: 'grownUp' };
  if (view.everybody === true) return { kind: 'kid', memberId: null, everybody: true };
  return { kind: 'kid', memberId: typeof view.memberId === 'string' && view.memberId ? view.memberId : null, everybody: false };
}

export function sameView(a: PhoneView, b: PhoneView): boolean {
  if (a.kind === 'grownUp' || b.kind === 'grownUp') return a.kind === b.kind;
  return a.memberId === b.memberId && a.everybody === b.everybody;
}
