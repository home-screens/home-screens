'use client';

import { useState, type HTMLAttributes, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { CloudUpload, ExternalLink, Lock, type LucideIcon } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import StatusDot, { type StatusTone } from '@/components/ui/StatusDot';
import StatusPill from '@/components/ui/StatusPill';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { formatBytes } from '@/lib/format-bytes';
import { settingsHref } from '@/lib/settings-route';
import { useEditorStore } from '@/stores/editor-store';
import { useWhen, type Backup } from './AutoBackupSection';
import { awaySendError, HomeOnlyHint, SeeCodeButton, TurnOnWindow } from './PlusBackupTile';
import { SettingsPanel, SettingsPanelPart } from './shared/SettingsPanel';
import type { AwayBackups } from './useAwayBackups';

const PAGE = 'settings.remoteAccessPage';
const P = 'settings.dataPage.plus';

/** The small mark that says a thing is part of the subscription. `flat` is the mark once the subscription has ended. */
function PlusMark({ className = '', flat = false }: { className?: string; flat?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-[5px] px-1.5 py-0.5 text-[10px] font-bold leading-none tracking-[0.1em] ${flat ? 'border border-hs-border-strong bg-hs-card text-hs-text-muted' : 'plus-mark text-white'} ${className}`}
      aria-hidden
    >
      PLUS
    </span>
  );
}

/** The small square an icon sits in, on the Plus page's cards. */
export function PlusIcon({ icon: Icon, dimmed = false }: { icon: LucideIcon; dimmed?: boolean }) {
  return (
    <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border ${dimmed ? 'border-hs-border-strong bg-hs-card text-hs-text-muted' : 'border-hs-accent/25 bg-hs-accent/15 text-hs-accent-hover'}`}>
      <Icon className="h-4 w-4" aria-hidden />
    </span>
  );
}

/** How remote access stands, as the look of the page's top card (see `.plus-hero` in `globals.css`). */
export type HeroTone = 'live' | 'paused' | 'muted';

/**
 * The card the Plus page opens with. It holds the subscription, how remote
 * access stands and, once there is one, the family's address and everything
 * done with it.
 */
export function PlusHero({ tone, children }: { tone: HeroTone; children: ReactNode }) {
  return (
    <div className="plus-hero relative overflow-hidden rounded-2xl border px-5 pt-4 pb-5" data-tone={tone} data-testid="plus-hero">
      <div className="relative">{children}</div>
    </div>
  );
}

/** The top line of the card: the mark and, while the service says the subscription runs, that it does. */
export function HeroPlan({ active, ended, website }: { active: boolean; ended: boolean; website: string | null }) {
  const t = useTranslate('editor');
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5" data-testid={active ? 'plus-plan' : undefined}>
      <PlusMark flat={ended} className="px-2 py-1 text-[11px]" />
      {active && <p className="min-w-[10rem] flex-1 text-xs text-hs-text-secondary">{t(`${PAGE}.plan.active`)}</p>}
      {active && website && (
        <a href={website} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs text-hs-accent-hover hover:underline" data-testid="remote-access-manage">
          {t(`${PAGE}.plan.manage`)}
          <ExternalLink className="h-3 w-3" aria-hidden />
        </a>
      )}
    </div>
  );
}

type LeadTone = Exclude<StatusTone, 'danger'>;

const LEAD_INK: Record<LeadTone, string> = {
  success: 'text-hs-success',
  warning: 'text-hs-warning-ink',
  info: 'text-hs-accent-hover',
  neutral: 'text-hs-text-muted',
};

/**
 * How remote access stands, inside the card: a dot and a few words in the
 * standing's colour, then whatever the state shows large (the address), then
 * one plain line saying what the standing means for the family.
 */
export function HeroLead({ tone, title, detail, body, children, ...rest }: Omit<HTMLAttributes<HTMLDivElement>, 'title'> & {
  tone: LeadTone;
  title: ReactNode;
  /** Said beside the title in plain ink, such as since when the line has been up. */
  detail?: ReactNode;
  body?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="mt-5" data-lead={tone} {...rest}>
      <div className={`flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] font-medium ${LEAD_INK[tone]}`}>
        <StatusDot tone={tone} pulse={tone === 'success'} />
        <span>{title}</span>
        {detail}
      </div>
      {children}
      {body && <p className="mt-1.5 max-w-[62ch] text-[13px] text-hs-text-muted">{body}</p>}
    </div>
  );
}

/** The rows under the address, split by thin lines. */
export function HeroRows({ children }: { children: ReactNode }) {
  return <div className="mt-4 border-t border-hs-text-primary/10 [&>*+*]:border-t [&>*+*]:border-hs-text-primary/10 [&>*]:py-2.5 [&>*:last-child]:pb-0">{children}</div>;
}

/** Said once at the top for somebody reading the page from outside the home, who can change nothing on it. */
export function AwayNotice() {
  const t = useTranslate('editor');
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-hs-border-strong bg-hs-panel px-3.5 py-2.5" data-testid="remote-access-away">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-hs-text-muted" aria-hidden />
      <div>
        <p className="text-[13px] font-medium text-hs-text-primary">{t(`${PAGE}.away.title`)}</p>
        <p className="text-xs text-hs-text-secondary">{t(`${PAGE}.away.body`)}</p>
      </div>
    </div>
  );
}

