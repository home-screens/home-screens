import { describe, it, expect, vi, beforeEach } from 'vitest';

const readConfig = vi.fn();
vi.mock('@/lib/config', () => ({ readConfig: () => readConfig() }));

import { installManifest, installablePageMetadata, isInstallablePage, pageMetadata, pageTitle, phonePageViewport, signInPageViewport, wallManifest, wallPageMetadata, wallPageViewport } from '@/lib/page-title';

describe('pageTitle', () => {
  beforeEach(() => {
    readConfig.mockReset();
  });

  it('names each page in English by default', async () => {
    readConfig.mockResolvedValue({ settings: {} });
    expect(await pageTitle('remote')).toBe('Family remote');
    expect(await pageTitle('chores')).toBe("Kids' chores");
    expect(await pageTitle('editor')).toBe('Editor');
    expect(await pageTitle('signIn')).toBe('Sign in');
  });

  it('reads the saved locale', async () => {
    readConfig.mockResolvedValue({ settings: { locale: 'de-DE' } });
    expect(await pageTitle('remote')).not.toBe('Family remote');
  });

  it('falls back to English for a key the locale has not translated yet', async () => {
    readConfig.mockResolvedValue({ settings: { locale: 'xx-YY' } });
    expect(await pageTitle('signIn')).toBe('Sign in');
  });

  it('still names the page when the config cannot be read', async () => {
    readConfig.mockRejectedValue(new Error('gone'));
    expect(await pageMetadata('chores')).toEqual({ title: "Kids' chores" });
  });
});

describe('adding a phone page to the home screen', () => {
  beforeEach(() => {
    readConfig.mockReset();
    readConfig.mockResolvedValue({ settings: {} });
  });

  it('gives each page its own manifest, so the kids\' icon opens the kids\' page', async () => {
    expect(await installManifest('remote')).toMatchObject({ name: 'Family remote', start_url: '/remote', id: '/remote', display: 'standalone' });
    expect(await installManifest('chores')).toMatchObject({ name: "Kids' chores", start_url: '/chores', id: '/chores' });
    expect((await installablePageMetadata('chores')).manifest).toBe('/manifest/chores');
  });

  it('keeps the installed kids\' app on the kids\' page, and lets the remote reach its sign-in', async () => {
    expect((await installManifest('chores')).scope).toBe('/chores');
    expect((await installManifest('remote')).scope).toBe('/');
  });

  it('names the icon in the saved language', async () => {
    readConfig.mockResolvedValue({ settings: { locale: 'de-DE' } });
    const { name } = await installManifest('remote');
    expect(name).toBe(await pageTitle('remote'));
    expect(name).not.toBe('Family remote');
  });

  it('offers only the phone pages', () => {
    expect(isInstallablePage('remote')).toBe(true);
    expect(isInstallablePage('editor')).toBe(false);
    expect(isInstallablePage('constructor')).toBe(false);
  });
});

describe('the viewport of the phone pages', () => {
  it('lets the page run to the edges of the screen inside the app, so the app has no tag to rewrite', () => {
    expect(phonePageViewport(true)).toMatchObject({ width: 'device-width', initialScale: 1, viewportFit: 'cover' });
  });

  it('is as it was in a browser', () => {
    expect(phonePageViewport(false)).toEqual({ width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, themeColor: '#0a0a0a' });
  });
});

describe('the viewport of the sign-in page', () => {
  it('lets the page measure the phone\'s own bar inside the app', () => {
    expect(signInPageViewport(true)).toEqual({ width: 'device-width', initialScale: 1, viewportFit: 'cover' });
  });

  it('adds nothing in a browser or on a wall', () => {
    expect(signInPageViewport(false)).toEqual({});
  });
});

describe('adding the wall to a tablet\'s home screen', () => {
  it('opens full screen under a black status bar, with an icon and a name', () => {
    expect(wallPageMetadata()).toEqual({
      title: 'Home Screens',
      manifest: '/manifest/display',
      appleWebApp: { capable: true, title: 'Home Screens', statusBarStyle: 'black' },
      icons: { apple: '/icons/apple-touch-icon.png' },
      other: { 'apple-mobile-web-app-capable': 'yes' },
    });
  });

  it('opens the display it was added from, not the main one', () => {
    expect(wallPageMetadata('kitchen').manifest).toBe('/manifest/display?display=kitchen');
    expect(wallManifest('kitchen')).toMatchObject({ id: '/display/kitchen', start_url: '/display/kitchen' });
    expect(wallManifest()).toMatchObject({ id: '/display', start_url: '/display', display: 'fullscreen', background_color: '#000000', theme_color: '#000000' });
  });

  it('never leaves the wall, and no phone page\'s icon opens one', async () => {
    readConfig.mockResolvedValue({ settings: {} });
    expect(wallManifest()?.scope).toBe('/display');
    expect(wallManifest('kitchen')?.scope).toBe('/display');
    expect(wallManifest()?.start_url).not.toBe((await installManifest('remote')).start_url);
    expect((await installManifest('remote')).start_url).toBe('/remote');
    expect((await installManifest('chores')).start_url).toBe('/chores');
    expect(isInstallablePage('display')).toBe(false);
  });

  it('writes nothing a stranger typed into the manifest or its address', () => {
    for (const name of ['../editor', 'Kitchen', 'a/b', 'x"y', '', 'all', 'a'.repeat(500)]) {
      expect(wallManifest(name)).toBeNull();
      expect(wallPageMetadata(name).manifest).toBe('/manifest/display');
    }
  });

  it('keeps the viewport a Pi and a TV read, and adds only the colour of the bars', () => {
    expect(wallPageViewport()).toEqual({ width: 'device-width', initialScale: 1, maximumScale: 1, userScalable: false, themeColor: '#000000' });
  });
});
