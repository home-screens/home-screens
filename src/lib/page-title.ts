/**
 * The browser tab and bookmark name of each page, in the household's
 * language.
 *
 * Server-only: each route group's `generateMetadata` reads the saved locale
 * and the `core` dictionary here (through `householdWords`), so a phone's
 * home-screen icon for the kids' page says "Kids' chores" in German as well
 * as English, rather than one English name the dictionaries never saw. The remote, kids' page and editor
 * carry the same names the launcher shows on their cards.
 */

import type { Metadata, MetadataRoute, Viewport } from 'next';
import { householdWords } from '@/lib/household-words';
import { isValidDisplayId } from '@/lib/display-filter';

/** The product's own name: the wall's tab and the pages that have no name of their own. */
export const PRODUCT_NAME = 'Home Screens';

const PAGE_TITLE_KEYS = {
  remote: 'launcher.remote.title',
  chores: 'launcher.chores.title',
  editor: 'launcher.editor.title',
  signIn: 'login.title',
} as const;

export type NamedPage = keyof typeof PAGE_TITLE_KEYS;

/** The name of `page` in the saved locale, English when that locale has none yet. */
export async function pageTitle(page: NamedPage): Promise<string> {
  const { t } = await householdWords('core');
  const key = PAGE_TITLE_KEYS[page];
  const title = t(key);
  return title === key ? PRODUCT_NAME : title;
}

/** `generateMetadata` for a route group or page named `page`. */
export async function pageMetadata(page: NamedPage): Promise<Metadata> {
  return { title: await pageTitle(page) };
}

/**
 * The phone pages a person can add to their home screen: the address each
 * opens, and how far the installed app reaches. The remote reaches the whole
 * hub, since its sign-in page lies outside `/remote`. The kids' app reaches
 * only `/chores`, so a link anywhere else opens in the browser instead and a
 * child's icon never turns into the grown-ups' remote or a wall. The reach
 * limits where the app goes, not what the page fetches: `/api/*` still works.
 */
const INSTALLABLE_PAGES = {
  remote: { start: '/remote', scope: '/' },
  chores: { start: '/chores', scope: '/chores' },
} as const;

export type InstallablePage = keyof typeof INSTALLABLE_PAGES;

export function isInstallablePage(page: string): page is InstallablePage {
  return Object.hasOwn(INSTALLABLE_PAGES, page);
}

/** The phone pages' own dark background, so the bar above an installed page matches it. */
const PHONE_THEME_COLOR = '#0a0a0a';

/**
 * The viewport of the phone pages (`/remote`, `/chores`).
 *
 * Inside the Home Screens app the page is told it may run to the very edges
 * of the screen (`viewport-fit=cover`): the app lays the page out under the
 * phone's own bar at the bottom, and the page's tab bar and sheets leave room
 * for it themselves (`env(safe-area-inset-bottom)`), which reads as nothing
 * until the page is told this. The apps used to write it into the tag with a
 * script of their own after every load; it is the page's to say. A browser is
 * left as it was, where turning the phone on its side would otherwise slide
 * the page under the camera.
 */
export function phonePageViewport(inApp: boolean): Viewport {
  return {
    width: 'device-width',
    initialScale: 1,
    maximumScale: 1,
    userScalable: false,
    themeColor: PHONE_THEME_COLOR,
    ...(inApp ? { viewportFit: 'cover' as const } : {}),
  };
}

/**
 * `generateMetadata` for a phone page that can be added to a home screen: its
 * name, the manifest that makes it open full screen without the browser's
 * bars, and the icon an iPhone uses (it reads no manifest icon). Each page
 * has its own manifest because the manifest names the page to open: with one
 * shared between them, the kids' icon would open the grown-ups' remote.
 */
export async function installablePageMetadata(page: InstallablePage): Promise<Metadata> {
  const title = await pageTitle(page);
  return {
    title,
    manifest: `/manifest/${page}`,
    appleWebApp: { capable: true, title, statusBarStyle: 'black' },
    icons: { apple: '/icons/apple-touch-icon.png' },
  };
}

const INSTALL_ICONS: MetadataRoute.Manifest['icons'] = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
  { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
];

