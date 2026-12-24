'use client';

import Link from 'next/link';
import type { DisplayNode, ScreenConfiguration } from '@/types/config';
import { useEditorStore } from '@/stores/editor-store';
import { useTranslate } from '@/i18n';
import { settingsHref } from '@/lib/settings-route';
import { sleepConfigToForm, sleepFormToConfig } from '@/lib/settings-form';
import { getDisplayScreens } from '@/lib/display-filter';
import SleepFormFields, {
  type SleepFormValues,
} from './SleepFormFields';
import WholeBlockOverrideCard from './WholeBlockOverrideCard';
import { defaultsPlaceText } from '@/components/editor/settings/useDefaultsPageHeader';

interface SleepSubtabProps {
  config: ScreenConfiguration;
  display: DisplayNode;
}

/**
 * Sleep card on the per-display Overrides subtab: whole-block override
 * of the shared sleep settings from `Defaults → Screen`.
 *
 * Sleep is overridden as a single full-replacement unit because the
 * shallow merge in `display-filter.ts` says nested objects (sleep,
 * screensaver, alerts) are never deep-merged. The user clicks
 * "Override for {display}" once to fork the whole block from defaults;
 * from then on every field on this page edits the per-display copy.
 * They can also click "Reset to default" to drop the entire fork.
 *
 * The form body lives in the shared `SleepFormFields` component, which
 * both this subtab and `ScreenSection` compose. The fork button sits in
 * a header row at the top of the one rounded card.
 */
export default function SleepSubtab({ config, display }: SleepSubtabProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const { updateDisplaySettings, saveConfig, addPictureScreen } = useEditorStore();
  const isForked = !!(display.settings?.sleep || display.settings?.screensaver);
  // Resolve each half independently against the global default. If only one
  // of `sleep` / `screensaver` is overridden, the other half must still
  // hydrate from `config.settings`, otherwise `sleepConfigToForm` would
  // paper over the gap with its hardcoded `??` fallbacks (e.g. dimAfterMinutes
  // defaults to 10) and the user would see constants in place of the real
  // inherited values while `isForked === true`.
  const effectiveSleep = display.settings?.sleep ?? config.settings.sleep;
  const effectiveScreensaver = display.settings?.screensaver ?? config.settings.screensaver;
  const values: SleepFormValues = sleepConfigToForm(effectiveSleep, effectiveScreensaver);

  // Another display's screen: the shared choice, or a copy of it made here
  // before one of this display's own screens is picked.
  const screenOwner = config.displays?.find(
    (d) => d.id !== display.id && getDisplayScreens(d).some((s) => s.id === values.screensaverScreenId),
  );

  const handleChange = async (updates: Partial<SleepFormValues>) => {
    if (!isForked) return; // Can't edit while inheriting: the form is dimmed
    const merged = { ...values, ...updates };
    const { sleep, screensaver } = sleepFormToConfig(merged);
    updateDisplaySettings(display.id, { sleep, screensaver });
    await saveConfig();
  };

  const handleFork = async () => {
    // Seed both override fields from the current global form state so
    // the user sees no behavior change until they edit a sub-control.
    const { sleep, screensaver } = sleepFormToConfig(
      sleepConfigToForm(config.settings.sleep, config.settings.screensaver),
    );
    updateDisplaySettings(display.id, { sleep, screensaver });
    await saveConfig();
  };

  const handleReset = async () => {
    updateDisplaySettings(display.id, { sleep: undefined, screensaver: undefined });
    await saveConfig();
  };

  return (
    <WholeBlockOverrideCard
      label={t('settings.perDisplayPage.sleep.label')}
      displayName={display.name}
      defaultsHref={settingsHref({ kind: 'defaults', page: 'screen', panel: 'sleep' })}
      defaultsLabel={defaultsPlaceText(t, tCore, 'screen')}
      infoCopy={
        <>
          {t('settings.perDisplayPage.sleep.infoPart1')}
          <Link
            href={settingsHref({ kind: 'defaults', page: 'screen', panel: 'sleep' })}
            className="text-hs-accent hover:text-hs-accent-hover underline decoration-dashed underline-offset-2"
          >
            {defaultsPlaceText(t, tCore, 'screen')}
          </Link>
          {t('settings.perDisplayPage.sleep.infoPart2')}
        </>
      }
      isForked={isForked}
      onFork={handleFork}
      onReset={handleReset}
      testId="sleep-override-card"
    >
      <SleepFormFields
        values={values}
        onChange={handleChange}
        disabled={!isForked}
        screensaverScreens={getDisplayScreens(display)}
        screensaverScreenDisplay={screenOwner?.name}
        onAddPictureScreen={() => {
          const name = t('settings.sleepFormFields.screensaverPictureScreenName');
          const id = addPictureScreen(display.id, name);
          if (!id) return null;
          void handleChange({ screensaverMode: 'screen', screensaverScreenId: id });
          return name;
        }}
      />
    </WholeBlockOverrideCard>
  );
}

// Form ↔ config transforms are shared with the Defaults page via
// `sleepConfigToForm` / `sleepFormToConfig` in `@/lib/settings-form`: one
// implementation so a new SleepSettings field can't be silently dropped by
// one surface's copy.
