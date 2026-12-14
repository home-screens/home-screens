'use client';

import { Server } from 'lucide-react';
import { useTranslate } from '@/i18n';
import Button from '@/components/ui/Button';
import { formatUptime } from '@/lib/time-format';
import { SectionHeading } from './shared/SectionHeading';
import type { SystemStats } from '@/lib/system-stats-types';

/** The hub's own technical readings, behind the advanced options. The diagnostics download is `DiagnosticsCard`. */
export function ServerCard({
  stats,
  onRefresh,
}: {
  stats: SystemStats;
  onRefresh: () => void;
}) {
  const t = useTranslate('editor');
  return (
    <section>
      <SectionHeading
        icon={Server}
        title={t('settings.statsSection.serverTitle')}
        trailing={
          <Button variant="secondary" size="sm" onClick={onRefresh}>
            {t('common.refresh')}
          </Button>
        }
      />
      <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
        <div className="text-hs-text-faint">{t('settings.statsSection.hostname')}</div>
        <div className="text-hs-text-secondary font-mono">{stats.os.hostname}</div>
        <div className="text-hs-text-faint">{t('settings.statsSection.platform')}</div>
        <div className="text-hs-text-secondary">{stats.os.platform} / {stats.os.arch}</div>
        <div className="text-hs-text-faint">Node.js</div>
        <div className="text-hs-text-secondary font-mono">{stats.os.nodeVersion}</div>
        {stats.os.timeZoneData && (
          <>
            <div className="text-hs-text-faint">{t('settings.statsSection.timeZoneData')}</div>
            <div className="text-hs-text-secondary font-mono">{stats.os.timeZoneData}</div>
          </>
        )}
        <div className="text-hs-text-faint">{t('settings.statsSection.uptime')}</div>
        <div className="text-hs-text-secondary">{formatUptime(stats.os.uptime)}</div>
      </div>
    </section>
  );
}
