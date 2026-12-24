'use client';

import { useMemo } from 'react';
import Slider from '@/components/ui/Slider';
import Toggle from '@/components/ui/Toggle';
import OverrideRow from '@/components/editor/settings/OverrideRow';
import FullscreenThemeGrid from '@/components/editor/settings/shared/FullscreenThemeGrid';
import { fullscreenThemeName } from '@/components/editor/settings/shared/fullscreen-theme-name';
import { useEditorStore } from '@/stores/editor-store';
import { TRANSITION_OPTIONS } from '@/lib/transitions';
import { useFormattingLocale, useTranslate, tOrFallback } from '@/i18n';
import { settingsHref } from '@/lib/settings-route';
import { wallMayWrite } from '@/lib/calendar-write';
import { displayShowsPaginationDots, showsPaginationDots } from '@/lib/pagination-dots';
import { DEFAULT_ROTATION_SECONDS, DISPLAY_FIELD_SLIDERS, resolveDisplayDefault, transitionSecondsText } from '@/lib/display-override-fields';
import type {
  DisplayNode,
  DisplayNodeSettings,
  ScreenConfiguration,
  TransitionEffect,
} from '@/types/config';
import { SETTINGS_INPUT_CLASS } from '@/components/ui/input-classes';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import { defaultsPlaceText } from '@/components/editor/settings/useDefaultsPageHeader';

interface DisplayOverrideFieldsProps {
  config: ScreenConfiguration;
  display: DisplayNode;
}

const DEFAULTS_HREF = settingsHref({ kind: 'defaults', page: 'screen' });

/**
 * The inheritable half of the per-display Overrides subtab: rotation &
 * transitions, then appearance. Every field (rotation interval, transition
 * effect/duration, pause settings, cursor hide, fullscreen theme) is
 * wrapped in `OverrideRow`. A field is in the "default" state when its key
 * is missing from `display.settings`, and in the "overridden" state when
 * present.
 *
 * Mutations write straight to the store via `updateDisplaySettings` and
 * flush with `saveConfig`: the per-display pages have no top-level Save
 * button, so each card is self-saving by contract.
 */
