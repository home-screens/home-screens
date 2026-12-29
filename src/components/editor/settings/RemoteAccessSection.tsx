'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Check, CheckCircle2, CloudUpload, ExternalLink, Globe, Info, Minus, type LucideIcon } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import Notice from '@/components/ui/Notice';
import { SETTINGS_INPUT_SM_CLASS } from '@/components/ui/input-classes';
import Spinner, { LoadingLine } from '@/components/ui/Spinner';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { useHouseholdTimeFormat } from '@/hooks/useHouseholdTimeFormat';
import { useFormattingLocale, useTranslate, type TranslateFn } from '@/i18n';
import { buildDeleteConfirm } from '@/lib/delete-confirmations';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { HubUnreachableError, refusalSentence } from '@/lib/hub-request';
import { OUTSIDE_WRONG_TRIES, SIGN_IN_WINDOW_MS } from '@/lib/outside-sign-in';
import { REMOTE_MIN_PASSWORD_LENGTH } from '@/lib/remote-password';
import {
  addressWords, failureBelongsTo, minutesLeft, remoteAccessView,
  type NoticeAction, type RemoteAccessBody, type RemoteAccessStatus, type ViewNotice,
} from '@/lib/remote-access-view';
import { settingsHref, settingsPlaceText } from '@/lib/settings-route';
import { formatTimeOfDay, spokenHour } from '@/lib/timezone';
import { useEditorStore } from '@/stores/editor-store';
import { useConfirmStore } from '@/stores/confirm-store';
import { DeviceCodeButton } from '../DeviceCodeParts';
import { SettingsPanel, SettingsPanelPart, SettingsSectionHeading } from './shared/SettingsPanel';
import { AddressActions, AddressRows, HeroAddress, RightNow, TurnOnStepsPanel } from './RemoteAccessOnParts';
import { AwayNotice, BackupStoragePanel, HeroLead, HeroPlan, PlusHero, PlusIcon, type HeroTone } from './PlusPageParts';
import { plusTileShown } from './PlusBackupTile';
import { useAutoBackup } from './useAutoBackup';
import { useAwayBackups } from './useAwayBackups';
import { keepRemoteAccessStatus, useRemoteAccessStatus } from './useRemoteAccessStatus';

const PAGE = 'settings.remoteAccessPage';

/** How long the page holds its first draw for backup storage, which the hub asks the service about. */
const STORAGE_WAIT_MS = 2500;

type Busy = 'start' | 'cancel' | 'remove' | 'on' | 'off';

const NOTICE_ICONS: Record<ViewNotice['tone'], LucideIcon> = { warning: AlertTriangle, danger: AlertTriangle, info: Info };

