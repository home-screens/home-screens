'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ExternalLink } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import StatusPill from '@/components/ui/StatusPill';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { formatBytes } from '@/lib/format-bytes';
import { settingsHref } from '@/lib/settings-route';
import { useEditorStore } from '@/stores/editor-store';
import { useWhen } from './AutoBackupSection';
import { awaySendError, HomeOnlyHint, SeeCodeButton, TurnOnWindow } from './PlusBackupTile';
import { SettingsPanel, SettingsPanelPart } from './shared/SettingsPanel';
import { useAutoBackup } from './useAutoBackup';
import type { AwayBackups } from './useAwayBackups';

const PAGE = 'settings.remoteAccessPage';
const P = 'settings.dataPage.plus';

/** The small mark that says a thing is part of the subscription. */
export function PlusMark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center rounded-[5px] bg-hs-accent px-1.5 py-0.5 text-[10px] font-bold leading-none tracking-[0.1em] text-white ${className}`} aria-hidden>
      PLUS
    </span>
  );
}

/** The subscription, said once at the top of the page. */
export function PlanStrip({ website }: { website: string | null }) {
  const t = useTranslate('editor');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-hs-accent/30 bg-hs-accent/10 px-4 py-3" data-testid="plus-plan">
      <PlusMark className="px-2 py-1 text-[11px]" />
      <p className="min-w-[10rem] flex-1 text-sm font-medium text-hs-text-primary">{t(`${PAGE}.plan.active`)}</p>
      {website && (
        <a href={website} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs text-hs-accent-hover hover:underline" data-testid="remote-access-manage">
          {t(`${PAGE}.plan.manage`)}
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}
    </div>
  );
}

/**
 * Backup storage on the Plus page: how it stands and a way to Backups &
 * data, where every other backup choice is made. Turning on works from here
 * too, through the same window.
 */
export function BackupStoragePanel({ away }: { away: AwayBackups }) {
  const t = useTranslate('editor');
  const place = useTranslate('core')('settingsPages.data');
  const locale = useFormattingLocale();
  const router = useRouter();
  const backup = useAutoBackup();
  const when = useWhen(backup.status?.today);
  const scheduleOn = useEditorStore((s) => s.config?.settings?.autoBackup?.enabled === true);
  const [turningOn, setTurningOn] = useState(false);
  const o = away.overview;
  const { status } = backup;
  if (!o || !status) return null;

  // With no schedule there is no tile to point at yet: the switch that makes one is where to look.
  const openData = () => router.push(settingsHref({ kind: 'defaults', page: 'data' }, { highlight: scheduleOn ? 'data.plusBackups' : 'data.autoBackupEnabled' }));
  const sendError = awaySendError(o, status.away);
  // Switched on and still not sending: the subscription ended, and "On" would
  // leave a family thinking they are covered. Switched off it is simply off:
  // renewing sends nothing until somebody turns it on.
  const ended = o.subscribed === false;
  const stands = !o.on ? 'off' : ended ? 'stopped' : 'on';
  const canTurnOn = !o.on && scheduleOn && !ended;

  return (
    <SettingsPanel
      title={t(`${PAGE}.storage.title`)}
      badge={<StatusPill tone={!o.on ? 'neutral' : ended || sendError ? 'warning' : 'success'} size="sm">{t(`${PAGE}.storage.${stands}`)}</StatusPill>}
      description={t(`${PAGE}.storage.${stands}Body`)}
      data-testid="plus-storage"
      data-field-id="remoteAccess.backupStorage"
    >
      {o.on && (
        <SettingsPanelPart>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            {/* "It is sent with the next backup" is not so once sending has stopped. */}
            {(!ended || sendError || status.away.lastOkAt) && (
              <>
                <dt className="text-hs-text-muted">{t(`${PAGE}.storage.lastSent`)}</dt>
                <dd className={sendError ? 'text-hs-warning-ink' : 'text-hs-text-body'}>
                  {sendError
                    ? t(`${P}.tile.errors.${sendError}`)
                    : status.away.lastOkAt
                      ? <span className="inline-block first-letter:uppercase">{when.past(status.away.lastOkAt)}</span>
                      : t(`${PAGE}.storage.notYet`)}
                </dd>
              </>
            )}
            {o.kept && (
              <>
                <dt className="text-hs-text-muted">{t(`${PAGE}.storage.space`)}</dt>
                <dd className="text-hs-text-body">
                  {t(`${PAGE}.storage.spaceValue`, { used: formatBytes(o.kept.used, locale), limit: formatBytes(o.kept.limit, locale), count: o.kept.backups.length })}
                  <span className="mt-1.5 block h-1 max-w-[220px] overflow-hidden rounded-full bg-hs-border-subtle" aria-hidden>
                    <span className="block h-full rounded-full bg-hs-accent" style={{ width: `${Math.min(100, Math.round((o.kept.used / Math.max(1, o.kept.limit)) * 100))}%` }} />
                  </span>
                </dd>
              </>
            )}
          </dl>
        </SettingsPanelPart>
      )}
      <SettingsPanelPart>
        {!o.on && !scheduleOn && !ended && <FieldHint className="mb-2.5">{t(`${PAGE}.storage.needsSchedule`, { place })}</FieldHint>}
        {canTurnOn
          ? <Button variant="primary" onClick={() => setTurningOn(true)} disabled={o.fromOutside} data-testid="plus-storage-turn-on">{t(`${P}.tile.turnOn`)}</Button>
          : <Button size="sm" onClick={openData} data-testid="plus-storage-open">{t(`${PAGE}.storage.open`, { place })}</Button>}
        {o.on && o.hasRecoveryCode && <SeeCodeButton className="mt-3" disabled={o.fromOutside} />}
        {o.fromOutside && (canTurnOn || (o.on && o.hasRecoveryCode)) && <HomeOnlyHint />}
      </SettingsPanelPart>
      {turningOn && (
        <TurnOnWindow
          away={away}
          needsPassword={!status.hasBackupPassword}
          editorPasswordSet={status.editorPasswordSet}
          savePassword={(backupPassword) => backup.saveSecrets({ backupPassword })}
          onClose={() => setTurningOn(false)}
        />
      )}
    </SettingsPanel>
  );
}
