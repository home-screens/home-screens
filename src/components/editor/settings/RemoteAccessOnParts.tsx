'use client';

import { useId, useMemo, type ReactNode } from 'react';
import clsx from 'clsx';
import { AlertTriangle, Check, Circle, Copy, ExternalLink, Lock } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import Spinner from '@/components/ui/Spinner';
import { Switch } from '@/components/ui/Toggle';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { useCopyFlash } from '@/hooks/useCopyFlash';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { useFormattingLocale, type TranslateFn } from '@/i18n';
import { addressWords, turnOnSteps, type RemoteAccessStatus, type RemoteAccessView } from '@/lib/remote-access-view';
import { formatDateInTZ, formatTimeInTZ, isoDateInTZ } from '@/lib/timezone';
import { useEditorStore } from '@/stores/editor-store';
import { HeroRows } from './PlusPageParts';
import { SettingsPanel, SettingsPanelPart } from './shared/SettingsPanel';

const PAGE = 'settings.remoteAccessPage';
/** The day words the Backups page already has: "today at 3:00 AM", "Sunday at 3:00 AM". */
const WHEN = 'settings.dataPage.autoBackup.when';

type Linked = NonNullable<RemoteAccessStatus['linked']>;

/** A past moment on the household's clock, in the words a person would say it. */
function useWhen(t: TranslateFn): (at: number) => string {
  const locale = useFormattingLocale();
  const timezone = useEditorHouseholdTimezone();
  const timeFormat = useHouseholdTimeFormat(useEditorStore((s) => s.config?.settings?.timeFormat));
  return useMemo(() => (at: number) => {
    const moment = new Date(at);
    const time = formatTimeInTZ(moment, { timezone, locale, hour12: timeFormat === '12h' });
    const day = isoDateInTZ(moment, timezone);
    const gap = Math.round((Date.parse(`${isoDateInTZ(new Date(), timezone)}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000);
    if (gap === 0) return t(`${WHEN}.today`, { time });
    if (gap === 1) return t(`${WHEN}.yesterday`, { time });
    return t(`${WHEN}.day`, {
      day: formatDateInTZ(moment, timezone, gap > 1 && gap < 7 ? { weekday: 'long' } : { month: 'short', day: 'numeric' }, locale),
      time,
    });
  }, [t, locale, timezone, timeFormat]);
}

/** The steps of turning on, with the one being worked on and the one that failed marked. */
export function TurnOnStepsPanel({ status, linked, view, t, tCore, busy, onCancel }: {
  status: RemoteAccessStatus;
  linked: Linked;
  view: RemoteAccessView;
  t: TranslateFn;
  tCore: TranslateFn;
  busy: boolean;
  onCancel: () => void;
}) {
  const steps = turnOnSteps(status.helper, linked.access);
  return (
    <SettingsPanel title={t(`${PAGE}.steps.title`)} data-testid="remote-access-steps">
      <SettingsPanelPart data-field-id="remoteAccess.switch">
        <ol className="space-y-2.5">
          {steps.map((step) => (
            <li key={step.id} className="flex items-start gap-2.5 text-[13px]" data-testid={`remote-access-step-${step.id}`} data-step-state={step.state}>
              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                {step.state === 'done' && <Check className="h-4 w-4 text-hs-success" aria-hidden="true" />}
                {step.state === 'doing' && <Spinner className="text-hs-accent" />}
                {step.state === 'failed' && <AlertTriangle className="h-4 w-4 text-hs-warning" aria-hidden="true" />}
                {step.state === 'waiting' && <Circle className="h-2.5 w-2.5 text-hs-text-faint" aria-hidden="true" />}
              </span>
              <span className={step.state === 'waiting' ? 'text-hs-text-faint' : 'text-hs-text-body'}>
                {t(`${PAGE}.steps.${step.id}.${step.state === 'done' ? 'done' : 'name'}`)}
                {step.id === 'setUp' && linked.address && (
                  <span className="block font-mono text-xs text-hs-text-faint">{addressWords(linked.address)}</span>
                )}
                {step.id === 'fetch' && step.state !== 'done' && (
                  <span className="block text-xs text-hs-text-faint">{t(`${PAGE}.steps.fetch.detail`)}</span>
                )}
                {step.id === 'try' && step.state === 'doing' && (
                  <span className="block text-xs text-hs-text-faint">{t(`${PAGE}.steps.try.detail`)}</span>
                )}
              </span>
            </li>
          ))}
        </ol>
        {linked.access.retrying && (
          <FieldHint className="mt-2.5" data-testid="remote-access-retrying">{t(`${PAGE}.steps.retrying`)}</FieldHint>
        )}
        <div className="mt-3">
          <Button size="sm" disabled={!view.canTurnOff || busy} onClick={onCancel} data-testid="remote-access-cancel-turn-on">
            {tCore('actions.cancel')}
          </Button>
        </div>
        {status.fromOutside && <FieldHint className="mt-2">{t(`${PAGE}.away.cancel`)}</FieldHint>}
      </SettingsPanelPart>
    </SettingsPanel>
  );
}

function CopyButton({ text, t, tCore, testId, lead = false }: { text: string; t: TranslateFn; tCore: TranslateFn; testId: string; /** The page's first button. */ lead?: boolean }) {
  const { copied, copy } = useCopyFlash();
  return (
    <Button size={lead ? 'md' : 'sm'} variant={lead ? 'primary' : 'secondary'} onClick={() => void copy(text)} data-testid={testId} className="inline-flex items-center gap-1.5">
      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
      {copied ? tCore('status.copied') : t(`${PAGE}.address.copy`)}
    </Button>
  );
}

/**
 * The family's address, drawn large in the page's top card with what can be
 * done with it on its right. `closed` greys an address that is not open, and
 * `struck` also crosses it out, for one that somebody turned off.
 */
export function HeroAddress({ address, closed = false, struck = false, children }: { address: string; closed?: boolean; struck?: boolean; children?: ReactNode }) {
  const words = addressWords(address);
  const dot = words.indexOf('.');
  return (
    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <p
        className={clsx(
          'break-all text-[21px] font-semibold leading-tight tracking-tight sm:text-[26px]',
          closed ? 'text-hs-text-muted' : 'text-hs-text-primary',
          struck && 'line-through decoration-hs-warning/60 decoration-[1.5px]',
        )}
        data-testid="remote-access-address"
      >
        {dot > 0 ? <>{words.slice(0, dot)}<span className="font-medium text-hs-text-muted">{words.slice(dot)}</span></> : words}
      </p>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  );
}

/** Copy and Open, beside an address that is open. */
export function AddressActions({ address, t, tCore }: { address: string; t: TranslateFn; tCore: TranslateFn }) {
  return (
    <>
      <CopyButton lead t={t} text={address} tCore={tCore} testId="remote-access-copy-address" />
      <Button onClick={() => window.open(address, '_blank', 'noopener,noreferrer')} data-testid="remote-access-open-address" className="inline-flex items-center gap-1.5">
        {t(`${PAGE}.address.open`)}
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </>
  );
}

/** How the line is doing right now, said beside "Remote access is on". */
export function RightNow({ access, t }: { access: Linked['access']; t: TranslateFn }) {
  const when = useWhen(t);
  const words = access.link === 'connected'
    ? t(`${PAGE}.rows.connected`, { when: when(access.linkSince) })
    : access.lastConnectedAt !== null
      ? t(`${PAGE}.rows.tryingAgain`, { when: when(access.lastConnectedAt) })
      : t(`${PAGE}.rows.connecting`);
  return (
    <span className="text-xs font-normal text-hs-text-muted before:mr-2 before:content-['·']" data-testid="remote-access-right-now" data-link={access.link}>
      {words}
    </span>
  );
}

/**
 * Under the address in the page's top card. While the address is open: the
 * family remote's address, when it was last opened from outside, how what
 * travels is protected, and the switch that closes it for a while. While it is
 * off: what turning it on again does, or why that cannot be done.
 */
export function AddressRows({ linked, view, t, tCore, busy, fromOutside, pausedHint, blockedHint, onSwitch }: {
  linked: Linked;
  view: RemoteAccessView;
  t: TranslateFn;
  tCore: TranslateFn;
  busy: boolean;
  /** Somebody outside the home can read the page and change nothing; the page says why at its top. */
  fromOutside: boolean;
  /** Said while signing in from outside is paused. */
  pausedHint: string | null;
  /** Why remote access cannot be turned on, when something is in the way. */
  blockedHint: string | null;
  onSwitch: (on: boolean) => void;
}) {
  const when = useWhen(t);
  const locale = useFormattingLocale();
  const hintId = useId();
  const { access } = linked;
  const on = view.body === 'on';
  const address = linked.address;
  const words = address ? addressWords(address) : '';

  // The day words are written to sit inside a sentence; here they start a line.
  const startOfLine = (words: string) => words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);
  const label = 'text-[13px] font-medium text-hs-text-primary';
  const lastOpened = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-0.5 text-[13px]">
      <span className={label}>{t(`${PAGE}.rows.lastOpenedLabel`)}</span>
      <span className="text-hs-text-body" data-testid="remote-access-last-opened">
        {access.lastOpenedAt !== null ? startOfLine(when(access.lastOpenedAt)) : t(`${PAGE}.rows.notOpenedYet`)}
      </span>
    </div>
  );
  const locked = (
    <span className="inline-flex items-center gap-1.5">
      <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
      {t(`${PAGE}.away.locked`)}
    </span>
  );

  if (!on) {
    return (
      <>
        <FieldHint className="mt-1.5 max-w-[62ch]" data-testid="remote-access-switch-hint">
          {fromOutside ? locked : blockedHint ?? t(`${PAGE}.switch.off`, { address: words })}
        </FieldHint>
        {access.lastOpenedAt !== null && <HeroRows>{lastOpened}</HeroRows>}
      </>
    );
  }

  return (
    <>
      {pausedHint && <p className="mt-1 text-xs text-hs-text-faint" data-testid="remote-access-sign-in-paused">{pausedHint}</p>}
      <HeroRows>
        {address && (
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px]">
                <span className={label}>{t(`${PAGE}.address.remoteLabel`)}</span>{' '}
                <span className="break-all font-mono text-xs text-hs-text-secondary" data-testid="remote-access-remote-address">{words}/remote</span>
              </p>
              <FieldHint>{t(`${PAGE}.address.sameEverywhere`)}</FieldHint>
            </div>
            <CopyButton t={t} text={`${address.replace(/\/+$/, '')}/remote`} tCore={tCore} testId="remote-access-copy-remote" />
          </div>
        )}
        {lastOpened}
        <div data-testid="remote-access-private">
          <p className={label}>{t(`${PAGE}.rows.privateLabel`)}</p>
          <FieldHint className="max-w-[62ch]">{t(`${PAGE}.rows.privateBody`)}</FieldHint>
        </div>
        <div className="flex items-center justify-between gap-3" data-field-id="remoteAccess.switch">
          <div className="min-w-0">
            <label htmlFor="remote-access-switch" className={label}>{t(`${PAGE}.switch.label`)}</label>
            <FieldHint id={hintId} data-testid="remote-access-switch-hint">{fromOutside ? locked : t(`${PAGE}.switch.on`)}</FieldHint>
          </div>
          <Switch id="remote-access-switch" checked disabled={busy || !view.canTurnOff} onChange={onSwitch} describedBy={hintId} />
        </div>
      </HeroRows>
    </>
  );
}
