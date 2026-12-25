import { readConfig } from '@/lib/config';
import { I18nProvider } from '@/i18n';
import { buildLocaleBlob } from '@/i18n/server-blob';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import type { Viewport } from 'next';
import { headers } from 'next/headers';
import { pageMetadata, signInPageViewport } from '@/lib/page-title';
import { isPhoneApp } from '@/lib/phone-app';

export function generateMetadata() {
  return pageMetadata('signIn');
}

// Inside the Home Screens app the page runs to the bottom of the screen and
// keeps clear of the phone's own bar itself.
export async function generateViewport(): Promise<Viewport> {
  return signInPageViewport(isPhoneApp((await headers()).get('user-agent')));
}

// Reads `data/config.json` for `config.settings.locale` so the login page
// renders in the active language. Opt out of static prerender: the locale
// changes at runtime.
export const dynamic = 'force-dynamic';

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const config = await readConfig().catch(() => null);
  const locale = config?.settings?.locale ?? DEFAULT_LOCALE;
  // Inline the dictionary rather than letting the provider fetch it after
  // mount. `translate()` returns the key itself on a miss, and while the
  // login page is checking auth its entire content is one string, so a
  // post-mount fetch renders a blank screen with the literal
  // `login.checkingAuth` centered on it until the request lands. There is no
  // surrounding chrome to hide it behind, and the wait is longest on the Pi.
  const blob = await buildLocaleBlob(locale, ['core']);

  return (
    <I18nProvider locale={locale} blob={blob}>
      <div className="bg-hs-body text-hs-text-body font-sans antialiased h-screen overflow-hidden">
        {children}
      </div>
    </I18nProvider>
  );
}