/**
 * Backup storage on the Plus page: how it stands and a way to Backups &
 * data, where every other backup choice is made. Turning on works from here
 * too, through the same window. The page asks for `backup` itself, so it
 * can wait for it and draw this panel with everything else.
 */
export function BackupStoragePanel({ away, backup }: { away: AwayBackups; backup: Backup }) {
  const t = useTranslate('editor');
  const place = useTranslate('core')('settingsPages.data');
  const locale = useFormattingLocale();
  const router = useRouter();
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

  const kept = o.on ? o.kept : null;
  const usedWords = kept ? formatBytes(kept.used, locale) : '';
  // The amount used is drawn large wherever the language puts it in the sentence.
  const usedLine = kept ? t(`${PAGE}.storage.used`, { used: usedWords, limit: formatBytes(kept.limit, locale) }) : '';
  const usedAt = usedLine.indexOf(usedWords);
  // "It is sent with the next backup" is not so once sending has stopped.
  const lastSentShown = !ended || sendError || status.away.lastOkAt;

  return (
    <SettingsPanel
      title={<span className="flex items-center gap-2.5"><PlusIcon icon={CloudUpload} dimmed={ended} />{t(`${PAGE}.storage.title`)}</span>}
      badge={<span className="ml-auto"><StatusPill tone={!o.on ? 'neutral' : ended || sendError ? 'warning' : 'success'}>{t(`${PAGE}.storage.${stands}`)}</StatusPill></span>}
      description={<span className="mt-1.5 block">{t(`${PAGE}.storage.${stands}Body`)}</span>}
      data-testid="plus-storage"
      data-field-id="remoteAccess.backupStorage"
    >
      {o.on && (
        <SettingsPanelPart className="grid items-center gap-x-8 gap-y-3 md:grid-cols-2">
          <dl className="text-[13px] [&>div+div]:border-t [&>div+div]:border-hs-border-subtle">
            {lastSentShown && (
              <div className="flex justify-between gap-4 py-2">
                <dt className="whitespace-nowrap text-hs-text-muted">{t(`${PAGE}.storage.lastSent`)}</dt>
                <dd className={`text-right ${sendError ? 'text-hs-warning-ink' : 'text-hs-text-body'}`}>
                  {sendError
                    ? t(`${P}.tile.errors.${sendError}`)
                    : status.away.lastOkAt
                      ? <span className="inline-block first-letter:uppercase">{when.past(status.away.lastOkAt)}</span>
                      : t(`${PAGE}.storage.notYet`)}
                </dd>
              </div>
            )}
            {kept && (
              <div className="flex justify-between gap-4 py-2">
                <dt className="whitespace-nowrap text-hs-text-muted">{t(`${PAGE}.storage.kept`)}</dt>
                <dd className="text-right text-hs-text-body">{t(`${PAGE}.storage.keptValue`, { count: kept.backups.length })}</dd>
              </div>
            )}
          </dl>
          {kept && (
            <div data-testid="plus-storage-space">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs text-hs-text-muted">
                <p>
                  {usedAt < 0 ? usedLine : (
                    <>
                      {usedLine.slice(0, usedAt)}
                      <b className="text-lg font-semibold tracking-tight text-hs-text-primary">{usedWords}</b>
                      {usedLine.slice(usedAt + usedWords.length)}
                    </>
                  )}
                </p>
                <p>{t(`${PAGE}.storage.free`, { free: formatBytes(Math.max(0, kept.limit - kept.used), locale) })}</p>
              </div>
              <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-hs-border-strong" aria-hidden>
                <span className={`block h-full rounded-full bg-gradient-to-r from-hs-accent to-hs-plus ${kept.used > 0 ? 'min-w-2' : ''}`} style={{ width: `${Math.min(100, (kept.used / Math.max(1, kept.limit)) * 100)}%` }} />
              </span>
            </div>
          )}
        </SettingsPanelPart>
      )}
      <SettingsPanelPart>
        {!o.on && !scheduleOn && !ended && <FieldHint className="mb-2.5">{t(`${PAGE}.storage.needsSchedule`, { place })}</FieldHint>}
        <div className="flex flex-wrap items-center gap-2">
          {canTurnOn
            ? <Button variant="primary" onClick={() => setTurningOn(true)} disabled={o.fromOutside} data-testid="plus-storage-turn-on">{t(`${P}.tile.turnOn`)}</Button>
            : <Button size="sm" onClick={openData} data-testid="plus-storage-open">{t(`${PAGE}.storage.open`, { place })}</Button>}
          {o.on && o.hasRecoveryCode && <SeeCodeButton asButton disabled={o.fromOutside} />}
        </div>
        {/* The recovery code's lock is drawn on its button, and the page says why once, at its top. */}
        {o.fromOutside && canTurnOn && <HomeOnlyHint />}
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