/** Opens the website in a new tab that cannot reach back into this page. */
function openWebsite(url: string): void {
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** A button that leaves for the website, marked as one. */
function WebsiteButton({ url, label, testId }: { url: string; label: string; testId?: string }) {
  return (
    <Button variant="primary" onClick={() => openWebsite(url)} data-testid={testId} className="inline-flex items-center gap-1.5">
      {label}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </Button>
  );
}

/** One of the two lists of what does and does not work from outside. */
function OutsideList({ heading, icon: Icon, iconClass, rows }: {
  heading: string;
  icon: LucideIcon;
  iconClass: string;
  rows: Array<{ text: string; detail?: string }>;
}) {
  return (
    <div>
      <SettingsSectionHeading>{heading}</SettingsSectionHeading>
      <ul className="space-y-2">
        {rows.map((row) => (
          <li key={row.text} className="flex items-start gap-2 text-[13px] text-hs-text-body">
            <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconClass}`} aria-hidden="true" />
            <span>
              {row.text}
              {row.detail && <span className="block text-xs text-hs-text-faint">{row.detail}</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The box a grown-up types the password into once, on a hub that has a
 * password it never saw typed since it began noting whether a password is
 * fit for remote access. The hub looks at it and answers the page's status;
 * nothing is changed. `onPassed` hears a password that is fine.
 */
function PasswordCheck({ onPassed }: { onPassed: () => void }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const check = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const res = await editorFetch('/api/remote-access/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.password === 'string' && data.password !== 'unknown') {
        if (data.password === 'ok') onPassed();
        keepRemoteAccessStatus(data as RemoteAccessStatus);
      } else if (res.status === 429) setProblem(tCore('login.errors.tooManyTries', { count: Number(data.retryAfterMinutes) || 15 }));
      else setProblem(data.code === 'wrong_password' ? tCore('login.errors.wrongPassword') : t(`${PAGE}.passwordCheck.failed`));
    } catch (error) {
      if (!isSessionExpired(error)) setProblem(t(`${PAGE}.passwordCheck.failed`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-2.5" onSubmit={(e) => { e.preventDefault(); if (password && !busy) void check(); }} data-testid="remote-access-password-check">
      <label className="mb-1 block text-xs text-hs-text-muted" htmlFor="remote-access-password">{t(`${PAGE}.passwordCheck.label`)}</label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="remote-access-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setProblem(null); }}
          aria-invalid={problem !== null}
          aria-describedby={problem ? 'remote-access-password-problem' : undefined}
          className={`${SETTINGS_INPUT_SM_CLASS} max-w-64`}
        />
        <Button type="submit" variant="primary" size="sm" disabled={!password || busy}>{t(`${PAGE}.passwordCheck.button`)}</Button>
        {busy && <Spinner className="text-hs-text-muted" />}
      </div>
      {problem && <p id="remote-access-password-problem" className="mt-1.5 text-xs text-hs-danger" role="alert">{problem}</p>}
    </form>
  );
}

/**
 * Settings > Remote access, on a hub that offers it. The page links this
 * Home Screens to an account on the Home Screens website and says where that
 * stands; the account, the price, paying and choosing the address all happen
 * on the website and never here.
 *
 * What to show is decided by `remoteAccessView` from the status the hub
 * answers. The page asks the hub; the hub is the one that asks the service,
 * so the code the service is asked with and the hub's key never reach this
 * browser.
 */
export default function RemoteAccessSection() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const router = useRouter();
  const confirm = useConfirmStore((s) => s.confirm);
  const { status, loadFailed, actions } = useRemoteAccessStatus();
  const away = useAwayBackups();
  // What the account keeps is asked again whenever the page moves on: a renewal brings backup storage back by itself.
  const body = status ? remoteAccessView(status).body : null;
  const refreshAway = away.refresh;
  useEffect(() => { void refreshAway(); }, [body, refreshAway]);
  const backup = useAutoBackup();
  // Backup storage is asked of the service, which answers after the hub has.
  // The page waits a moment for it so the panel is there from the first
  // draw and nothing moves under the reader; a slow service is not waited on.
  const [waitedEnough, setWaitedEnough] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaitedEnough(true), STORAGE_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const storageStillComing = !waitedEnough && !!status?.linked && (!away.settled || (!backup.status && !backup.loadFailed));
  const locale = useFormattingLocale();
  const timezone = useEditorHouseholdTimezone();
  const timeFormat = useHouseholdTimeFormat(useEditorStore((s) => s.config?.settings?.timeFormat));
  const [busy, setBusy] = useState<Busy | null>(null);
  // What went wrong with the last press, and the state the page was in then:
  // once the page has moved on the words are about something that is over.
  const [failure, setFailure] = useState<{ words: string; during: RemoteAccessBody | null } | null>(null);
  // The password was typed on this page a moment ago and is fine: said once, while the page stays open.
  const [passwordPassed, setPasswordPassed] = useState(false);

  if (!status || storageStillComing) {
    return !status && loadFailed
      ? <Notice tone="danger" role="alert" testId="remote-access-load-failed">{t(`${PAGE}.loadFailed`)}</Notice>
      : <LoadingLine />;
  }

  const view = remoteAccessView(status);
  const words = {
    min: REMOTE_MIN_PASSWORD_LENGTH,
    switchName: t('settings.securityPage.ipAllowlist.restrictAccess.label'),
    place: settingsPlaceText(tCore, 'security'),
    // When signing in from outside starts again, on the household's clock.
    time: status.signInPausedUntil === null ? '' : formatTimeOfDay(new Date(status.signInPausedUntil), { timeFormat, locale, timezone }),
    // The hour that time is read out at, for a language whose words around it change with the hour.
    count: status.signInPausedUntil === null ? 0 : spokenHour(new Date(status.signInPausedUntil), { timeFormat, timezone }),
    tries: OUTSIDE_WRONG_TRIES,
    minutes: SIGN_IN_WINDOW_MS / 60_000,
    // The day an old helper stops, written out. It is a date with no time of day, so no clock moves it.
    day: status.linked?.helperStopsOn
      ? new Date(`${status.linked.helperStopsOn}T12:00:00Z`).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
      : '',
  };

  // A helper that came with the install is stopped, never removed.
  const helperWords = status.helper;

  function failureWords(error: unknown): string {
    if (error instanceof HubUnreachableError) return tCore('refusals.hubUnreachable');
    return refusalSentence(error, t) ?? tCore('refusals.failed');
  }

  async function run(kind: Busy, action: () => Promise<RemoteAccessStatus>): Promise<RemoteAccessStatus | null> {
    setBusy(kind);
    setFailure(null);
    try {
      return await action();
    } catch (error) {
      if (!isSessionExpired(error)) setFailure({ words: failureWords(error), during: failureBelongsTo(kind, view.body) });
      return null;
    } finally {
      setBusy(null);
    }
  }

  /**
   * Asks for a code. "Get remote access" also opens the website: the tab is
   * opened on the press itself, which a browser allows, and sent to the
   * website once the hub has the code to put in its address.
   */
  async function start(alsoOpenWebsite: boolean): Promise<void> {
    const tab = alsoOpenWebsite ? window.open('about:blank', '_blank') : null;
    const next = await run('start', actions.startLinking);
    if (!tab) return;
    if (next?.linking) {
      tab.opener = null;
      tab.location.replace(next.linking.linkUrl);
    } else {
      tab.close();
    }
  }

  async function remove(): Promise<void> {
    const sure = await confirm(buildDeleteConfirm({
      verb: 'remove',
      question: t(`${PAGE}.remove.confirmTitle`),
      consequence: `${t(`${PAGE}.remove.confirmDoes.${helperWords}`)} ${t(`${PAGE}.remove.backups`)} ${t(`${PAGE}.remove.confirmBody`)} ${t(`${PAGE}.remove.confirmSubscription`)}`,
    }, tCore));
    if (sure) await run('remove', actions.remove);
  }

  function noticeAction(action: NoticeAction, strong: boolean) {
    const variant = strong ? 'warning' : 'secondary';
    switch (action) {
      case 'setPassword':
        return (
          <Button variant={variant} size="sm" onClick={() => router.push(settingsHref({ kind: 'defaults', page: 'security' }))}>
            {t('settings.securityPage.setup.setPasswordButton')}
          </Button>
        );
      case 'changePassword':
        return (
          <Button variant={variant} size="sm" onClick={() => router.push(settingsHref({ kind: 'defaults', page: 'security' }, { highlight: 'security.changePassword' }))}>
            {t('settings.securityPage.actions.changePassword')}
          </Button>
        );
      case 'openSecurity':
        return (
          <Button variant={variant} size="sm" onClick={() => router.push(settingsHref({ kind: 'defaults', page: 'security' }, { highlight: 'security.advancedNetwork' }))}>
            {t(`${PAGE}.actions.openSecurity`)}
          </Button>
        );
      case 'openUpdates':
        return (
          <Button variant={variant} size="sm" onClick={() => router.push(settingsHref({ kind: 'defaults', page: 'system' }))}>
            {t(`${PAGE}.actions.openUpdates`)}
          </Button>
        );
      case 'checkPassword':
        // The notice holds the box itself.
        return undefined;
      case 'tryAgain':
        return (
          <Button variant={variant} size="sm" disabled={busy !== null} onClick={() => void run('on', actions.turnOn)} data-testid="remote-access-try-again">
            {t(`${PAGE}.actions.tryAgain`)}
          </Button>
        );
      case 'newCode':
        return (
          <Button variant={variant} size="sm" disabled={busy !== null} onClick={() => void start(false)} data-testid="remote-access-new-code">
            {t(`${PAGE}.actions.newCode`)}
          </Button>
        );
    }
  }

  const removeRow = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 border-t border-hs-border-subtle px-1 pt-3">
      <div className="min-w-[16rem] flex-1">
        <h2 className="text-[13px] font-medium text-hs-text-secondary">{t(`${PAGE}.remove.title`)}</h2>
        <p className="mt-0.5 text-xs text-hs-text-faint">{`${t(`${PAGE}.remove.body`)} ${t(`${PAGE}.remove.does.${helperWords}`)} ${t(`${PAGE}.remove.backups`)} ${t(`${PAGE}.remove.keeps`)}`}</p>
        {status.fromOutside && <FieldHint className="mt-1">{t(`${PAGE}.away.remove`)}</FieldHint>}
      </div>
      <Button size="sm" disabled={!view.canRemove || busy !== null} onClick={() => void remove()} data-testid="remote-access-remove">
        {busy === 'remove' ? t(`${PAGE}.remove.removing`) : t(`${PAGE}.remove.button`)}
      </Button>
    </div>
  );

  const linked = status.linked;
  // Whether it is still running is the service's to say, and it has to be reached to say it.
  const planActive = Boolean(linked?.reachable) && view.body !== 'ended' && view.body !== 'waiting';
  const withAddress = view.body === 'on' || view.body === 'off';
  const heroTone: HeroTone = view.body === 'ended' ? 'muted'
    : view.body !== 'intro' && (view.body === 'off' || view.lead.tone === 'warning') ? 'paused' : 'live';
  const renewButton = linked?.website
    ? <WebsiteButton url={linked.nextUrl ?? linked.website} label={t(`${PAGE}.ended.renew`)} testId="remote-access-renew" />
    : null;

  return (
    <section className="space-y-3" data-testid="remote-access-page" data-state={view.body}>
      {status.fromOutside && linked && <AwayNotice />}

      <PlusHero tone={heroTone}>
        <HeroPlan active={planActive} ended={view.body === 'ended'} website={linked?.website ?? null} />
        <HeroLead
          // An address turned off at home, or stopped with the subscription, is nothing broken, but in this card it is said in amber, so it is never mistaken for one that is open.
          tone={(view.body === 'off' || view.body === 'ended') && view.lead.tone === 'neutral' ? 'warning' : view.lead.tone}
          title={t(view.lead.titleKey, words)}
          detail={view.body === 'on' && linked ? <RightNow access={linked.access} t={t} /> : undefined}
          body={t(view.lead.bodyKey, words)}
          data-field-id="remoteAccess.status"
          data-testid="remote-access-lead"
        >
          {withAddress && linked?.address && (
            <HeroAddress address={linked.address} closed={view.body === 'off'} struck={view.body === 'off'}>
              {view.body === 'on' ? <AddressActions address={linked.address} t={t} tCore={tCore} /> : (
                <span className="flex items-center gap-2" data-field-id="remoteAccess.switch">
                  {busy === 'on' && <Spinner className="text-hs-text-muted" />}
                  <Button variant="primary" disabled={!view.canTurnOn || busy !== null} onClick={() => void run('on', actions.turnOn)} data-testid="remote-access-turn-on">
                    {t(`${PAGE}.ready.turnOn`)}
                  </Button>
                </span>
              )}
            </HeroAddress>
          )}
          {view.body === 'ended' && linked?.address && <HeroAddress address={linked.address} closed>{renewButton}</HeroAddress>}
        </HeroLead>

        {withAddress && linked && (
          <AddressRows
            linked={linked}
            view={view}
            t={t}
            tCore={tCore}
            busy={busy !== null}
            fromOutside={status.fromOutside}
            pausedHint={status.signInPausedUntil === null ? null : t(`${PAGE}.rows.signInPaused`, words)}
            blockedHint={view.canTurnOn ? null : t(`${PAGE}.switch.blocked`)}
            onSwitch={(on) => void run(on ? 'on' : 'off', on ? actions.turnOn : actions.turnOff)}
          />
        )}

        {view.body === 'ended' && linked && (
          <div className="mt-3 max-w-[62ch] space-y-2 text-[13px] leading-relaxed text-hs-text-muted">
            <div>
              <h2 className="font-medium text-hs-text-primary">{t(`${PAGE}.ended.title`)}</h2>
              <p>{t(`${PAGE}.ended.body`)}</p>
            </div>
            {away.overview?.on && <p data-testid="remote-access-ended-backups">{t(`${PAGE}.ended.backups`)}</p>}
            <p>{t(`${PAGE}.ended.renewBody`)}</p>
            {!linked.address && renewButton}
          </div>
        )}

        {view.body === 'intro' && (
          <>
            <h2 className="mt-5 max-w-[22ch] text-2xl font-semibold leading-tight tracking-tight text-hs-text-primary">{t(`${PAGE}.intro.title`)}</h2>
            <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
              {([['remote', Globe], ['backups', CloudUpload]] as const).map(([key, Icon]) => (
                <li key={key} className="flex items-start gap-2.5 rounded-xl border border-hs-text-primary/10 bg-hs-body/30 p-3">
                  <PlusIcon icon={Icon} />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-hs-text-primary">{t(`${PAGE}.intro.gives.${key}Title`)}</span>
                    <span className="block text-xs text-hs-text-muted">{t(`${PAGE}.intro.gives.${key}Body`)}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={!view.canStart || busy !== null}
                onClick={() => void start(true)}
                data-testid="remote-access-get"
                className="inline-flex items-center gap-1.5"
              >
                {t(`${PAGE}.intro.get`)}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
              <Button disabled={!view.canStart || busy !== null} onClick={() => void start(false)} data-testid="remote-access-have-account">
                {t(`${PAGE}.intro.haveAccount`)}
              </Button>
              {busy === 'start' && <Spinner className="text-hs-text-muted" />}
            </div>
            <FieldHint className="mt-3 max-w-[70ch]">{t(`${PAGE}.intro.paidNote`)}</FieldHint>
            {status.fromOutside && <FieldHint className="mt-1.5">{t(`${PAGE}.homeOnly`)}</FieldHint>}
          </>
        )}
      </PlusHero>

      {view.notices.map((notice) => (
        <Notice
          key={notice.id}
          tone={notice.tone}
          icon={NOTICE_ICONS[notice.tone]}
          title={t(notice.titleKey, words)}
          action={notice.action ? noticeAction(notice.action, notice.actionStrong) : undefined}
          testId={`remote-access-notice-${notice.id}`}
        >
          {t(notice.bodyKey, words)}
          {notice.action === 'checkPassword' && <PasswordCheck onPassed={() => setPasswordPassed(true)} />}
        </Notice>
      ))}

      {passwordPassed && status.password === 'ok' && (
        <Notice tone="success" icon={CheckCircle2} role="status" testId="remote-access-password-passed">{t(`${PAGE}.passwordCheck.passed`)}</Notice>
      )}

      {failure && (failure.during === null || failure.during === view.body) && <Notice tone="danger" role="alert" testId="remote-access-failure">{failure.words}</Notice>}

      {/* What works from outside is about remote access, which a computer with no helper never has. */}
      {view.body === 'intro' && status.helper !== 'none' && (
        <div className="rounded-xl border border-hs-border bg-hs-panel p-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <OutsideList
              heading={t(`${PAGE}.intro.worksHeading`)}
              icon={Check}
              iconClass="text-hs-success"
              rows={[
                { text: t(`${PAGE}.intro.works.editor`) },
                { text: t(`${PAGE}.intro.works.remote`), detail: t(`${PAGE}.intro.works.remoteDetail`) },
                { text: t(`${PAGE}.intro.works.kids`) },
                { text: t(`${PAGE}.intro.works.pictures`) },
              ]}
            />
            <OutsideList
              heading={t(`${PAGE}.intro.staysHeading`)}
              icon={Minus}
              iconClass="text-hs-text-faint"
              rows={[
                { text: t(`${PAGE}.intro.stays.walls`), detail: t(`${PAGE}.intro.stays.wallsDetail`) },
                { text: t(`${PAGE}.intro.stays.kids`) },
                { text: t(`${PAGE}.intro.stays.big`) },
                { text: t(`${PAGE}.intro.stays.slow`), detail: t(`${PAGE}.intro.stays.slowDetail`) },
              ]}
            />
          </div>
          <FieldHint className="mt-4 border-t border-hs-border-subtle pt-3.5">
            <b className="font-semibold text-hs-text-muted">{t(`${PAGE}.intro.howLabel`)}</b> {t(`${PAGE}.intro.howBody`)}
          </FieldHint>
        </div>
      )}

      {view.body === 'waiting' && status.linked?.keyRefused && view.canTurnOff && (
        <SettingsPanel title={t(`${PAGE}.lead.keyRefused.keepClosed`)} description={t(`${PAGE}.lead.keyRefused.keepClosedHint`)}>
          <SettingsPanelPart>
            <div className="flex items-center gap-2">
              <Button size="sm" disabled={busy !== null} onClick={() => void run('off', actions.turnOff)} data-testid="remote-access-keep-closed">
                {t(`${PAGE}.lead.keyRefused.keepClosed`)}
              </Button>
              {busy === 'off' && <Spinner className="text-hs-text-muted" />}
            </div>
          </SettingsPanelPart>
        </SettingsPanel>
      )}

      {view.body === 'code' && status.linking && (
        <>
          <CodePanel
            linking={status.linking}
            helper={status.helper}
            t={t}
            tCore={tCore}
            cancelling={busy === 'cancel'}
            canCancel={!status.fromOutside && busy === null}
            onCancel={() => void run('cancel', actions.cancelLinking)}
          />
          <FieldHint>{t(`${PAGE}.homeOnly`)}</FieldHint>
        </>
      )}

      {view.body === 'chooseAddress' && status.linked && (
        <SettingsPanel title={t(`${PAGE}.chooseAddress.title`)} description={t(`${PAGE}.chooseAddress.body`)}>
          {status.linked.website && (
            <SettingsPanelPart>
              <WebsiteButton url={status.linked.nextUrl ?? status.linked.website} label={t(`${PAGE}.chooseAddress.button`)} testId="remote-access-choose-address" />
            </SettingsPanelPart>
          )}
        </SettingsPanel>
      )}

      {view.body === 'ready' && status.linked && (
        <SettingsPanel title={t(`${PAGE}.ready.title`)}>
          <SettingsPanelPart data-field-id="remoteAccess.switch">
            {status.linked.address && (
              <p className="font-mono text-sm text-hs-text-primary" data-testid="remote-access-address">{addressWords(status.linked.address)}</p>
            )}
            <FieldHint className="mt-1.5">{t(`${PAGE}.ready.notOpenYet`)} {t(`${PAGE}.ready.takes.${helperWords}`)}</FieldHint>
            <div className="mt-3 flex items-center gap-2">
              <Button variant="primary" disabled={!view.canTurnOn || busy !== null} onClick={() => void run('on', actions.turnOn)} data-testid="remote-access-turn-on">
                {t(`${PAGE}.ready.turnOn`)}
              </Button>
              {busy === 'on' && <Spinner className="text-hs-text-muted" />}
            </div>
            {status.fromOutside && <FieldHint className="mt-2">{t(`${PAGE}.away.turnOn`)}</FieldHint>}
          </SettingsPanelPart>
        </SettingsPanel>
      )}

      {(view.body === 'settingUp' || view.body === 'failed') && status.linked && (
        <TurnOnStepsPanel
          status={status}
          linked={status.linked}
          view={view}
          t={t}
          tCore={tCore}
          busy={busy !== null}
          onCancel={() => void run('off', actions.turnOff)}
        />
      )}

      {status.linked && plusTileShown(away) && <BackupStoragePanel away={away} backup={backup} />}

      {status.linked && removeRow}
    </section>
  );
}

/** The code, the way to the website and the wait: the page while a link is under way. */
function CodePanel({ linking, helper, t, tCore, cancelling, canCancel, onCancel }: {
  linking: NonNullable<RemoteAccessStatus['linking']>;
  helper: RemoteAccessStatus['helper'];
  t: TranslateFn;
  tCore: TranslateFn;
  cancelling: boolean;
  canCancel: boolean;
  onCancel: () => void;
}) {
  return (
    <SettingsPanel title={t(`${PAGE}.code.title`)} description={t(`${PAGE}.code.body`)} data-testid="remote-access-code-panel">
      <SettingsPanelPart>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <DeviceCodeButton
            code={linking.userCode}
            testId="remote-access-code"
            className="group flex flex-wrap items-baseline gap-x-3 gap-y-1 text-left"
            codeClassName="font-mono text-4xl font-semibold leading-none tracking-[0.12em] text-hs-text-primary"
            labelClassName="text-xs text-hs-text-faint group-hover:text-hs-text-muted"
          />
          <WebsiteButton url={linking.linkUrl} label={t(`${PAGE}.code.open`)} testId="remote-access-open-website" />
        </div>
        <FieldHint className="mt-3">
          {t(`${PAGE}.code.goodFor`, { count: minutesLeft(linking.secondsLeft) })}{' '}
          {t(`${PAGE}.code.appearsAs`, { name: linking.label })}
        </FieldHint>
      </SettingsPanelPart>
      <SettingsPanelPart>
        <p role="status" className="flex items-center gap-2 text-[13px] text-hs-text-body">
          <Spinner className="text-hs-accent" />
          {t(`${PAGE}.code.waiting`)}
        </p>
        <FieldHint className="mt-1.5">
          {t(`${PAGE}.code.check`, { name: linking.label })}
        </FieldHint>
        {helper !== 'none' && <FieldHint className="mt-1.5">{t(`${PAGE}.code.thenOpens.${helper}`)}</FieldHint>}
        <div className="mt-3">
          <Button size="sm" disabled={!canCancel} onClick={onCancel} data-testid="remote-access-cancel">
            {cancelling ? t(`${PAGE}.code.cancelling`) : tCore('actions.cancel')}
          </Button>
        </div>
      </SettingsPanelPart>
    </SettingsPanel>
  );
}
