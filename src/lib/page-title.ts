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
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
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
