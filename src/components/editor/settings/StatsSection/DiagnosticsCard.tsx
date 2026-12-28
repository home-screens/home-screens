'use client';

import { LifeBuoy } from 'lucide-react';
import { useTranslate } from '@/i18n';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import { SectionHeading } from './shared/SectionHeading';
import { SendToSupport } from './SendToSupport';

/** Where a notice elsewhere on the page sends someone for the diagnostics download. */
export const DIAGNOSTICS_CARD_ID = 'stats-diagnostics';

/**
 * The diagnostics download, for everyone: a parent asked for it by whoever is
 * helping them must find it without turning on the advanced options. The
 * technical readings stay behind that switch, in `ServerCard`.
 */
export function DiagnosticsCard({
  bundleState,
  bundleError,
  onGenerateBundle,
}: {
  bundleState: 'idle' | 'generating' | 'error';
  bundleError: string | null;
  onGenerateBundle: () => void;
}) {
  const t = useTranslate('editor');
  return (
    <section id={DIAGNOSTICS_CARD_ID} data-testid="stats-diagnostics" data-field-id="stats.gettingHelp">
      <SectionHeading
        icon={LifeBuoy}
        title={t('settings.statsSection.helpTitle')}
        trailing={
          <Button
            variant="secondary"
            size="sm"
            onClick={onGenerateBundle}
            disabled={bundleState === 'generating'}
          >
            {bundleState === 'generating' ? t('settings.statsSection.generatingBundle') : t('settings.statsSection.diagnosticsBundle')}
          </Button>
        }
      />
      <FieldHint>{t('settings.statsSection.bundleDescription')}</FieldHint>
      {bundleState === 'error' && bundleError && (
        <p className="text-xs text-hs-danger mt-2">
          {t('settings.statsSection.bundleFailed', { error: bundleError })}
        </p>
      )}
      <SendToSupport />
    </section>
  );
}