export default function DisplayOverrideFields({ config, display }: DisplayOverrideFieldsProps) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const tCore = useTranslate('core');
  // Selector-scoped: an unscoped `useEditorStore()` re-renders this card on
  // every store write (including each save's isSaving flip), which is enough
  // to interrupt typing in the sibling canvas inputs.
  const updateDisplaySettings = useEditorStore((s) => s.updateDisplaySettings);
  const saveConfig = useEditorStore((s) => s.saveConfig);
  const overrides = display.settings ?? {};
  const settings = config.settings;

  // Resolve once per render: every OverrideRow shares this label.
  const DEFAULTS_LABEL = defaultsPlaceText(t, tCore, 'screen');

  // Translated transition labels, falling back to the registry English name
  // when a plugin introduces an effect not listed in the default tree.
  // Memoized so each OverrideRow's `formatValue` closure stays stable across
  // renders that don't change locale.
  const transitionLabelFor = useMemo(
    () => (effect: TransitionEffect) => {
      const opt = TRANSITION_OPTIONS.find((o) => o.value === effect);
      return tOrFallback(t, `settings.defaultDisplayPage.transitionOptions.${effect}`, opt?.label ?? String(effect));
    },
    [t],
  );

  const setOverride = async <K extends keyof DisplayNodeSettings>(
    key: K,
    value: DisplayNodeSettings[K] | undefined,
  ) => {
    updateDisplaySettings(display.id, { [key]: value });
    await saveConfig();
  };

  // Effective values that field-conditional logic uses (e.g. pauseTimeout
  // only renders when pauseEnabled is true). Match the same precedence
  // `filterConfigForDisplay` uses on the server.
  const effectiveShowDots = displayShowsPaginationDots(settings, display);
  const effectivePauseEnabled =
    overrides.pauseEnabled !== undefined
      ? overrides.pauseEnabled
      : resolveDisplayDefault(settings, 'pauseEnabled');
  const effectiveTransitionEffect =
    overrides.transitionEffect ?? resolveDisplayDefault(settings, 'transitionEffect');

  return (
    <>
      {/* Rotation & transitions: inheritable */}
      <div className="mb-5">
        <SettingsSectionHeading>
          {t('settings.perDisplayPage.display.rotationAndTransitionsHeading')}
        </SettingsSectionHeading>
        <div className="rounded-lg border border-hs-border bg-hs-panel/40">
          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.rotationIntervalLabel')}
            defaultValue={resolveDisplayDefault(settings, 'rotationIntervalMs') / 1000}
            override={overrides.rotationIntervalMs != null ? overrides.rotationIntervalMs / 1000 : undefined}
            onFork={(seed) => setOverride('rotationIntervalMs', seed * 1000)}
            onReset={() => setOverride('rotationIntervalMs', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) => (v > 0
              ? t('settings.perDisplayPage.display.fields.rotationIntervalSeconds', { seconds: v })
              : t('settings.perDisplayPage.display.fields.rotationOff'))}
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <div className="space-y-2">
                {/* 0 is "do not rotate" for this display alone. */}
                <Toggle
                  label={t('settings.defaultDisplayPage.fields.rotateToggle')}
                  checked={value > 0}
                  disabled={disabled}
                  onChange={(v) => onChange(v ? DEFAULT_ROTATION_SECONDS : 0)}
                />
                {value > 0 && (
                  <Slider
                    label=""
                    value={value}
                    min={DISPLAY_FIELD_SLIDERS.rotationSeconds.min}
                    max={Math.max(DISPLAY_FIELD_SLIDERS.rotationSeconds.max, value)}
                    step={DISPLAY_FIELD_SLIDERS.rotationSeconds.step}
                    displayValue={t('settings.defaultDisplayPage.fields.cursorHideValue', { seconds: value })}
                    onChange={onChange}
                    disabled={disabled}
                  />
                )}
              </div>
            )}
          </OverrideRow>

          <OverrideRow<TransitionEffect>
            label={t('settings.defaultDisplayPage.fields.transitionEffectLabel')}
            defaultValue={resolveDisplayDefault(settings, 'transitionEffect')}
            override={overrides.transitionEffect}
            onFork={(seed) => setOverride('transitionEffect', seed)}
            onReset={() => setOverride('transitionEffect', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) => transitionLabelFor(v)}
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <select
                value={value}
                disabled={disabled}
                onChange={(e) => onChange(e.target.value as TransitionEffect)}
                className={`w-full ${SETTINGS_INPUT_CLASS} disabled:opacity-50`}
              >
                {TRANSITION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {transitionLabelFor(opt.value)}
                  </option>
                ))}
              </select>
            )}
          </OverrideRow>

          {/* Stay visible whenever an override value exists, even if the
              parent `transitionEffect` is 'none' (which normally hides the
              duration control). Without this, a user who overrode
              `transitionDuration` and then later overrode `transitionEffect`
              to 'none' would see the orphaned duration override counted in
              the bulk footer but have no way to reset it individually. */}
          {(effectiveTransitionEffect !== 'none' || overrides.transitionDuration !== undefined) && (
            <OverrideRow
              label={t('settings.defaultDisplayPage.fields.transitionDurationLabel')}
              defaultValue={resolveDisplayDefault(settings, 'transitionDuration')}
              override={overrides.transitionDuration}
              onFork={(seed) => setOverride('transitionDuration', seed)}
              onReset={() => setOverride('transitionDuration', undefined)}
              defaultsPageHref={DEFAULTS_HREF}
              defaultsPageLabel={DEFAULTS_LABEL}
              formatValue={(v) => t('settings.defaultDisplayPage.fields.transitionDurationValue', { seconds: transitionSecondsText(v, locale) })}
              displayName={display.name}
            >
              {({ value, onChange, disabled }) => (
                <Slider
                  label=""
                  value={value}
                  {...DISPLAY_FIELD_SLIDERS.transitionDuration}
                  displayValue={t('settings.defaultDisplayPage.fields.transitionDurationValue', { seconds: transitionSecondsText(value, locale) })}
                  onChange={onChange}
                  disabled={disabled}
                />
              )}
            </OverrideRow>
          )}

          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.paginationDotsLabel')}
            defaultValue={showsPaginationDots(settings)}
            override={overrides.showPaginationDots}
            onFork={(seed) => setOverride('showPaginationDots', seed)}
            onReset={() => setOverride('showPaginationDots', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) =>
              v
                ? t('settings.defaultDisplayPage.fields.paginationDotsToggle')
                : t('settings.perDisplayPage.display.fields.paginationDotsLabelDisabled')
            }
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <Toggle
                label={t('settings.defaultDisplayPage.fields.paginationDotsToggle')}
                checked={value}
                disabled={disabled}
                onChange={onChange}
              />
            )}
          </OverrideRow>

          {/* Pause and the progress line live on the dots, so they hide
              with them. Same orphan rule as transitionDuration: an existing
              override keeps its row so it can still be reset. */}
          {(effectiveShowDots || overrides.pauseEnabled !== undefined) && (
            <OverrideRow
              label={t('settings.defaultDisplayPage.fields.pauseEnabledLabel')}
              defaultValue={resolveDisplayDefault(settings, 'pauseEnabled')}
              override={overrides.pauseEnabled}
              onFork={(seed) => setOverride('pauseEnabled', seed)}
              onReset={() => setOverride('pauseEnabled', undefined)}
              defaultsPageHref={DEFAULTS_HREF}
              defaultsPageLabel={DEFAULTS_LABEL}
              formatValue={(v) =>
                v
                  ? t('settings.defaultDisplayPage.fields.pauseEnabledToggle')
                  : t('settings.perDisplayPage.display.fields.pauseEnabledLabelDisabled')
              }
              displayName={display.name}
            >
              {({ value, onChange, disabled }) => (
                <Toggle
                  label={t('settings.defaultDisplayPage.fields.pauseEnabledToggle')}
                  checked={value}
                  disabled={disabled}
                  onChange={onChange}
                />
              )}
            </OverrideRow>
          )}

          {/* Same orphan-visibility rule as transitionDuration above:
              stay visible whenever the override exists even if
              `pauseEnabled` or the dots were overridden off. */}
          {((effectiveShowDots && effectivePauseEnabled) || overrides.pauseTimeoutSeconds !== undefined) && (
            <OverrideRow
              label={t('settings.defaultDisplayPage.fields.pauseTimeoutLabel')}
              defaultValue={resolveDisplayDefault(settings, 'pauseTimeoutSeconds')}
              override={overrides.pauseTimeoutSeconds}
              onFork={(seed) => setOverride('pauseTimeoutSeconds', seed)}
              onReset={() => setOverride('pauseTimeoutSeconds', undefined)}
              defaultsPageHref={DEFAULTS_HREF}
              defaultsPageLabel={DEFAULTS_LABEL}
              formatValue={(v) =>
                v === 0
                  ? t('settings.defaultDisplayPage.fields.pauseTimeoutNever')
                  : t('settings.defaultDisplayPage.fields.pauseTimeoutSeconds', { seconds: v })
              }
              displayName={display.name}
            >
              {({ value, onChange, disabled }) => (
                <Slider
                  label=""
                  value={value}
                  {...DISPLAY_FIELD_SLIDERS.pauseTimeoutSeconds}
                  displayValue={
                    value === 0
                      ? t('settings.defaultDisplayPage.fields.pauseTimeoutNever')
                      : t('settings.defaultDisplayPage.fields.pauseTimeoutSeconds', { seconds: value })
                  }
                  onChange={onChange}
                  disabled={disabled}
                />
              )}
            </OverrideRow>
          )}

          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.swipeEnabledLabel')}
            defaultValue={resolveDisplayDefault(settings, 'swipeEnabled')}
            override={overrides.swipeEnabled}
            onFork={(seed) => setOverride('swipeEnabled', seed)}
            onReset={() => setOverride('swipeEnabled', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) =>
              v
                ? t('settings.defaultDisplayPage.fields.swipeEnabledToggle')
                : t('settings.perDisplayPage.display.fields.swipeEnabledLabelDisabled')
            }
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <Toggle
                label={t('settings.defaultDisplayPage.fields.swipeEnabledToggle')}
                checked={value}
                disabled={disabled}
                onChange={onChange}
              />
            )}
          </OverrideRow>

          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.setupHintLabel')}
            defaultValue={resolveDisplayDefault(settings, 'setupHintEnabled')}
            override={overrides.setupHintEnabled}
            onFork={(seed) => setOverride('setupHintEnabled', seed)}
            onReset={() => setOverride('setupHintEnabled', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) =>
              v
                ? t('settings.defaultDisplayPage.fields.setupHintToggle')
                : t('settings.perDisplayPage.display.fields.setupHintLabelDisabled')
            }
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <Toggle
                label={t('settings.defaultDisplayPage.fields.setupHintToggle')}
                checked={value}
                disabled={disabled}
                onChange={onChange}
              />
            )}
          </OverrideRow>

          {(effectiveShowDots || overrides.showRotationProgress !== undefined) && (
            <OverrideRow
              label={t('settings.defaultDisplayPage.fields.rotationProgressLabel')}
              defaultValue={resolveDisplayDefault(settings, 'showRotationProgress')}
              override={overrides.showRotationProgress}
              onFork={(seed) => setOverride('showRotationProgress', seed)}
              onReset={() => setOverride('showRotationProgress', undefined)}
              defaultsPageHref={DEFAULTS_HREF}
              defaultsPageLabel={DEFAULTS_LABEL}
              formatValue={(v) =>
                v
                  ? t('settings.defaultDisplayPage.fields.rotationProgressToggle')
                  : t('settings.perDisplayPage.display.fields.rotationProgressLabelDisabled')
              }
              displayName={display.name}
            >
              {({ value, onChange, disabled }) => (
                <Toggle
                  label={t('settings.defaultDisplayPage.fields.rotationProgressToggle')}
                  checked={value}
                  disabled={disabled}
                  onChange={onChange}
                />
              )}
            </OverrideRow>
          )}
        </div>
      </div>

      {/* Appearance: inheritable */}
      <div className="mb-5">
        <SettingsSectionHeading>
          {t('settings.perDisplayPage.display.appearanceHeading')}
        </SettingsSectionHeading>
        <div className="rounded-lg border border-hs-border bg-hs-panel/40">
          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.cursorHideLabel')}
            defaultValue={resolveDisplayDefault(settings, 'cursorHideSeconds')}
            override={overrides.cursorHideSeconds}
            onFork={(seed) => setOverride('cursorHideSeconds', seed)}
            onReset={() => setOverride('cursorHideSeconds', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) => t('settings.defaultDisplayPage.fields.cursorHideValue', { seconds: v })}
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <Slider
                label=""
                value={value}
                {...DISPLAY_FIELD_SLIDERS.cursorHideSeconds}
                displayValue={t('settings.defaultDisplayPage.fields.cursorHideValue', { seconds: value })}
                onChange={onChange}
                disabled={disabled}
              />
            )}
          </OverrideRow>

          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.pixelShiftLabel')}
            defaultValue={resolveDisplayDefault(settings, 'pixelShift')}
            override={overrides.pixelShift}
            onFork={(seed) => setOverride('pixelShift', seed)}
            onReset={() => setOverride('pixelShift', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) =>
              v
                ? t('settings.perDisplayPage.display.fields.pixelShiftOn')
                : t('settings.perDisplayPage.display.fields.pixelShiftOff')
            }
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <Toggle
                label={t('settings.defaultDisplayPage.fields.pixelShiftToggle')}
                checked={value}
                disabled={disabled}
                onChange={onChange}
              />
            )}
          </OverrideRow>

          <OverrideRow
            label={t('settings.defaultDisplayPage.fields.fullscreenThemeLabel')}
            defaultValue={resolveDisplayDefault(settings, 'fullscreenTheme')}
            override={overrides.fullscreenTheme}
            onFork={(seed) => setOverride('fullscreenTheme', seed)}
            onReset={() => setOverride('fullscreenTheme', undefined)}
            defaultsPageHref={DEFAULTS_HREF}
            defaultsPageLabel={DEFAULTS_LABEL}
            formatValue={(v) => fullscreenThemeName(v, t)}
            displayName={display.name}
          >
            {({ value, onChange, disabled }) => (
              <FullscreenThemeGrid value={value} onChange={onChange} disabled={disabled} />
            )}
          </OverrideRow>

          {/* Only once the household turned adding events on; until then there is nothing to allow. */}
          {settings.calendar?.eventEntry?.enabled && (
            <OverrideRow
              label={t('settings.perDisplayPage.calendar.wallEntryLabel')}
              defaultValue={wallMayWrite(settings)}
              override={overrides.calendarWallEntry}
              onFork={(seed) => setOverride('calendarWallEntry', seed)}
              onReset={() => setOverride('calendarWallEntry', undefined)}
              defaultsPageHref={settingsHref({ kind: 'defaults', page: 'calendar' })}
              defaultsPageLabel={t('settings.perDisplayPage.calendar.defaultsLabel')}
              formatValue={(v) => (v ? t('settings.perDisplayPage.display.fields.pixelShiftOn') : t('settings.perDisplayPage.display.fields.pixelShiftOff'))}
              displayName={display.name}
            >
              {({ value, onChange, disabled }) => (
                <Toggle label={t('settings.perDisplayPage.calendar.wallEntryToggle')} checked={value} disabled={disabled} onChange={onChange} />
              )}
            </OverrideRow>
          )}
        </div>
      </div>
    </>
  );
}
