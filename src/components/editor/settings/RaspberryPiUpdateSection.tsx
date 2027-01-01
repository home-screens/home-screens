'use client';

import { useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { Check } from 'lucide-react';
import { useFormattingLocale, useTranslate } from '@/i18n';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';
import StatusDot from '@/components/ui/StatusDot';
import SudoPasswordPrompt from '@/components/editor/SudoPasswordPrompt';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { formatBytes } from '@/lib/format-bytes';
import { minutesLeft, outcomeOf, unfinishedReason, 
  type SystemPackageUpdate, type SystemUpdateOutcome, type SystemUpdateRun, type UnfinishedReason,
} from '@/lib/system-update-rules';
import { formatDateInTZ } from '@/lib/timezone';
import type { RaspberryPiUpdate } from './useRaspberryPiUpdate';

const P = 'settings.systemPage.raspberryPi';
const LINK = 'text-hs-accent hover:text-hs-accent-hover underline underline-offset-2';

/** An update that changed nothing and has no way on of its own, and its sentence under `failed`. */
const FAILED_WORDS: Partial<Record<NonNullable<SystemUpdateOutcome>, string>> = {
  'restart-first': 'restartFirst',
  'own-setup': 'ownSetup',
  busy: 'busy',
  source: 'source',
  'broken-package': 'brokenPackage',
  failed: 'line',
};

const FINISH_WORDS: Record<NonNullable<UnfinishedReason>, string> = {
  space: 'space',
  'boot-space': 'bootSpace',
  'no-connection': 'noConnection',
  busy: 'busy',
  source: 'source',
  'restart-first': 'restartFirst',
  'needs-help': 'needsHelp',
};

interface Props {
  update: RaspberryPiUpdate;
  /** A newer Home Screens is on offer above: that one goes first. */
  homeScreensFirst: boolean;
  /** A Home Screens update is running. */
  disabled: boolean;
}

/** Settings > System & updates: bring the Raspberry Pi's own software up to date. */
export default function RaspberryPiUpdateSection({ update, homeScreensFirst, disabled }: Props) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const timezone = useEditorHouseholdTimezone();
  const [asking, setAsking] = useState(false);
  const [showList, setShowList] = useState(false);
  const { answer, active, checking, error, needsPasswordFor, send } = update;
  if (!answer?.supported) return null;

  const { run, check } = answer;
  const outcome = active ? null : outcomeOf(run);
  const moment = (iso: string) => formatDateInTZ(new Date(iso), timezone, { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }, locale);
  const unfinished = outcome === 'interrupted';
  // After a first failed start its own notice has the button; a second offer under it would be the same one.
  const waiting = !active && !unfinished && outcome !== 'went-back-once' && check?.checkedAt && check.count > 0 ? check : null;
  const again = (
    <Button variant="warning" size="sm" disabled={disabled} onClick={() => setAsking(true)}>{t(`${P}.tryAgain`)}</Button>
  );
  const dismiss = (
    <Button variant="secondary" size="sm" onClick={() => void send('dismiss')}>{tCore('actions.ok')}</Button>
  );

  return (
    <section data-field-id="system.raspberryPi">
      <SettingsSectionHeading
        trailing={!active && !unfinished && (
          <Button variant="secondary" size="sm" disabled={checking || disabled} onClick={() => void send('check')}>
            {checking ? t('settings.systemPage.version.checking') : t(`${P}.checkNow`)}
          </Button>
        )}
      >
        {t(`${P}.heading`)}
      </SettingsSectionHeading>
      {!active && <FieldHint>{t(`${P}.help`)}</FieldHint>}

      {active && <Progress update={update} />}

      {outcome === 'updated' && run && (
        <Notice tone="success" className="mt-3" testId="pi-update-outcome" title={t(`${P}.updated.title`)} action={dismiss}>
          {run.count > 0
            ? t(`${P}.updated.line`, { count: run.count, when: moment(run.finishedAt) })
            : t(`${P}.updated.lineFinished`, { when: moment(run.finishedAt) })}
        </Notice>
      )}
      {outcome === 'went-back-once' && (
        <Notice
          tone="warning"
          className="mt-3"
          testId="pi-update-outcome"
          title={t(`${P}.wentBack.title`)}
          action={(
            <div className="flex gap-2">
              {dismiss}
              <Button variant="warning" size="sm" disabled={disabled} onClick={() => setAsking(true)}>{t(`${P}.wentBack.tryOnce`)}</Button>
            </div>
          )}
        >
          {t(`${P}.wentBack.onceLine`)}
        </Notice>
      )}
      {outcome === 'went-back' && (
        <Notice tone="warning" className="mt-3" testId="pi-update-outcome" title={t(`${P}.wentBack.title`)} action={dismiss}>
          {t(`${P}.wentBack.line`)}
        </Notice>
      )}
      {unfinished && (
        <Notice
          tone="warning"
          className="mt-3"
          testId="pi-update-outcome"
          title={t(`${P}.interrupted.title`)}
          action={<Button variant="warning" size="sm" disabled={disabled} onClick={() => setAsking(true)}>{t(`${P}.interrupted.button`)}</Button>}
        >
          {run && <UnfinishedWords run={run} />}
        </Notice>
      )}
      {(outcome === 'no-space' || outcome === 'no-boot-space') && run && (
        <Notice tone="warning" className="mt-3" testId="pi-update-outcome" title={t(`${P}.noSpace.title`)} action={again}>
          {t(outcome === 'no-space' ? `${P}.noSpace.line` : `${P}.noSpace.bootLine`, {
            needed: formatBytes(run.needKb * 1024, locale),
            free: formatBytes(run.freeKb * 1024, locale),
          })}
        </Notice>
      )}
      {outcome === 'no-connection' && (
        <Notice tone="warning" className="mt-3" testId="pi-update-outcome" title={t(`${P}.noConnection.title`)} action={again}>
          {t(`${P}.noConnection.line`)}
        </Notice>
      )}
      {outcome && FAILED_WORDS[outcome] && (
        <Notice
          tone="warning"
          className="mt-3"
          testId="pi-update-outcome"
          title={t(`${P}.failed.title`)}
          action={outcome === 'failed' || outcome === 'busy' || outcome === 'source' ? again : dismiss}
        >
          {t(`${P}.failed.${FAILED_WORDS[outcome]}`)}
          {outcome === 'broken-package' && <DiagnosticsLink />}
        </Notice>
      )}

      {waiting && (
        <Notice
          tone="info"
          className="mt-3"
          testId="pi-update-ready"
          title={t(`${P}.ready.title`, { count: waiting.count })}
          action={(
            <Button variant="primary" size="sm" disabled={homeScreensFirst || disabled} onClick={() => setAsking(true)}>
              {t(`${P}.ready.button`)}
            </Button>
          )}
        >
          {homeScreensFirst ? t(`${P}.ready.homeScreensFirst`) : (
            <>
              <p>{waiting.bytes > 0 ? t(`${P}.ready.line`, { size: formatBytes(waiting.bytes, locale) }) : t(`${P}.ready.lineDownloaded`)}</p>
              <button type="button" className={clsx(LINK, 'mt-1.5')} aria-expanded={showList} onClick={() => setShowList(!showList)}>
                {t(showList ? `${P}.ready.hideList` : `${P}.ready.showList`)}
              </button>
            </>
          )}
        </Notice>
      )}
      {waiting && showList && !homeScreensFirst && <PackageList packages={waiting.packages} />}

      {!active && !unfinished && check?.checkedAt && check.count === 0 && !check.failedAt && (
        <p className="text-xs text-hs-success/80 mt-2 flex items-center gap-1.5">
          <StatusDot tone="success" size="sm" />
          {t(`${P}.upToDate`, { when: moment(check.checkedAt) })}
        </p>
      )}
      {!active && !unfinished && check?.failedAt && (
        <p data-testid="pi-update-check-failed" className="text-xs text-hs-text-secondary mt-2">
          {check.failedReason === 'busy' ? t(`${P}.checkBusy`)
            : check.failedReason === 'source' ? t(`${P}.checkSource`)
              : check.checkedAt ? t(`${P}.checkFailedSince`, { when: moment(check.checkedAt) }) : t(`${P}.checkFailed`)}
        </p>
      )}

      {error && <Notice tone="danger" role="alert" className="mt-3">{error}</Notice>}
      {needsPasswordFor && (
        <div className="mt-3">
          <SudoPasswordPrompt compact onGranted={() => void send(needsPasswordFor)} onCancel={update.cancelPassword} />
        </div>
      )}

      {asking && (
        <StartDialog
          lowPower={answer.lowPower}
          lastBackup={answer.lastBackupElsewhere ? formatDateInTZ(new Date(answer.lastBackupElsewhere), timezone, { month: 'long', day: 'numeric', year: 'numeric' }, locale) : null}
          onCancel={() => setAsking(false)}
          onStart={() => { setAsking(false); void send('start'); }}
        />
      )}
    </section>
  );
}

