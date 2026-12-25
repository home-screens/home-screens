import type { Metadata, Viewport } from 'next';
import '@/app/globals.css';
import AspectRatioFallback from '@/components/display/AspectRatioFallback';
import ColorMixFallback from '@/components/display/ColorMixFallback';
import PluginGlobals from '@/components/PluginGlobals';
import { readConfig } from '@/lib/config';
import { resolveShippedLocale } from '@/i18n';
import { LiveI18nProvider } from '@/i18n/live-provider';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { buildLocaleBlob } from '@/i18n/server-blob';
import { wallPageMetadata, wallPageViewport } from '@/lib/page-title';

// What a tablet needs to open the wall full screen from its home screen. A
// named display's page says which display its icon opens.
export const metadata: Metadata = wallPageMetadata();

export const viewport: Viewport = wallPageViewport();

// Reads `data/config.json` to build the inlined locale blob, which is
// mutable at runtime, so the layout must opt out of static pre-rendering
// or the kiosk would ship the wrong locale until the next deploy.
export const dynamic = 'force-dynamic';

/**
 * The display route ships the merged i18n dictionary inline so the first
 * paint resolves every translation without a `/api/i18n` round-trip.
 * That matters here in a way it does not for the editor:
 *
 *   - The display is a kiosk renderer, not an interactive surface: any
 *     post-mount fetch shows up as visible English-then-localized
 *     flicker (FOUC).
 *   - The display is run on a Pi behind a single hub; fetching the same
 *     locale dictionary once per page load on cold cache is wasted I/O.
 *
 * The blob is handed to `<LiveI18nProvider blob={...}>` so the loader
 * cache is hydrated before first render. It is the wall's own provider: a
 * language picked later reaches a wall that is already open
 * (`useFollowLanguage`).
 */
export default async function DisplayLayout({ children }: { children: React.ReactNode }) {
  const config = await readConfig().catch(() => null);
  const locale = config?.settings?.locale ?? DEFAULT_LOCALE;
  // formattingLocale falls back to locale (the cascade also lives in
  // <I18nProvider>; resolved here so the server render and the client agree).
  const formattingLocale = config?.settings?.formattingLocale ?? resolveShippedLocale(locale);
  const blob = await buildLocaleBlob(locale, ['core', 'modules', 'weather']);

  return (
    <LiveI18nProvider locale={locale} formattingLocale={formattingLocale} blob={blob}>
      {/* Inside the provider so `useLocale()` (captured by SDK.translate)
          sees the active locale, not the default, and before {children}
          so its layout effect installs the SDK before plugins load. */}
      <PluginGlobals />
      <ColorMixFallback />
      <AspectRatioFallback />
      {children}
    </LiveI18nProvider>
  );
}