/** The manifest itself, served by `/manifest/[page]`. */
export async function installManifest(page: InstallablePage): Promise<MetadataRoute.Manifest> {
  const name = await pageTitle(page);
  const { start, scope } = INSTALLABLE_PAGES[page];
  return {
    name,
    short_name: name,
    id: start,
    start_url: start,
    scope,
    display: 'standalone',
    background_color: PHONE_THEME_COLOR,
    theme_color: PHONE_THEME_COLOR,
    icons: INSTALL_ICONS,
  };
}

/** The name the wall's manifest is served under: `/manifest/display`. */
export const WALL_MANIFEST_PAGE = 'display';

/** The wall is black wherever its canvas is not, so the bars around an installed wall are too. */
const WALL_THEME_COLOR = '#000000';

/**
 * The address of one wall: `/display`, or `/display/<id>` for a named
 * display. Null for a name no display can have, so nothing a stranger types
 * into the manifest's address is ever written back into it.
 */
function wallAddress(displayId: string | undefined): string | null {
  if (displayId === undefined) return '/display';
  return isValidDisplayId(displayId) ? `/display/${displayId}` : null;
}

/**
 * The viewport of the wall.
 *
 * It does not ask to run under a tablet's own bars (`viewport-fit=cover`).
 * Left alone, a tablet keeps the page clear of them and fills what is left
 * over with the page's background, which the wall makes black
 * (`globals.css`): the canvas, the sheets and the timer all measure the
 * window, so every one of them lands clear of the bar at the bottom with
 * nothing to work out. A Pi or a TV has no such bars and reads the same tag
 * it always did, plus a colour it has no bar to paint.
 */
export function wallPageViewport(): Viewport {
  return {
    width: 'device-width',
    initialScale: 1,
    maximumScale: 1,
    userScalable: false,
    themeColor: WALL_THEME_COLOR,
  };
}

/**
 * The metadata of a wall page, for a tablet somebody adds to its home screen
 * to use as a display: it opens full screen with no browser bars, under a
 * black status bar, on the very display it was added from.
 *
 * The older Apple tag is written beside the one Next writes, for a tablet too
 * old to read a manifest. A named display has its own manifest address
 * because the manifest names the page to open: with one for every wall, the
 * kitchen's icon would open the main display.
 */
export function wallPageMetadata(displayId?: string): Metadata {
  const named = displayId !== undefined && wallAddress(displayId) !== null;
  return {
    title: PRODUCT_NAME,
    manifest: named ? `/manifest/${WALL_MANIFEST_PAGE}?display=${displayId}` : `/manifest/${WALL_MANIFEST_PAGE}`,
    appleWebApp: { capable: true, title: PRODUCT_NAME, statusBarStyle: 'black' },
    icons: { apple: '/icons/apple-touch-icon.png' },
    other: { 'apple-mobile-web-app-capable': 'yes' },
  };
}

/**
 * The wall's manifest, served by `/manifest/display`. It reaches `/display`
 * and nothing else, so the icon of a wall never turns into the remote or the
 * editor, and the phone pages' icons open their own pages, never a wall.
 * Null for a display name that cannot exist.
 */
export function wallManifest(displayId?: string): MetadataRoute.Manifest | null {
  const start = wallAddress(displayId);
  if (!start) return null;
  return {
    name: PRODUCT_NAME,
    short_name: PRODUCT_NAME,
    id: start,
    start_url: start,
    scope: '/display',
    display: 'fullscreen',
    background_color: WALL_THEME_COLOR,
    theme_color: WALL_THEME_COLOR,
    icons: INSTALL_ICONS,
  };
}

/**
 * The viewport of the sign-in page.
 *
 * A phone's pages send a grown-up here for the password, inside the app too.
 * There the page runs to the bottom of the screen like the pages it came
 * from, and leaves room for the phone's own bar itself, which it can only
 * measure once it has said so. Everywhere else it is as it was.
 */
export function signInPageViewport(inApp: boolean): Viewport {
  return inApp ? { width: 'device-width', initialScale: 1, viewportFit: 'cover' } : {};
}
