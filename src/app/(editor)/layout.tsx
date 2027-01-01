import ConfirmModal from '@/components/ui/ConfirmModal';
import { ToastStack } from '@/components/ui/Toast';
import PluginGlobals from '@/components/PluginGlobals';
import PluginGlobalsEditor from '@/components/PluginGlobalsEditor';
import EditorStateProviderLayer from '@/components/editor/EditorStateProviderLayer';
import EditorAutoSave from '@/components/editor/EditorAutoSave';
import BackupReminderToast from '@/components/editor/BackupReminderToast';
import UpdateAvailableToast from '@/components/editor/UpdateAvailableToast';
import UpdateBadgeWatcher from '@/components/editor/UpdateBadgeWatcher';
import StorageProblemToast from '@/components/editor/StorageProblemToast';
import PlusLinkWatcher from '@/components/editor/PlusLinkWatcher';
import { readConfig } from '@/lib/config';
import ModuleOfferSeed from '@/components/ModuleOfferSeed';
import { moduleManifest } from '@/lib/module-manifest-file';
import { I18nProvider, resolveShippedLocale } from '@/i18n';
import { DEFAULT_LOCALE } from '@/i18n/manifest';
import { buildLocaleBlob } from '@/i18n/server-blob';
import { pageMetadata } from '@/lib/page-title';

export function generateMetadata() {
  return pageMetadata('editor');
}

// Reads `data/config.json` to pick up the current `config.settings.locale`,
// which is mutable at runtime, so the layout must opt out of static
// pre-rendering or a build-time snapshot would freeze the locale until the
// next deploy.
export const dynamic = 'force-dynamic';

/**
 * Server component that reads `data/config.json` once per request to
 * pick up the active locale and inlines the editor's translation
 * dictionaries as a blob. The blob hydrates the loader cache before
 * first render so the initial paint resolves every `t(...)` call
 * synchronously; without it, the editor briefly flashes raw dotted
 * keys (`settings.calendarPage.google.heading`) while the post-mount
 * `/api/i18n/<locale>` round-trip is in flight.
 *
 * The blob covers the same namespaces the editor surface consumes
 * (core / modules / editor / weather), matching the display route's
 * pattern but tuned to the editor's wider namespace set.
 */
export default async function EditorLayout({ children }: { children: React.ReactNode }) {
  const config = await readConfig().catch(() => null);
  const locale = config?.settings?.locale ?? DEFAULT_LOCALE;
  // formattingLocale falls back to locale (cascade also lives in
  // <I18nProvider>; resolved here so the server render and the client agree).
  const formattingLocale = config?.settings?.formattingLocale ?? resolveShippedLocale(locale);
  const blob = await buildLocaleBlob(locale, ['core', 'modules', 'editor', 'weather']);

  return (
    <I18nProvider
      locale={locale}
      formattingLocale={formattingLocale}
      blob={blob}
    >
      <ModuleOfferSeed offer={moduleManifest()}>
      <div className="bg-hs-body text-hs-text-primary font-sans antialiased h-screen overflow-hidden">
        {/* Inside the provider so `useLocale()` (captured by SDK.translate)
            sees the active locale. Order matters: PluginGlobals installs
            `__HS_SDK__` in its layout effect; PluginGlobalsEditor extends
            that object, so it must come second (sibling effects run in
            tree order). */}
        <PluginGlobals />
        <PluginGlobalsEditor />
        {/* Demand-driven state providers run in the editor too, publishing to
            this tab's bus so condition verdicts work with no display open. */}
        <EditorStateProviderLayer />
        {/* Here rather than on /editor so the debounced save and the
            leave-page prompt cover Settings too and survive the moves
            between the two routes; the draft they protect lives in the
            store, which does the same. */}
        <EditorAutoSave />
        {children}
        <ConfirmModal />
        {/* Every editor toast (these two, a deleted screen's Undo, the meal
            planner's) stacks here instead of claiming the same spot. */}
        <ToastStack />
        <BackupReminderToast />
        <UpdateAvailableToast />
        <UpdateBadgeWatcher />
        <StorageProblemToast />
        <PlusLinkWatcher />
      </div>
      </ModuleOfferSeed>
    </I18nProvider>
  );
}
