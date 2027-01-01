/**
 * Every API route there is, asked with each kind of limited sign-in through
 * the three places that hold one back: the page gate, the remote door and the
 * guards the handlers use. A route added tomorrow is refused without anybody
 * remembering, and one put on a list changes the pinned text below.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { promises as fs, readFileSync } from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { clearAuthCache, hasEditorSession, hasSignedInSession, issuePhoneKey, passwordSignInCookie, phoneSessionCookie, readAuthState, requireDisplayAuth, requireSession, sessionIn, setPassword } from '@/lib/auth';
import { changePhoneView } from '@/lib/phone-keys';
import { __resetPhoneKeysForTests, phonesUnder, signInMark } from '@/lib/phone-keys-file';
import { KID_SESSION_ROUTES, PHONE_SESSION_ROUTES, provenByKey, sessionMay, type SessionKind } from '@/lib/phone-session-policy';
import { decideAtDoor } from '@/lib/remote-door-policy';
import { matchesRoute } from '@/lib/route-patterns';
import { proxy } from '@/proxy';
import { sourceFiles } from './source-guards';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
/** One route file answers for every command a wall takes, so each name it knows is walked as a route of its own. */
const WALL_COMMANDS = '/api/display/:action';

function wallCommands(source: string): string[] {
  const simple = /SIMPLE_COMMANDS[^[]*\[([^\]]*)\]/.exec(source)?.[1] ?? '';
  const names = [...simple.matchAll(/'([\w-]+)'/g), ...source.matchAll(/(?:action === |case )'([\w-]+)'/g)].map((found) => found[1]);
  return [...new Set(['a-new-command', ...names])].map((command) => WALL_COMMANDS.replace(':action', command));
}

interface Route { method: string; path: string; url: string }

/** Every method every route file exports, with made-up ids in the path. */
const ROUTES: Route[] = sourceFiles(['src/app/api']).filter((file) => file.endsWith('/route.ts')).flatMap((file) => {
  const source = readFileSync(file, 'utf8');
  const route = file.replace(/^src\/app/, '').replace(/\/route\.ts$/, '').replace(/\[(?:\.\.\.)?(\w+)\]/g, ':$1');
  return METHODS
    .filter((method) => new RegExp(`export (?:const|async function|function) ${method}\\b|export const \\{[^}]*\\b${method}\\b|export \\{[^}]*\\b${method}\\b`).test(source))
    .flatMap((method) => (route === WALL_COMMANDS ? wallCommands(source) : [route])
      .map((at) => ({ method, path: at, url: at.replace(/:\w+/g, 'abc-123') })));
});

const name = (route: Route) => `${route.method} ${route.path}`;
type Limited = Exclude<SessionKind, 'password'>;
const cookies = {} as Record<Limited, string>;
const cookieOf = (setCookie: string) => setCookie.split(';')[0];

beforeAll(async () => {
  await fs.rm(path.join(process.cwd(), 'data', 'phone-keys.json'), { force: true });
  __resetPhoneKeysForTests();
  clearAuthCache();
  const grownUp = await setPassword('a-long-password-for-tests');
  const mark = signInMark(await readAuthState());
  const made = await Promise.all(['One', 'Two'].map((phone) => issuePhoneKey(new Request('http://localhost/api/phone/keys', { method: 'POST', headers: { cookie: `hs-session=${grownUp}` } }), phone, 'ios')));
  await changePhoneView(made[1].phone.id, mark!, { kind: 'kid', memberId: null, everybody: true });
  const [phone, kid] = made.map(({ phone: { id } }) => phonesUnder(mark).find((entry) => entry.id === id)!);
  const home = new Request('http://localhost/');
  cookies.phone = cookieOf(await phoneSessionCookie(phone, home));
  cookies.kid = cookieOf(await phoneSessionCookie(kid, home));
  cookies.setup = cookieOf(await passwordSignInCookie(new Request('http://localhost/api/auth/login', { headers: { 'user-agent': 'HomeScreensApp/1' } }), true));
});

