'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useEditorStore } from '@/stores/editor-store';
import { useTranslate, revalidateLoaderCache, resolveShippedLocale, lookupKey } from '@/i18n';
import { loadNamespace } from '@/i18n/loader';
import { LOCALES, DEFAULT_LOCALE } from '@/i18n/manifest';
import { NEW_SCREEN_NAME_KEY } from '@/lib/first-screen-name';
import { reloadPluginTranslations, clearActiveLocaleCache } from '@/lib/plugin-loader';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import { SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';

/**
 * Language fields card for the "Defaults → Location & language" page.
 *
 * Owns two fields on `config.settings` (typed `GlobalSettings`):
 *   - `locale` (BCP-47, drives the i18n provider for editor / display / remote)
 *   - `formattingLocale` (optional override for date/number formatting only)
 *
 * Locale has no per-display variant (every display in the install shares
 * the same setting) so this section does NOT render an `OverrideRow` or a
 * `findDisplaysOverridingFields` backlink banner. Those affordances are
 * reserved for fields that can actually be overridden per display.
 *
 * Renders as a self-contained card; the parent page provides the
 * breadcrumb + page header above it.
 */
export default function LanguageFields() {
  const t = useTranslate('editor');
  const router = useRouter();
  const { config, updateSettings, setLocale, saveConfig } = useEditorStore();
  const settings = config?.settings;
  // The language the editor is actually in: a locale that is not shipped (from an imported layout) shows as the one it falls back to, not the list's first entry.
  const currentLocale = resolveShippedLocale(settings?.locale ?? DEFAULT_LOCALE);
  const currentFormattingLocale = settings?.formattingLocale ?? '';

  // Sorted list of locales with the native label, so the dropdown reads
  // "Deutsch / English / …" in each language's own writing system rather
  // than the English exonyms.
  const localeOptions = useMemo(
    () =>
      Object.values(LOCALES)
        .map((entry) => ({ tag: entry.tag, nativeName: entry.nativeName }))
        .sort((a, b) => a.nativeName.localeCompare(b.nativeName)),
    [],
  );

  // The "More options" disclosure stays closed unless the user has
  // already saved a non-empty `formattingLocale`. That way an unconfigured
  // install hides the advanced toggle behind one click without abandoning
  // anyone who already opted into it.
  const [advancedOpen, setAdvancedOpen] = useState(currentFormattingLocale !== '');

  async function handleLocaleChange(next: string) {
    // A new hub names its first screen before anyone picks a language. Until
    // someone renames it, it takes the new language's name for it too; `t`
    // still reads the language being left.
    const nextName = await firstScreenNameIn(next);
    setLocale(next, nextName ? { previousName: t(NEW_SCREEN_NAME_KEY, { number: 1 }), nextName } : undefined);
    // Persist immediately rather than relying on the parent settings
    // page's debounced auto-save. The parent's auto-save only watches
    // its own local React state; direct store calls bypass it, so we
    // must explicitly flush. `await` matters:
    // `router.refresh()` below re-fetches server-side config, and a
    // refresh that lands before the save would render stale data and
    // make the picker appear not to save.
    await saveConfig();
    // Drop any negatively-cached dictionaries under the new tag (e.g. the
    // first time we ever pick `fr-FR`, the loader had previously cached
    // the en-US fallback under `fr-FR:*` keys). Without this, an install
    // that ships a new locale file mid-session won't see the strings
    // until a hard reload. Cheap to do unconditionally on locale change.
    revalidateLoaderCache(next);
    // Drop the plugin-loader's 5-second active-locale memo so the very
    // next `reloadPluginTranslations()` re-reads `/api/config` and sees
    // the locale we just saved. Without this, switching locale within
    // the TTL window re-fetches plugin dictionaries against the
    // *previous* locale (the cached value), leaving plugin strings
    // stale for up to 5 seconds.
    clearActiveLocaleCache();
    // Plugin translations are namespace-cached per locale. Refill the
    // cache against the new tag so plugin modules re-render with the
    // right strings; without this, plugin namespaces would stay frozen
    // at the previous locale until a hard reload.
    void reloadPluginTranslations();
    // The editor layout reads `settings.locale` server-side and
    // wires it into `<I18nProvider>`. After the save lands, `router.refresh()`
    // re-runs that server function with the freshly-saved value so the
    // editor surface itself flips to the new language without a hard
    // reload. Without this, the picker writes the new tag but the
    // editor stays mounted with the old `<I18nProvider locale={...}>`
    // until the next page navigation.
    router.refresh();
  }

  async function handleFormattingLocaleChange(next: string) {
    // Empty string = "Same as language" → drop the override entirely so
    // the i18n runtime falls back to `locale`. Storing `undefined` here
    // (instead of an empty string) keeps the on-disk JSON tidy.
    updateSettings({ formattingLocale: next === '' ? undefined : next });
    // See `handleLocaleChange`: explicit save + await before refresh.
    await saveConfig();
    // Formatting-locale changes don't affect the i18n provider tag, but
    // they do affect any server-rendered formatter call sites that may
    // be added later. Refreshing keeps both code paths in sync.
    router.refresh();
  }

  return (
    <>
      <SettingsSectionHeading>
        {t('languageAndRegion.title')}
      </SettingsSectionHeading>
      <div className="rounded-lg border border-hs-border bg-hs-panel/40 p-4 space-y-4">
        {/* Language */}
        <div data-field-id="location.language">
          <label
            htmlFor="hs-language-select"
            className="block text-sm font-medium text-hs-text-primary mb-1"
          >
            {t('languageAndRegion.languageLabel')}
          </label>
          <select
            id="hs-language-select"
            value={currentLocale}
            onChange={(e) => handleLocaleChange(e.target.value)}
            className={`block w-full ${SETTINGS_INPUT_CLASS}`}
          >
            {localeOptions.map((opt) => (
              <option key={opt.tag} value={opt.tag}>
                {opt.nativeName}
              </option>
            ))}
          </select>
          <FieldHint className="mt-1">
            {t('languageAndRegion.languageHelp')}
          </FieldHint>
        </div>

        {/* More options disclosure */}
        <div className="border-t border-hs-border pt-3">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex items-center gap-1.5 text-xs text-hs-text-muted hover:text-hs-text-body transition-colors"
            aria-expanded={advancedOpen}
          >
            {advancedOpen ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
            {t('languageAndRegion.moreOptions')}
          </button>

          {advancedOpen && (
            <div className="mt-3" data-field-id="location.formattingLocale">
              <label
                htmlFor="hs-formatting-locale-select"
                className="block text-sm font-medium text-hs-text-primary mb-1"
              >
                {t('languageAndRegion.formattingLocaleLabel')}
              </label>
              <select
                id="hs-formatting-locale-select"
                value={currentFormattingLocale}
                onChange={(e) => handleFormattingLocaleChange(e.target.value)}
                className={`block w-full ${SETTINGS_INPUT_CLASS}`}
              >
                <option value="">
                  {t('languageAndRegion.formattingLocaleSameAsLanguage')}
                </option>
                {localeOptions.map((opt) => (
                  <option key={opt.tag} value={opt.tag}>
                    {opt.nativeName}
                  </option>
                ))}
              </select>
              <FieldHint className="mt-1">
                {t('languageAndRegion.formattingLocaleHelp')}
              </FieldHint>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/** What a language calls a hub's first screen, or null when its words cannot be read. */
async function firstScreenNameIn(locale: string): Promise<string | null> {
  const tag = resolveShippedLocale(locale);
  const dictionary = await loadNamespace(tag, 'editor');
  return lookupKey(dictionary, NEW_SCREEN_NAME_KEY, { number: 1 }, tag) ?? null;
}
