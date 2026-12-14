'use client';

import { Thermometer } from 'lucide-react';
import { formatNumber, useFormattingLocale, useTranslate } from '@/i18n';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { formatDateInTZ, formatTimeOfDay } from '@/lib/timezone';
import { useEditorStore } from '@/stores/editor-store';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import type { DisplayStatus } from '@/lib/display-commands';
import type { HardwareStats } from '@/lib/hardware-stats';
import { SectionHeading } from './shared/SectionHeading';
import StatusPill from '@/components/ui/StatusPill';
import type { SemanticColor } from './shared/types';
import { temperatureBand } from '@/lib/system-health';

export function HardwareCard({
  displayStatus,
  hubHardware,
}: {
  displayStatus: DisplayStatus | null;
  hubHardware: HardwareStats | null;
}) {
  const t = useTranslate('editor');
  const formattingLocale = useFormattingLocale();
  const timezone = useEditorHouseholdTimezone();
  const timeFormat = useHouseholdTimeFormat(useEditorStore((s) => s.config?.settings?.timeFormat));
  // Pick best hardware source: reporter > hub fallback.
  const reporterStats = displayStatus?.hwStats ?? null;
  const hubStats = hubHardware;
  const hwStats = reporterStats ?? hubStats;
  const hwSource: 'reporter' | 'hub' | null = reporterStats ? 'reporter' : hubStats ? 'hub' : null;
  // A hub in Docker reads the numbers of whatever computer Docker is on. The
  // rows only a Raspberry Pi can fill would read "Unavailable" for ever, so
  // they go, and the card says whose numbers these are.
  const dockerHub = useEditorStore((s) => s.hostCapabilities.install === 'docker') && hwSource === 'hub';

  // Load and temperature in the household's number style ("0,52" in German).
  const decimal = (n: number, digits: number) =>
    formatNumber(n, { locale: formattingLocale, minimumFractionDigits: digits, maximumFractionDigits: digits });
  // On the household's clock and in its date style, like every other time the
  // editor shows, not the laptop's zone and browser language.
  const checkedAtText = (at: Date) =>
    `${formatDateInTZ(at, timezone, { dateStyle: 'medium' }, formattingLocale)}, ${formatTimeOfDay(at, { timeFormat, locale: formattingLocale, timezone })}`;
  // "Chromium 154.0.8037.92 · labwc 0.20.2": the upstream version without
  // the epoch and Debian revision, which say nothing to a person.
  const programs = hwStats?.packages
    ? Object.entries(hwStats.packages)
      .map(([name, version]) => `${name === 'chromium' ? 'Chromium' : name} ${version.replace(/^\d+:/, '').replace(/-[^-]*$/, '')}`)
      .join(' · ')
    : null;

  // The System Health bands a wall card uses: Warm amber, Too hot red.
  let tempColor: SemanticColor = 'success';
  if (hwStats?.cpuTempC != null) {
    const band = temperatureBand(hwStats.cpuTempC);
    if (band === 'hot') tempColor = 'danger';
    else if (band === 'warm') tempColor = 'warning';
  }

  return (
    <section>
      <SectionHeading
        icon={Thermometer}
        title={t('settings.statsSection.hardwareTitle')}
        trailing={hwSource ? (
          <span className="text-[10px] text-hs-text-faint uppercase tracking-wider">
            {hwSource === 'reporter'
              ? t('settings.statsSection.sourceReporter')
              : dockerHub ? t('settings.statsSection.sourceDockerComputer') : t('settings.statsSection.sourceHub')}
          </span>
        ) : null}
      />
      {hwStats ? (
        <div className="rounded-lg bg-hs-hover border border-hs-border-strong p-3.5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-6 gap-y-1.5 text-xs items-center">
            {!dockerHub && (
              <>
                <div className="text-hs-text-faint">{t('settings.statsSection.piModel')}</div>
                <div className="text-hs-text-secondary text-right truncate">
                  {hwStats.piModel ?? t('settings.statsSection.unavailable')}
                </div>
              </>
            )}

            <div className="text-hs-text-faint">CPU</div>
            <div className="text-hs-text-secondary text-right truncate">
              {/* Only the cores when the model is not known, rather than a word that says so. */}
              {hwStats.cpuModel ? `${hwStats.cpuModel} · ` : ''}{t('settings.statsSection.cores', { count: hwStats.cpuCores })}
            </div>

            <div className="text-hs-text-faint">{t('settings.statsSection.loadLabel')}</div>
            <div className="text-hs-text-secondary text-right font-mono tabular-nums">
              {decimal(hwStats.load1, 2)} / {decimal(hwStats.load5, 2)} / {decimal(hwStats.load15, 2)}
            </div>

            {(!dockerHub || hwStats.throttled) && (
              <>
                <div className="text-hs-text-faint">{t('settings.statsSection.throttling')}</div>
                <div className="text-right">
                  {hwStats.throttled ? (
                    hwStats.throttled.active ? (
                      <StatusPill tone="danger" dot>
                        {t('settings.statsSection.throttleActive', { raw: hwStats.throttled.raw })}
                      </StatusPill>
                    ) : hwStats.throttled.previouslyThrottled ? (
                      <StatusPill tone="warning" dot>
                        {t('settings.statsSection.previouslyThrottled')}
                      </StatusPill>
                    ) : (
                      <StatusPill tone="success" dot>
                        {t('settings.statsSection.throttleOk')}
                      </StatusPill>
                    )
                  ) : (
                    <span className="text-hs-text-faint">{t('settings.statsSection.unavailable')}</span>
                  )}
                </div>
              </>
            )}

            {(!dockerHub || hwStats.cpuTempC !== null) && (
              <>
                <div className="text-hs-text-faint">{t('settings.statsSection.temperature')}</div>
                <div className="text-right">
                  {hwStats.cpuTempC !== null ? (
                    <span className={`inline-flex items-baseline gap-1 text-sm font-semibold px-2.5 py-1 rounded-md border tabular-nums ${
                      tempColor === 'danger'
                        ? 'text-hs-danger bg-hs-danger/12 border-hs-danger/25'
                        : tempColor === 'warning'
                          ? 'text-hs-warning-ink bg-hs-warning/12 border-hs-warning/25'
                          : 'text-hs-success bg-hs-success/12 border-hs-success/25'
                    }`}>
                      <span>{decimal(hwStats.cpuTempC, 1)}</span>
                      <span className="text-[11px] font-normal">°C</span>
                    </span>
                  ) : (
                    <span className="text-hs-text-faint">{t('settings.statsSection.unavailable')}</span>
                  )}
                </div>
              </>
            )}

            {programs && (
              <>
                <div className="text-hs-text-faint">{t('settings.statsSection.displayPrograms')}</div>
                <div className="text-hs-text-secondary text-right truncate" title={programs}>{programs}</div>
              </>
            )}
            {hwStats.packagesCheckedAt && (
              <>
                <div className="text-hs-text-faint">{t('settings.statsSection.programsChecked')}</div>
                <div className="text-hs-text-secondary text-right tabular-nums">
                  {checkedAtText(new Date(hwStats.packagesCheckedAt))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <p className="text-xs text-hs-text-faint">
          {t('settings.statsSection.noHardwareStats')}
        </p>
      )}
    </section>
  );
}
