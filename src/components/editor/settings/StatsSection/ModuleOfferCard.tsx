'use client';

import { useTranslate } from '@/i18n';
import Notice from '@/components/ui/Notice';
import { resolveModuleLabel } from '@/lib/module-registry';
import type { ModuleType } from '@/types/config';
import type { SystemStats } from '@/lib/system-stats-types';

/**
 * What the hub's modules file turns off. Drawn only while a file is in force
 * or could not be read, so a hub without one sees nothing new here.
 */
export function ModuleOfferCard({ stats }: { stats: SystemStats }) {
  const t = useTranslate('editor');
  const offer = stats.app.moduleOffer;
  if (!offer) return null;
  const place = t(offer.from === 'operator' ? 'settings.statsSection.moduleOffer.fromOperator' : 'settings.statsSection.moduleOffer.fromData');
  const rows: Array<[string, string]> = [
    [t('settings.statsSection.moduleOffer.limitedBy'), place],
    [t('settings.statsSection.moduleOffer.modulesOff'), offer.modulesOff.map((type) => resolveModuleLabel(type as ModuleType, t)).join(', ')],
    [t('settings.statsSection.moduleOffer.servicesOff'), offer.sourcesOff.join(', ')],
    [t('settings.statsSection.moduleOffer.unknown'), offer.unknown.join(', ')],
  ];
  return (
    <div className="mt-4" data-testid="module-offer-card">
      <div className="mb-1.5 text-[11px] text-hs-text-faint">{t('settings.statsSection.moduleOffer.heading')}</div>
      {offer.error ? (
        <>
          <Notice tone="warning">{t('settings.statsSection.moduleOffer.unreadable')}</Notice>
          {/* The reader's own words, for whoever wrote the file. */}
          <div className="mt-1 text-[11px] text-hs-text-faint">{offer.error}</div>
        </>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          {rows.filter(([, value]) => value).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-hs-text-faint">{label}</dt>
              <dd className="text-hs-text-muted">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
