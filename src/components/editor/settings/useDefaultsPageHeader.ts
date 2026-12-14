'use client';

import { useTranslate } from '@/i18n';
import type { TranslateFn } from '@/i18n';
import { useEditorStore } from '@/stores/editor-store';
import { placeText, settingsPlaceText, type DefaultPageId } from '@/lib/settings-route';
import { isOneWallHome } from '@/lib/one-wall-home';

/**
 * Docs target for each Defaults page's "Learn more" link. A page with no
 * entry renders no link rather than pointing at the docs front page, which
 * would be a link that answers nothing.
 *
 * Anchors are only used where the heading slug is stable and unambiguous
 * (`@sindresorhus/slugify` over the `##` text in `website/content/docs`);
 * the rest link to the page.
 */
const DOCS_BASE = 'https://homescreens.dev/docs';

const PAGE_DOCS: Partial<Record<DefaultPageId, string>> = {
  screen: `${DOCS_BASE}/editor#global-settings`,
  location: `${DOCS_BASE}/editor#global-settings`,
  weather: `${DOCS_BASE}/weather`,
  calendar: `${DOCS_BASE}/calendars`,
  family: `${DOCS_BASE}/family`,
  meals: `${DOCS_BASE}/meals`,
  phone: `${DOCS_BASE}/remote-control`,
  integrations: `${DOCS_BASE}/calendars#api-keys`,
  automation: `${DOCS_BASE}/profiles`,
  security: `${DOCS_BASE}/editor#security`,
  network: `${DOCS_BASE}/networking`,
  system: `${DOCS_BASE}/faq#how-do-i-update-to-the-latest-version`,
  data: `${DOCS_BASE}/faq#how-do-i-backup-my-configuration`,
  stats: `${DOCS_BASE}/troubleshooting`,
};

/**
 * A Defaults page as a place, "Defaults > Screen": the page's breadcrumb, and
 * the link a per-display page shows back to the page it overrides. `t` reads
 * `editor`, `tCore` reads `core`.
 */
export function defaultsPlaceText(t: TranslateFn, tCore: TranslateFn, page: DefaultPageId): string {
  return placeText([t('settings.sidebar.defaults'), tCore(`settingsPages.${page}`)]);
}

export interface DefaultsPageHeader {
  breadcrumb: string;
  heading: string;
  docsHref?: string;
}

/**
 * Breadcrumb, H1 and docs link for one Defaults page.
 *
 * Both strings are composed from the sidebar's own labels rather than a
 * per-page copy of them. That is the fix for the settings pages having had
 * up to three names each: the row you clicked, the breadcrumb and the H1 are
 * now the same string by construction, and a rename lands in all three at
 * once. `PAGE_META` in `SettingsSidebar` keys its labels by page id, so the
 * lookup here needs no second mapping table.
 *
 * `headingOverride` exists for the one page whose H1 is deliberately longer
 * than its nav row: "Screen defaults", which has to distinguish itself from
 * the per-display screen settings it seeds.
 *
 * A home with one wall (`isOneWallHome`) has nothing these values could be
 * the default of, so it is never told about defaults: the breadcrumb is
 * "Settings > Screen" and the heading is the page's own name.
 */
export function useDefaultsPageHeader(
  page: DefaultPageId,
  headingOverride?: string,
): DefaultsPageHeader {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const label = tCore(`settingsPages.${page}`);
  const isMultiDisplay = useEditorStore((s) => !isOneWallHome(s.config?.displays));
  return {
    breadcrumb: isMultiDisplay ? defaultsPlaceText(t, tCore, page) : settingsPlaceText(tCore, page),
    heading: isMultiDisplay ? headingOverride ?? label : label,
    docsHref: PAGE_DOCS[page],
  };
}
