import type { Viewport } from 'next';
import { headers } from 'next/headers';
import '@/app/globals.css';
import { readConfig } from '@/lib/config';
import { I18nProvider, resolveShippedLocale } from '@/i18n';
import { buildLocaleBlob } from '@/i18n/server-blob';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { isoDateInTZ, resolveHouseholdTimezone } from '@/lib/timezone';
import { hubTimezone } from '@/lib/household-day';
import { settingsTimeFormat } from '@/lib/clock-time';
import { HouseholdClockProvider } from './remote/household-clock';
import { GrownUpSheetLayer } from './remote/components/GrownUpSheet';
import { installablePageMetadata, phonePageViewport } from '@/lib/page-title';
import { isPhoneApp } from '@/lib/phone-app';

// The kids' page (/chores) shares this layout and names itself.
export function generateMetadata() {
  return installablePageMetadata('remote');
}

// Inside the Home Screens app the page runs to the edges of the screen and
// keeps clear of the phone's own bar itself; the app adds nothing to the tag.
export async function generateViewport(): Promise<Viewport> {
  return phonePageViewport(isPhoneApp((await headers()).get('user-agent')));
}

// Reads `data/config.json` to pick up the current `config.settings.locale`,
// which is mutable at runtime, so the layout must opt out of static
// pre-rendering or a build-time snapshot would freeze the locale until
// the next deploy.
export const dynamic = 'force-dynamic';

export default async function RemoteLayout({ children }: { children: React.ReactNode }) {
  const config = await readConfig().catch(() => null);
  const locale = config?.settings?.locale ?? DEFAULT_LOCALE;
  // formattingLocale falls back to locale (cascade also lives in
  // <I18nProvider>; resolved here so the server render and the client agree).
  const formattingLocale = config?.settings?.formattingLocale ?? resolveShippedLocale(locale);
  // The phone's own zone is not the household's. With none set, the household
  // runs on the hub's clock, so the phone is handed the hub's zone by name.
  const timezone = resolveHouseholdTimezone(config?.settings?.timezone, hubTimezone());
  // Inline the dictionaries rather than letting the provider fetch them after
  // mount. `translate()` returns the key itself on a miss, so a post-mount
  // fetch renders the whole surface as raw keys until it lands. That covers
  // /chores too (it shares this layout), which is the one that matters most:
  // a kid reading `chores.markDone` has no way to know it is a loading state.
  // ~48 KB for the three namespaces, against the 188 KB the editor layout
  // already inlines.
  const blob = await buildLocaleBlob(locale, ['core', 'modules', 'remote']);

  return (
    <I18nProvider
      locale={locale}
      formattingLocale={formattingLocale}
      blob={blob}
    >
      <HouseholdClockProvider
        timezone={timezone}
        today={isoDateInTZ(new Date(), timezone)}
        timeFormat={settingsTimeFormat(config?.settings)}
      >
        {children}
        {/* The grown-up code's pad, once for every phone surface (/remote and
            /chores): any write sent through grownUpFetch can ask for it. */}
        <GrownUpSheetLayer />
      </HouseholdClockProvider>
    </I18nProvider>
  );
}
