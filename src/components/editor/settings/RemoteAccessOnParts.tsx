'use client';

import { useMemo } from 'react';
import { AlertTriangle, Check, Circle, ExternalLink } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import Spinner from '@/components/ui/Spinner';
import Toggle from '@/components/ui/Toggle';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { useCopyFlash } from '@/hooks/useCopyFlash';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { useFormattingLocale, type TranslateFn } from '@/i18n';
import { addressWords, turnOnSteps, type RemoteAccessStatus, type RemoteAccessView } from '@/lib/remote-access-view';
import { formatDateInTZ, formatTimeInTZ, isoDateInTZ } from '@/lib/timezone';
import { useEditorStore } from '@/stores/editor-store';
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
        {status.fromOutside && <FieldHint className="mt-2">{t('refusals.remoteAccess.homeOnly')}</FieldHint>}
      </SettingsPanelPart>
    </SettingsPanel>
  );
}

function CopyButton({ text, t, tCore, testId }: { text: string; t: TranslateFn; tCore: TranslateFn; testId: string }) {
  const { copied, copy } = useCopyFlash();
  return (
    <Button size="sm" onClick={() => void copy(text)} data-testid={testId}>
      {copied ? tCore('status.copied') : t(`${PAGE}.address.copy`)}
    </Button>
  );
}

/**
 * The page once the address has been open: the address itself, how the line
 * is doing right now, and the switch that closes it for a while.
 */
export function AddressPanel({ linked, view, t, tCore, busy, homeOnlyHint, pausedHint, blockedHint, onSwitch }: {
  linked: Linked;
  view: RemoteAccessView;
  t: TranslateFn;
  tCore: TranslateFn;
  busy: boolean;
  /** Said under the switch for somebody outside the home, who can read it and not change it. */
  homeOnlyHint: string | null;
  /** Said beside how the line is doing while signing in from outside is paused. */
  pausedHint: string | null;
  /** Why the switch cannot be turned on, when something is in the way. */
  blockedHint: string | null;
  onSwitch: (on: boolean) => void;
}) {
  const when = useWhen(t);
  const locale = useFormattingLocale();
  const { access } = linked;
  const on = view.body === 'on';
  const address = linked.address;
  const words = address ? addressWords(address) : '';

  // The day words are written to sit inside a sentence; here they start a line.
  const startOfLine = (words: string) => words.charAt(0).toLocaleUpperCase(locale) + words.slice(1);
  const rightNow = access.link === 'connected'
    ? t(`${PAGE}.rows.connected`, { when: when(access.linkSince) })
    : access.lastConnectedAt !== null
      ? t(`${PAGE}.rows.tryingAgain`, { when: when(access.lastConnectedAt) })
      : t(`${PAGE}.rows.connecting`);

  return (
    <SettingsPanel title={t(`${PAGE}.ready.title`)} data-testid="remote-access-address-panel">
      {address && (
        <SettingsPanelPart>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className={`font-mono text-sm ${on ? 'text-hs-text-primary' : 'text-hs-text-muted'}`} data-testid="remote-access-address">
              {words}
              {!on && <span className="ml-2 font-sans text-xs text-hs-text-faint">{t(`${PAGE}.ended.closed`)}</span>}
            </p>
            <div className="flex items-center gap-2">
              <CopyButton t={t} text={address} tCore={tCore} testId="remote-access-copy-address" />
              {on && (
                <Button size="sm" onClick={() => window.open(address, '_blank', 'noopener,noreferrer')} data-testid="remote-access-open-address" className="inline-flex items-center gap-1.5">
                  {t(`${PAGE}.address.open`)}
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] text-hs-text-body">
              <span className="text-hs-text-muted">{t(`${PAGE}.address.remoteLabel`)}</span>{' '}
              <span className="font-mono text-xs" data-testid="remote-access-remote-address">{words}/remote</span>
            </p>
            <CopyButton t={t} text={`${address.replace(/\/+$/, '')}/remote`} tCore={tCore} testId="remote-access-copy-remote" />
          </div>
          <FieldHint className="mt-2">{t(`${PAGE}.address.sameEverywhere`)}</FieldHint>
        </SettingsPanelPart>
      )}
      <SettingsPanelPart>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
          {on && (
            <>
              <dt className="text-hs-text-muted">{t(`${PAGE}.rows.rightNowLabel`)}</dt>
              <dd className="text-hs-text-body" data-testid="remote-access-right-now" data-link={access.link}>
                {rightNow}
                {pausedHint && <span className="block text-xs text-hs-text-faint" data-testid="remote-access-sign-in-paused">{pausedHint}</span>}
              </dd>
              <dt className="text-hs-text-muted">{t(`${PAGE}.rows.lastOpenedLabel`)}</dt>
              <dd className="text-hs-text-body" data-testid="remote-access-last-opened">
                {access.lastOpenedAt !== null ? startOfLine(when(access.lastOpenedAt)) : t(`${PAGE}.rows.notOpenedYet`)}
              </dd>
            </>
          )}
          <dt className="text-hs-text-muted">{t(`${PAGE}.rows.subscriptionLabel`)}</dt>
          <dd className="text-hs-text-body">
            {/* Whether it is still running is the service's to say, and it has to be reached to say it. */}
            <span data-testid="remote-access-subscription">{t(`${PAGE}.rows.${linked.reachable ? 'subscriptionActive' : 'subscriptionUnknown'}`)}</span>
            {linked.website && (
              <>
                {' · '}
                <a href={linked.website} target="_blank" rel="noopener noreferrer" className="text-hs-accent-hover underline-offset-2 hover:underline" data-testid="remote-access-manage">
                  {t(`${PAGE}.rows.manage`)}
                </a>
              </>
            )}
          </dd>
        </dl>
      </SettingsPanelPart>
      <SettingsPanelPart data-field-id="remoteAccess.switch">
        <Toggle
          id="remote-access-switch"
          label={t(`${PAGE}.switch.label`)}
          checked={on}
          disabled={busy || (on ? !view.canTurnOff : !view.canTurnOn)}
          onChange={onSwitch}
          description={homeOnlyHint ?? (on ? t(`${PAGE}.switch.on`) : blockedHint ?? t(`${PAGE}.switch.off`, { address: words }))}
          descriptionTestId="remote-access-switch-hint"
        />
      </SettingsPanelPart>
    </SettingsPanel>
  );
}
