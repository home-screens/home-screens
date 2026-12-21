'use client';

import { isRotationOff } from '@/lib/resolve-screen-duration';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { settingsPath } from '@/lib/settings-route';
import { useEditorStore } from '@/stores/editor-store';
import { getActiveScreens } from '@/lib/editor-multi-display';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { SHORT_SCREEN_DURATION_MS } from '@/lib/constants';
import { DEFAULT_GO_BACK_AFTER_MS, openerNames, showsOnlyWhenOpened } from '@/lib/on-demand-screen';
import { describeSchedule } from '@/lib/schedule-summary';
import { resolveProfileScreens } from '@/lib/schedule';
import { screenWallStatus } from '@/lib/screen-wall-status';
import { getActiveProfileId, getDisplayProfiles } from '@/lib/display-filter';
import { useWallClock } from '@/hooks/useTZClock';
import { useEditorHouseholdTimezone } from './useEditorHouseholdClock';
import { resolveModuleLabel } from '@/lib/module-registry';
import { GoBackAfterField } from './GoBackAfterField';
import { BackButtonField } from './BackButtonField';
import { collectPinnedModules } from '@/lib/pinned-modules';
import { isScreensaverScreen, screensaverOfDisplay } from '@/lib/screensaver-screen';
import { PANEL_SECTION_SCREEN_SETTINGS } from './panel-section-reveal';
import { hasWayOutWithoutBack, screenHasOpener } from '@/lib/on-demand-screen';
import AccordionSection from './AccordionSection';
import PropertyGroup from './PropertyGroup';
import ArtModeFields from './ArtModeFields';
import { ScreenScheduleSection } from './ScreenScheduleSection';
import { ScreenVisibilitySection } from './ScreenVisibilitySection';
import { CHECKBOX_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import Button from '@/components/ui/Button';
import Notice from '@/components/ui/Notice';
import StatusPill from '@/components/ui/StatusPill';
import StatusDot from '@/components/ui/StatusDot';

/**
 * Shown in the right property panel when a screen is selected but no module
 * is selected: the per-screen rotation duration override, the screen's
 * schedule and its visibility conditions.
 *
 * Inherit → Override → numeric (seconds) input → Reset. Similar in spirit to
 * the per-display Settings > OverrideRow pattern, but without a Defaults-page
 * link: this override is per-screen against the global, not per-display
 * against a Defaults page.
 *
 * A duration under SHORT_SCREEN_DURATION_MS is saved as typed; a warning under
 * the field explains that data may not finish loading in time. Zero (sticky)
 * is not a duration and never warns.
 */
export default function ScreenSettingsSection() {
  const t = useTranslate('editor');
  const formattingLocale = useFormattingLocale();
  const { config, selectedDisplayId, selectedScreenId, updateScreen } = useEditorStore();
  // What the input shows while it has focus; null shows the saved value.
  const [draft, setDraft] = useState<string | null>(null);

  const screen = useMemo(() => {
    if (!config || !selectedScreenId) return null;
    return getActiveScreens(config, selectedDisplayId).find((s) => s.id === selectedScreenId) ?? null;
  }, [config, selectedDisplayId, selectedScreenId]);

  // Whether this screen is in the wall's rotation this minute, by the wall's own clock
  // and the profile it is showing, so a weekend-only screen opened on a
  // Wednesday says so instead of leaving the family to find out.
  const now = useWallClock(useEditorHouseholdTimezone());
  const wallStatus = useMemo(() => {
    if (!config || !screen) return null;
    const display = selectedDisplayId ? config.displays?.find((d) => d.id === selectedDisplayId) : undefined;
    const profiles = display ? getDisplayProfiles(display, config.profiles) : config.profiles;
    const taking = getActiveScreens(config, selectedDisplayId).filter((s) => s.enabled !== false && !showsOnlyWhenOpened(s));
    const rotating = resolveProfileScreens(taking, profiles, getActiveProfileId(config, selectedDisplayId), now);
    return screenWallStatus(screen, new Set(rotating.map((s) => s.id)), now);
  }, [config, screen, selectedDisplayId, now]);

  if (!config || !screen) return null;

  const defaultMs = config.settings.rotationIntervalMs;
  const defaultSec = Math.round(defaultMs / 1000);
  // Automatic rotation off (globally or for this display) overrides every
  // screen's own time, so the field would be a lie; a sentence replaces it.
  const displayNode = selectedDisplayId ? config.displays?.find((d) => d.id === selectedDisplayId) : undefined;
  const rotationOff = isRotationOff(config.settings, displayNode);
  const overrideMs = screen.rotationDurationMs;
  const isOverridden = overrideMs !== undefined;
  const isSticky = isOverridden && overrideMs === 0;
  const shortSeconds = SHORT_SCREEN_DURATION_MS / 1000;
  const savedSeconds = Math.round((overrideMs ?? 0) / 1000);
  const draftSeconds = draft !== null ? Number(draft) : savedSeconds;
  const tooShort = Number.isFinite(draftSeconds) && draftSeconds > 0 && draftSeconds < shortSeconds;

  const moduleCount = screen.modules?.length ?? 0;
  const opened = showsOnlyWhenOpened(screen);
  // The modules whose open button opens this screen, named by screen and
  // module, so the choice here says what it changes for them.
  const openers = openerNames(getActiveScreens(config, selectedDisplayId), screen.id, (type) => resolveModuleLabel(type, t), t);
  const openerNamesJoined = openers.join(', ');
  const hasOpener = screenHasOpener(getActiveScreens(config, selectedDisplayId), displayNode?.rules ?? config.rules, screen.id);

  // Whether the wall can draw no back button here: the same answer it uses,
  // from the modules it shows on every screen.
  const everyScreenModules = collectPinnedModules(getActiveScreens(config, selectedDisplayId)).filter((p) => p.mod.enabled !== false).map((p) => p.mod);
  const hasWayOut = hasWayOutWithoutBack(screen, everyScreenModules);

  // A switched-off screen that is the screensaver is still shown there.
  const isScreensaver = isScreensaverScreen(screensaverOfDisplay(config, selectedDisplayId), screen.id);

  const handleRotationMode = (mode: 'turn' | 'opened') => {
    // The duration override is kept: switching back brings it back.
    updateScreen(screen.id, { rotation: mode === 'opened' ? 'opened' : undefined });
  };

  const handleOverride = () => {
    // Seed the override with the current default so the input shows something
    // meaningful right away. User can then edit.
    updateScreen(screen.id, { rotationDurationMs: defaultMs });
  };

  const handleReset = () => {
    updateScreen(screen.id, { rotationDurationMs: undefined });
  };

  const handleChangeSeconds = (secondsText: string) => {
    setDraft(secondsText);
    // Ignore empty input so clearing the field mid-edit doesn't silently
    // flip the screen into sticky mode (Number('') === 0).
    if (secondsText.trim() === '') return;
    const n = Number(secondsText);
    if (!Number.isFinite(n) || n < 0) return;
    const ms = Math.round(n * 1000);
    updateScreen(screen.id, { rotationDurationMs: ms });
  };

  return (
    <AccordionSection title={t('screenSettings.sectionTitle')} id={PANEL_SECTION_SCREEN_SETTINGS}>
      <div className="space-y-3">
        <div className="flex items-baseline justify-between">
          <span className="text-sm font-semibold text-hs-text-body">{screen.name}</span>
          <span className="text-[11px] text-hs-text-muted bg-hs-card px-1.5 py-0.5 rounded-full">
            {moduleCount === 1
              ? t('screenSettings.moduleCountSingular', { count: moduleCount })
              : t('screenSettings.moduleCountPlural', { count: moduleCount })}
          </span>
        </div>

        {wallStatus === 'on' && (
          <p className="flex items-center gap-1.5 text-xs text-hs-success" data-testid="screen-wall-status" data-status="on">
            <StatusDot tone="success" />
            {t('screenSettings.wallStatus.on')}
          </p>
        )}
        {(wallStatus === 'outOfHours' || wallStatus === 'otherProfile' || wallStatus === 'conditional') && (
          <FieldHint data-testid="screen-wall-status" data-status={wallStatus}>
            {wallStatus === 'outOfHours'
              ? `${t('screenSettings.wallStatus.notNow')} ${describeSchedule(screen.schedule, t, formattingLocale, config.settings.timeFormat).sentence}`
              : wallStatus === 'otherProfile'
                ? `${t('screenSettings.wallStatus.notNow')} ${t('screenSettings.wallStatus.otherProfile')}`
                : t('screenSettings.wallStatus.conditional')}
          </FieldHint>
        )}

        {screen.enabled === false && (
          // A switched-off screen's own settings say so first, with the way
          // back on: the only other control is in the tab's menu.
          <Notice
            tone="warning"
            testId="screen-switched-off"
            action={
              <Button size="sm" variant="warning" onClick={() => updateScreen(screen.id, { enabled: undefined })}>
                {t('screenSettings.switchOn')}
              </Button>
            }
          >
            {isScreensaver ? (
              <>
                {t('screenSettings.switchedOffScreensaver')}{' '}
                <Link
                  href={settingsPath(
                    selectedDisplayId && displayNode
                      ? { kind: 'display', displayId: selectedDisplayId, subtab: 'overrides' }
                      : { kind: 'defaults', page: 'screen', panel: 'sleep' },
                    { highlight: 'sleep.screensaverMode' },
                  )}
                  className="underline decoration-dashed underline-offset-2"
                  data-testid="screen-change-screensaver"
                >
                  {t('screenSettings.changeScreensaver')}
                </Link>
              </>
            ) : t('screenSettings.switchedOff')}
          </Notice>
        )}

        <PropertyGroup title={t('fields.rotation')} accent={1}>
          <div role="radiogroup" aria-label={t('fields.rotation')} className="space-y-2 mb-3">
            {(['turn', 'opened'] as const).map((mode) => (
              <label key={mode} htmlFor={`screen-rotation-${mode}`} className="flex items-start gap-2 cursor-pointer text-sm">
                <input
                  id={`screen-rotation-${mode}`}
                  type="radio"
                  name="screen-rotation-mode"
                  className={`${CHECKBOX_CLASS} mt-0.5`}
                  checked={opened === (mode === 'opened')}
                  onChange={() => handleRotationMode(mode)}
                />
                <span className="block">{t(mode === 'opened' ? 'screenSettings.rotationOpened' : 'screenSettings.rotationTurn')}</span>
              </label>
            ))}
          </div>
          {opened ? (
            <div className="ml-6 space-y-3">
              {opened && (screen.schedule || (screen.visibility?.conditions.length ?? 0) > 0) && (
                <FieldHint data-testid="screen-opened-gated">
                  {screen.schedule
                    ? t('screenSettings.openedOnlyWhen', { when: describeSchedule(screen.schedule, t, formattingLocale, config.settings.timeFormat).short })
                    : t('screenSettings.openedOnlyConditions')}
                </FieldHint>
              )}
              <FieldHint tone={hasOpener ? undefined : 'warning'} data-testid="screen-rotation-opened-help">
                {openers.length > 0
                  ? t('screenSettings.rotationOpenedBy', { names: openerNamesJoined })
                  : hasOpener ? t('screenSettings.rotationOpenedHelp') : t('screenSettings.rotationOrphaned')}
              </FieldHint>
              <div>
                <label htmlFor="screen-go-back-after" className="block text-xs text-hs-text-muted mb-1.5">
                  {t('screenSettings.goBackAfterLabel')}
                </label>
                <GoBackAfterField
                  id="screen-go-back-after"
                  screen={screen}
                  t={t}
                  onChange={(ms) => updateScreen(screen.id, { goBackAfterMs: ms === DEFAULT_GO_BACK_AFTER_MS ? undefined : ms })}
                />
              </div>
              <BackButtonField
                screen={screen}
                hasWayOut={hasWayOut}
                t={t}
                onChange={(backButton) => updateScreen(screen.id, { backButton })}
              />
            </div>
          ) : openers.length > 0 ? (
            <FieldHint className="ml-6 mb-3" data-testid="screen-rotation-openers">
              {rotationOff || (isOverridden && overrideMs === 0)
                ? t('screenSettings.openersStay', { names: openerNamesJoined })
                : t('screenSettings.openersTurn', { names: openerNamesJoined, seconds: isOverridden ? savedSeconds : defaultSec })}
            </FieldHint>
          ) : null}
          {opened ? null : rotationOff ? (
            <>
              <FieldHint data-testid="screen-rotation-off">
                {t('screenSettings.rotationOffHint')}
              </FieldHint>
              {/* An override saved before rotation went off is ignored now,
                  but it is still there and would come back with rotation;
                  the reset stays so it can be cleared without a detour. */}
              {isOverridden && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="mt-2 text-[11px] font-medium px-2.5 py-1 rounded-md text-hs-accent-hover bg-hs-accent-soft border border-hs-accent/35 hover:bg-hs-accent/20 transition-colors"
                >
                  {t('screenSettings.resetButton')}
                </button>
              )}
            </>
          ) : !isOverridden ? (
            <>
              <FieldHint>
                {t('screenSettings.inheritsHintBefore')}
                <strong className="text-hs-text-secondary">
                  {t('screenSettings.inheritsHintValue', { seconds: defaultSec })}
                </strong>
                {t('screenSettings.inheritsHintAfter')}
              </FieldHint>
              <button
                type="button"
                onClick={handleOverride}
                className="mt-2 text-[11px] font-medium px-2.5 py-1 rounded-md text-hs-text-muted bg-hs-card border border-hs-border-strong hover:text-hs-text-body hover:bg-hs-hover transition-colors"
              >
                {t('screenSettings.overrideButton')}
              </button>
              {/* The time every screen shares lives in Settings; changing it
                  here one tab at a time leaves times nobody remembers. */}
              <Link
                href={settingsPath({ kind: 'defaults', page: 'screen', panel: 'appearance' }, { highlight: 'display.rotationInterval' })}
                className="mt-2 ml-2 inline-block text-[11px] font-medium px-2.5 py-1 rounded-md text-hs-text-muted bg-hs-card border border-hs-border-strong hover:text-hs-text-body hover:bg-hs-hover transition-colors"
              >
                {t('screenSettings.changeForAllButton')}
              </Link>
            </>
          ) : (
            <div>
              <label htmlFor="screen-rotation-duration" className="block text-xs text-hs-text-muted mb-1.5">
                {t('screenSettings.durationLabel')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="screen-rotation-duration"
                  type="number"
                  min={0}
                  max={86400}
                  step={1}
                  value={draft ?? savedSeconds}
                  onChange={(e) => handleChangeSeconds(e.target.value)}
                  onBlur={() => setDraft(null)}
                  className={`pl-2 pr-1 py-1 text-xs bg-hs-input border rounded text-hs-text-body w-20 focus:outline-none focus:border-hs-accent ${tooShort ? 'border-hs-warning' : 'border-hs-border-strong'}`}
                />
                <span className="text-xs text-hs-text-muted">{t('screenSettings.secondsUnit')}</span>
                {isSticky && (
                  <StatusPill tone="warning" size="sm">
                    {t('screenSettings.stickyBadge')}
                  </StatusPill>
                )}
              </div>
              {tooShort && (
                <p className="text-[11px] text-hs-warning-ink mt-2 flex gap-1.5" data-testid="screen-duration-short-warning">
                  <span aria-hidden="true">⚠</span>
                  <span>{t('screenSettings.shortDurationWarning', { seconds: shortSeconds })}</span>
                </p>
              )}
              <FieldHint className="mt-2">
                {t('screenSettings.stickyHint')}
              </FieldHint>
              <button
                type="button"
                onClick={handleReset}
                className="mt-2 text-[11px] font-medium px-2.5 py-1 rounded-md text-hs-accent-hover bg-hs-accent-soft border border-hs-accent/35 hover:bg-hs-accent/20 transition-colors"
              >
                {t('screenSettings.resetButton')}
              </button>
            </div>
          )}
        </PropertyGroup>

        {/*
          ScreenScheduleSection delegates to ScheduleEditor, which renders its
          own four PropertyGroups (Status / Days / Time window / Behavior), and
          ScreenVisibilitySection does the same with the conditions editor.
          Wrapping them in another PropertyGroup nests groups inside groups:
          the design system isn't built for that, so we render the inner
          groups directly here just like ModuleSection does for ScheduleSection.
          Both editors open with a "Status" group inside a module's accordions;
          stacked here with no accordion between them, each first group is
          named after what it gates instead.
        */}
        <ArtModeFields screenId={screen.id} artMode={screen.artMode} />

        <ScreenScheduleSection
          screenId={screen.id}
          schedule={screen.schedule}
          statusTitle={t('propertyPanel.sections.schedule')}
          opened={opened}
        />
        <ScreenVisibilitySection
          screenId={screen.id}
          visibility={screen.visibility}
          statusTitle={t('propertyPanel.sections.conditions')}
          opened={opened}
        />
      </div>
    </AccordionSection>
  );
}