function DiagnosticsLink() {
  const t = useTranslate('editor');
  return (
    <>{' '}<Link href="/editor/settings?section=defaults&page=stats" className={LINK}>{t('settings.statsSection.ownScreen.diagnosticsLink')}</Link></>
  );
}

/** What an interrupted update needs: a press of the button, or something out of the way first. */
function UnfinishedWords({ run }: { run: SystemUpdateRun }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const reason = unfinishedReason(run);
  if (!reason) return t(`${P}.interrupted.line`);
  return (
    <>
      {t(`${P}.finish.${FINISH_WORDS[reason]}`, { needed: formatBytes(run.needKb * 1024, locale), free: formatBytes(run.freeKb * 1024, locale) })}
      {reason === 'needs-help' && <DiagnosticsLink />}
    </>
  );
}

function PackageList({ packages }: { packages: SystemPackageUpdate[] }) {
  const t = useTranslate('editor');
  return (
    <ul data-testid="pi-update-list" className="mt-2.5 max-h-44 overflow-y-auto rounded-md border border-hs-border bg-hs-input text-xs divide-y divide-hs-border">
      {packages.map((p) => (
        <li key={p.name} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 px-3 py-1.5 text-hs-text-muted">
          <span className="truncate font-medium text-hs-text-primary" title={p.name}>{p.name}</span>
          <span className="truncate font-mono text-[11px]" title={p.from ? `${p.from} → ${p.to}` : p.to}>
            {p.from ? `${p.from} → ${p.to}` : t(`${P}.ready.newProgram`)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const STEPS = ['copy', 'download', 'install', 'restart', 'check'] as const;

/** Which step is under way, its words, and how far along the whole update is. */
function progressOf(run: SystemUpdateRun | null): { step: number; words: string; percent: number } {
  switch (run?.stage) {
    case 'repair': return { step: 1, words: 'repairing', percent: 6 };
    case 'prepare': return { step: 1, words: 'preparing', percent: 8 };
    case 'download': return { step: 1, words: 'downloading', percent: 10 + run.percent * 0.45 };
    case 'install': return { step: 2, words: 'installing', percent: 55 + run.percent * 0.32 };
    case 'restart': return { step: 3, words: 'restarting', percent: 90 };
    case 'verify': return { step: 4, words: 'checking', percent: 96 };
    default: return { step: 0, words: 'copying', percent: 3 };
  }
}

function Progress({ update }: { update: RaspberryPiUpdate }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const { answer, showLog, setShowLog, send } = update;
  // Until the script has the update, the record is still the last one's.
  const run = answer?.run && answer.run.stage !== 'finished' ? answer.run : null;
  const { step, words, percent } = progressOf(run);
  const left = run ? minutesLeft(run, Date.parse(run.updatedAt)) : null;
  const installing = run?.stage === 'install';
  const dontUnplug = installing || run?.stage === 'repair';
  const counted = installing && run.done > 0 && run.total > 0;
  const aside = run?.stage === 'download' && run.bytes > 0
    ? t(`${P}.progress.downloaded`, { done: formatBytes(run.bytes * run.percent / 100, locale), total: formatBytes(run.bytes, locale) })
    : left !== null ? t(`${P}.progress.minutesLeft`, { count: left })
      : run?.stage === 'restart' ? t(`${P}.progress.aboutAMinute`) : null;

  return (
    <div data-testid="pi-update-progress" className="rounded-lg border border-hs-border-strong bg-hs-input px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <p role="status" className="text-sm font-medium text-hs-text-primary">
          {counted
            ? t(`${P}.progress.installingCount`, { done: Math.min(run.done, run.total), total: run.total })
            : t(`${P}.progress.${words}`)}
        </p>
        {aside && <span className="text-xs tabular-nums text-hs-text-muted">{aside}</span>}
      </div>
      <div className="my-3 h-1.5 overflow-hidden rounded-full bg-hs-hover" role="progressbar" aria-label={t(`${P}.heading`)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
        <div className="h-full rounded-full bg-hs-accent transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
      <ol className="mb-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
        {STEPS.map((name, i) => (
          <li
            key={name}
            aria-current={i === step ? 'step' : undefined}
            className={clsx('flex items-center gap-1.5', i === step ? 'font-medium text-hs-text-primary' : i < step ? 'text-hs-text-muted' : 'text-hs-text-faint')}
          >
            <span
              aria-hidden
              className={clsx(
                'grid h-4 w-4 place-items-center rounded-full border',
                i < step ? 'border-hs-success/30 bg-hs-success/10 text-hs-success' : i === step ? 'border-hs-accent' : 'border-hs-border-strong',
              )}
            >
              {i < step ? <Check className="h-2.5 w-2.5" /> : i === step ? <span className="h-1.5 w-1.5 rounded-full bg-hs-accent" /> : null}
            </span>
            {t(`${P}.steps.${name}`)}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-hs-text-muted">
        <span>
          {dontUnplug && <strong className="font-semibold text-hs-text-primary">{t(`${P}.progress.dontUnplug`)} </strong>}
          {run?.stage === 'restart' || run?.stage === 'verify' ? t(`${P}.progress.comesBack`) : t(`${P}.progress.canClose`)}
        </span>
        {(run?.stage === 'prepare' || run?.stage === 'download') && (
          <Button variant="secondary" size="sm" onClick={() => void send('stop')}>{t(`${P}.progress.stop`)}</Button>
        )}
        {installing && (
          <button type="button" className={LINK} aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>
            {t(showLog ? `${P}.progress.hideDetails` : `${P}.progress.showDetails`)}
          </button>
        )}
      </div>
      {installing && showLog && (
        <pre data-testid="pi-update-log" className="mt-2.5 max-h-40 overflow-auto rounded-md border border-hs-border bg-hs-body px-2.5 py-2 font-mono text-[11px] leading-relaxed text-hs-text-muted">
          {(answer?.log ?? '').trimEnd().split('\n').slice(-30).join('\n')}
        </pre>
      )}
    </div>
  );
}

function StartDialog({ lowPower, lastBackup, onCancel, onStart }: { lowPower: boolean; lastBackup: string | null; onCancel: () => void; onStart: () => void }) {
  const t = useTranslate('editor');
  return (
    <ModalFrame labelledBy="pi-update-title" onClose={onCancel}>
      <ModalPanel className="max-w-md">
        <ModalHeader titleId="pi-update-title" title={t(`${P}.dialog.title`)} onClose={onCancel} />
        <ModalBody className="text-sm text-hs-text-secondary">
          {lowPower && (
            <Notice tone="warning" className="mb-3" title={t(`${P}.dialog.lowPowerTitle`)}>{t(`${P}.dialog.lowPowerLine`)}</Notice>
          )}
          <p>{t(`${P}.dialog.howLong`)}</p>
          <ul className="mt-2 list-disc space-y-2 pl-4">
            <li className="font-semibold text-hs-text-primary">{t(`${P}.dialog.dontUnplug`)}</li>
            <li>{t(`${P}.dialog.wall`)}</li>
            <li>{t(`${P}.dialog.goesBack`)}</li>
          </ul>
          <p className="mt-3 border-t border-hs-border pt-3 text-xs text-hs-text-muted">
            {t(`${P}.dialog.copy`)}{' '}
            {lastBackup ? t(`${P}.dialog.lastBackup`, { date: lastBackup }) : (
              <>
                {t(`${P}.dialog.noBackup`)}{' '}
                <Link href="/editor/settings?section=defaults&page=data" className={LINK}>{t(`${P}.dialog.backupLink`)}</Link>
              </>
            )}
          </p>
        </ModalBody>
        <ModalFooter
          onCancel={onCancel}
          cancelLabel={t(`${P}.dialog.notNow`)}
          primary={{ label: t(lowPower ? `${P}.dialog.confirmAnyway` : `${P}.dialog.confirm`), onClick: onStart }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}