const KINDS: Limited[] = ['phone', 'kid', 'setup'];
const ask = (route: Route, kind: Limited, headers: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${route.url}`, { method: route.method, headers: { cookie: cookies[kind], ...headers } });

describe('a limited sign-in on every route of the hub', () => {
  it('finds the routes and signs in as each kind', async () => {
    expect(ROUTES.length).toBeGreaterThan(200);
    for (const kind of KINDS) expect((await sessionIn(new Headers({ cookie: cookies[kind] })))?.kind).toBe(kind);
  });

  it('is good for exactly these', () => {
    const accepted = ROUTES
      .map((route) => ({ route, kinds: KINDS.filter((kind) => sessionMay(kind, route.method, route.url)) }))
      .filter(({ kinds }) => kinds.length > 0)
      .map(({ route, kinds }) => `${name(route)} [${kinds.join(' ')}]`)
      .sort();
    // Each new line is something a lost phone or a child's phone can do.
    expect(accepted).toEqual(ACCEPTED);
  });

  it.each(KINDS)('is turned away by the page gate everywhere else (%s)', async (kind) => {
    for (const route of ROUTES) {
      // Proven by the phone's key, whatever cookie comes along.
      if (provenByKey(route.url)) continue;
      const answer = proxy(ask(route, kind)) as Response;
      if (sessionMay(kind, route.method, route.url)) expect(answer.headers.get('x-middleware-next'), name(route)).toBe('1');
      else {
        expect(answer.status, name(route)).toBe(403);
        expect(await answer.json(), name(route)).toMatchObject({ code: kind === 'kid' ? 'phone.kidView' : 'auth.passwordSignInNeeded' });
      }
    }
  });

  it.each(KINDS)('is turned away by the remote door everywhere else (%s)', (kind) => {
    for (const route of ROUTES) {
      const decision = decideAtDoor({ method: route.method, rawUrl: route.url, accept: '*/*', password: 'ok', signedIn: kind, phoneKey: 'none' });
      const open = decideAtDoor({ method: route.method, rawUrl: route.url, accept: '*/*', password: 'ok', signedIn: null, phoneKey: 'none' }).action === 'pass';
      if (sessionMay(kind, route.method, route.url)) expect(decision.action, name(route)).toBe('pass');
      else if (!open) expect(decision.action, name(route)).not.toBe('pass');
    }
  });

  it.each(KINDS)('is turned away by the guards everywhere else, even with something good beside it (%s)', async (kind) => {
    const { displayToken } = await readAuthState();
    const withKey = { authorization: `Bearer ${displayToken}` };
    for (const route of ROUTES) {
      if (sessionMay(kind, route.method, route.url)) continue;
      await expect(requireSession(ask(route, kind)), name(route)).rejects.toMatchObject({ status: 403 });
      await expect(requireDisplayAuth(ask(route, kind, withKey), '192.168.1.5'), name(route)).rejects.toMatchObject({ status: 403 });
      expect(await hasEditorSession(ask(route, kind)), name(route)).toBe(false);
      expect(await hasSignedInSession(ask(route, kind)), name(route)).toBe(false);
    }
  });

  it('never counts a child\'s phone as a grown-up, on its own list either', async () => {
    for (const route of ROUTES.filter((entry) => sessionMay('kid', entry.method, entry.url))) {
      await expect(requireSession(ask(route, 'kid')), name(route)).rejects.toMatchObject({ status: 403, code: 'phone.kidView' });
      expect(await hasEditorSession(ask(route, 'kid')), name(route)).toBe(false);
      expect(await hasSignedInSession(ask(route, 'kid')), name(route)).toBe(false);
    }
  });

  it('has no entry for a route or method that is gone', () => {
    const stale = [...PHONE_SESSION_ROUTES, ...KID_SESSION_ROUTES].filter(({ path: listed }) => listed.startsWith('/api/')).flatMap((entry) =>
      entry.methods.filter((method) => !ROUTES.some((route) => route.method === method && matchesRoute(entry.path, route.url))).map((method) => `${method} ${entry.path}`));
    expect(stale).toEqual([]);
  });
});

describe('pages', () => {
  const go = (kind: Limited, url: string) => (proxy(new NextRequest(`http://localhost${url}`, { headers: { cookie: cookies[kind] } })) as Response).headers.get('location')?.replace('http://localhost', '') ?? 'stays';

  it('are the family\'s own for a phone, and the kids\' page alone in kid view', () => {
    const pages = ['/remote', '/remote?tab=chores', '/chores', '/login', '/editor', '/editor/settings?section=security', '/display', '/display/kitchen', '/'];
    expect(pages.map((url) => `${url} ${go('phone', url)}`)).toEqual([
      '/remote stays', '/remote?tab=chores stays', '/chores stays', '/login stays',
      '/editor /login?from=%2Feditor&needs=password', '/editor/settings?section=security /login?from=%2Feditor%2Fsettings%3Fsection%3Dsecurity&needs=password',
      '/display /login?from=%2Fdisplay&needs=password', '/display/kitchen /login?from=%2Fdisplay%2Fkitchen&needs=password', '/ /login?from=%2F&needs=password',
    ]);
    for (const url of pages) expect(go('kid', url), url).toBe(url === '/chores' ? 'stays' : '/chores');
    for (const url of pages) expect(go('setup', url), url).toBe(url === '/login' ? 'stays' : `/login?from=${encodeURIComponent(url)}`);
  });
});

