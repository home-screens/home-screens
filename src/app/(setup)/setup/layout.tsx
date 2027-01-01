import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { readConfig } from '@/lib/config';
import { I18nProvider } from '@/i18n';
import { buildLocaleBlob } from '@/i18n/server-blob';
import { lookupKey } from '@/i18n/fallback';
import { PRODUCT_NAME } from '@/lib/page-title';
import { setupLocale } from '@/lib/setup-view';

// Reads `data/config.json` and the browser's languages on every visit.
export const dynamic = 'force-dynamic';

async function localeNow(): Promise<string> {
  const config = await readConfig().catch(() => null);
  return setupLocale(config, (await headers()).get('accept-language'));
}

export async function generateMetadata(): Promise<Metadata> {
  const locale = await localeNow();
  const { core } = await buildLocaleBlob(locale, ['core']);
  return { title: lookupKey(core, 'setup.pageTitle', undefined, locale) || PRODUCT_NAME };
}

/**
 * The setup pages of a brand-new hub. Before a language is saved they open in
 * the browser's own, so a German phone reads German from the first paint.
 * The dictionary is inlined, as on the sign-in page: there is nothing around
 * these pages to hide raw keys behind while a fetch is on its way.
 */
export default async function SetupLayout({ children }: { children: React.ReactNode }) {
  const locale = await localeNow();
  const blob = await buildLocaleBlob(locale, ['core']);
  return (
    <I18nProvider locale={locale} blob={blob}>
      <div className="min-h-screen bg-hs-body font-sans text-hs-text-body antialiased">
        {children}
      </div>
    </I18nProvider>
  );
}