const ACCEPTED = [
  'DELETE /api/backgrounds [phone]',
  'DELETE /api/backgrounds/directories [phone]',
  'DELETE /api/calendar/events/:id [phone]',
  'DELETE /api/calendar/hidden/:id [phone]',
  'DELETE /api/custom-icons/:id [phone]',
  'DELETE /api/day-notes/:id [phone]',
  'DELETE /api/google-picker/session [phone]',
  'DELETE /api/mealie/shopping/items/:itemId [phone]',
  'DELETE /api/notes/:noteId [phone]',
  'DELETE /api/todo/lists/:listId [phone]',
  'DELETE /api/todo/lists/:listId/items/:itemId [phone]',
  'GET /api/art/now [phone]',
  'GET /api/auth/status [phone setup]',
  'GET /api/backgrounds/inventory [phone]',
  'GET /api/backgrounds/rotate [phone]',
  'GET /api/backgrounds/serve [phone]',
  'GET /api/calendar [phone]',
  'GET /api/calendar/entry [phone]',
  'GET /api/calendar/events/:id [phone]',
  'GET /api/calendar/hidden [phone]',
  'GET /api/chores [phone kid]',
  'GET /api/chores/data [phone]',
  'GET /api/custom-icons [phone]',
  'GET /api/custom-icons/serve [phone kid]',
  'GET /api/day-notes [phone]',
  'GET /api/display/next-screen [phone]',
  'GET /api/display/prev-screen [phone]',
  'GET /api/display/sleep [phone]',
  'GET /api/display/status [phone]',
  'GET /api/display/wake [phone]',
  'GET /api/displays [phone]',
  'GET /api/family [phone]',
  'GET /api/google-picker/import [phone]',
  'GET /api/google-picker/session [phone]',
  'GET /api/google-picker/status [phone]',
  'GET /api/grown-up-code [phone kid]',
  'GET /api/health [phone kid setup]',
  'GET /api/hub-name [phone]',
  'GET /api/i18n/:locale [phone kid setup]',
  'GET /api/icloud/import [phone]',
  'GET /api/mealie/categories [phone]',
  'GET /api/mealie/cookbooks [phone]',
  'GET /api/mealie/image/:recipeId [phone]',
  'GET /api/mealie/plan [phone]',
  'GET /api/mealie/recipes [phone]',
  'GET /api/mealie/shopping [phone]',
  'GET /api/mealie/validate [phone]',
  'GET /api/meals/data [phone]',
  'GET /api/notes [phone]',
  'GET /api/rewards [phone kid]',
  'GET /api/rewards/ledger [phone kid]',
  'GET /api/saved-notes [phone]',
  'GET /api/saved-notes/:id/picture [phone]',
  'GET /api/saved-notes/export [phone]',
  'GET /api/saved-notes/summary [phone]',
  'GET /api/system/address [phone]',
  'GET /api/system/stats [phone]',
  'GET /api/timers/routines [phone]',
  'GET /api/timers/session [phone]',
  'GET /api/timetables [phone]',
  'GET /api/today [phone]',
  'GET /api/todo/lists [phone]',
  'PATCH /api/backgrounds/directories [phone]',
  'PATCH /api/calendar/events/:id [phone]',
  'PATCH /api/custom-icons/:id [phone]',
  'PATCH /api/day-notes/:id [phone]',
  'PATCH /api/mealie/shopping/items/:itemId [phone]',
  'PATCH /api/notes/:noteId [phone]',
  'PATCH /api/saved-notes [phone]',
  'PATCH /api/todo/lists/:listId [phone]',
  'PATCH /api/todo/lists/:listId/items/:itemId [phone]',
  'POST /api/art/hidden [phone]',
  'POST /api/auth/login [phone setup]',
  'POST /api/auth/logout [phone setup]',
  'POST /api/backgrounds [phone]',
  'POST /api/backgrounds/directories [phone]',
  'POST /api/backgrounds/move [phone]',
  'POST /api/calendar/events [phone]',
  'POST /api/calendar/hidden [phone]',
  'POST /api/chores [phone kid]',
  'POST /api/chores/grab [phone kid]',
  'POST /api/chores/put-back [phone]',
  'POST /api/chores/skip [phone]',
  'POST /api/custom-icons [phone]',
  'POST /api/day-notes [phone]',
  'POST /api/display/alert [phone]',
  'POST /api/display/brightness [phone]',
  'POST /api/display/clear-alerts [phone]',
  'POST /api/display/hide-recipe [phone]',
  'POST /api/display/module-command [phone]',
  'POST /api/display/profile [phone]',
  'POST /api/display/show-photo [phone]',
  'POST /api/display/show-recipe [phone]',
  'POST /api/google-picker/import [phone]',
  'POST /api/google-picker/session [phone]',
  'POST /api/grown-up-code/unlock [phone kid]',
  'POST /api/icloud/import [phone]',
  'POST /api/mealie/plan/suggest [phone]',
  'POST /api/mealie/shopping/items [phone]',
  'POST /api/mealie/shopping/recipe [phone]',
  'POST /api/meals/favorite [phone]',
  'POST /api/meals/grocery [phone]',
  'POST /api/meals/ratings [phone]',
  'POST /api/meals/typed [phone]',
  'POST /api/notes [phone]',
  'POST /api/phone/keys [setup]',
  'POST /api/rewards [phone kid]',
  'POST /api/rewards/data [phone]',
  'POST /api/rewards/goal [phone kid]',
  'POST /api/rewards/requests/:id [phone]',
  'POST /api/saved-notes [phone]',
  'POST /api/saved-notes/remove [phone]',
  'POST /api/timers/session [phone]',
  'POST /api/todo/lists [phone]',
  'POST /api/todo/lists/:listId/items [phone]',
  'PUT /api/chores/data [phone]',
  'PUT /api/chores/settings [phone]',
  'PUT /api/family [phone]',
  'PUT /api/family/groups [phone]',
  'PUT /api/hub-name [phone]',
  'PUT /api/mealie/plan [phone]',
  'PUT /api/mealie/shopping [phone]',
  'PUT /api/meals/data [phone]',
  'PUT /api/rewards/ask-first [phone]',
  'PUT /api/rewards/data [phone]',
  'PUT /api/timers/routines [phone]',
];
