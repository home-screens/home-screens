'use client';

import { useMemo, useState } from 'react';
import { Home, Lock, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import StatusDot from '@/components/ui/StatusDot';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { formatDateInTZ } from '@/lib/timezone';
import { formatIconBytes } from '@/lib/custom-icons';
import { backupHeadline, backupPlaceCount, type BackupHeadline } from '@/lib/backup-overview';
import { backupDaysSummary, type BackupDayMark } from '@/lib/auto-backup-nights';
import type { AutoBackupStatus } from '@/lib/auto-backup-types';
import type { PictureBackupSummary } from '@/lib/picture-backup';
import {
  FolderTile, TILE_CLASS, TileIcon,
  type AutoBackupSettingsHandle, type Backup, type When,
} from './AutoBackupSection';
import PlusBackupTile, { plusTileShown } from './PlusBackupTile';
import type { AwayBackups } from './useAwayBackups';

const K = 'settings.dataPage.autoBackup';
const O = 'settings.dataPage.overview';

type Tone = 'good' | 'warn' | 'quiet';

const TONE: Record<Tone, { border: string; wash: string; ring: string; ink: string }> = {
  good: { border: 'border-hs-success/30', wash: 'from-hs-success/15', ring: 'bg-hs-success/15 ring-hs-success/45 outline-hs-success/10', ink: 'text-hs-success' },
  warn: { border: 'border-hs-warning/40', wash: 'from-hs-warning/15', ring: 'bg-hs-warning/15 ring-hs-warning/50 outline-hs-warning/10', ink: 'text-hs-warning-ink' },
  quiet: { border: 'border-hs-border-strong', wash: 'from-transparent', ring: 'bg-hs-card ring-hs-border-strong outline-transparent', ink: 'text-hs-text-muted' },
};

function toneOf(headline: BackupHeadline): Tone {
  if (headline.kind === 'good' || headline.kind === 'noPictures') return 'good';
  if (headline.kind === 'off' || headline.kind === 'waiting') return 'quiet';
  return 'warn';
}

interface Props {
  backup: Backup;
  auto: AutoBackupSettingsHandle;
  when: When;
  pictureSummary: PictureBackupSummary | null;
  /** A restore is running anywhere on the page. */
  restoreBusy: boolean;
  /** Backups kept with Home Screens Plus; nothing of it shows unless the home has it. */
  away: AwayBackups;
  /** Go to the list of backups kept on this hub. */
  onSeeCopies: () => void;
  /** Open "Save a file to keep", for a home that wants one file and no schedule. */
  onSaveOneFile: () => void;
}

/**
 * The top of Settings > Backups & data: whether the home is backed up, the
 * last two weeks as proof, where the copies are kept and what is in them.
 * Everything a family reads here is worked out by `backup-overview.ts` and
 * `auto-backup-nights.ts`; this only draws it.
 */
export default function BackupsOverview({ backup, auto, when, pictureSummary, restoreBusy, away, onSeeCopies, onSaveOneFile }: Props) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const { status } = backup;
  const { settings, save } = auto;
  const [runMessage, setRunMessage] = useState<string | null>(null);

  if (!status) {
    return backup.loadFailed
      ? <p className="text-xs text-hs-danger" role="alert">{t(`${K}.loadFailed`)}</p>
      : null;
  }

  const headline = backupHeadline(settings.enabled, status, { choice: settings.pictures, used: pictureSummary?.used.count ?? 0 });
  const tone = TONE[toneOf(headline)];
  const Icon = toneOf(headline) === 'good' ? ShieldCheck : headline.kind === 'off' || headline.kind === 'waiting' ? Shield : ShieldAlert;

  const backUpNow = async () => {
    setRunMessage(null);
    const refused = await backup.backUpNow();
    if (refused) setRunMessage(refused === 'busy' ? tCore('refusals.backup.stillSaving') : t(`${K}.runRefused.${refused}`));
  };

  const title = (() => {
    switch (headline.kind) {
      case 'good': return t(`${O}.good`);
      case 'noPictures': return t(`${O}.partial.pictures`);
      case 'partial': return t(`${O}.partial.${headline.leftOut}`);
      case 'behind': return t(`${O}.behind`, { count: headline.days });
      case 'waiting': return headline.hasCopies ? t(`${O}.waitingNext`) : t(`${O}.waiting`);
      case 'off': return headline.hasCopies ? t(`${O}.off`) : t(`${O}.never`);
    }
  })();

  // The card says the pictures are saved too, so the button has to mean it. Only a
  // home that chose to leave them out, and is not being promised them here, keeps that.
  const promisesPictures = headline.kind === 'off' && !headline.hasCopies;
  const keepsPicturesOut = !promisesPictures && auto.picturesChosen;

  const plus = plusTileShown(away);
  const plusOn = plus && away.overview?.on === true;
  const places = backupPlaceCount(status);
  const offsiteSetUp = !!status.destination || status.hasLink || plusOn;

  return (
    <div className="space-y-5">
      <section className={`relative overflow-hidden rounded-[14px] border bg-hs-panel ${tone.border}`} data-testid="backup-headline" data-kind={headline.kind}>
        <div className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${tone.wash} via-transparent to-transparent`} aria-hidden />
        <div className="relative p-5">
          <div className="flex items-start gap-3.5">
            <span className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full outline outline-[6px] ring-1 ${tone.ring} ${tone.ink}`}>
              <Icon className="h-6 w-6" aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="text-[19px] font-semibold leading-snug tracking-[-0.01em] text-hs-text-primary">{title}</h2>
              {settings.enabled
                ? <RunLines status={status} when={when} headline={headline} />
                : <p className="mt-1 text-[13px] leading-relaxed text-hs-text-secondary">{headline.kind === 'off' && headline.hasCopies ? t(`${O}.offHelp`) : t(`${O}.neverHelp`)}</p>}
              {!settings.enabled && (
                <div className="mt-3.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button variant="primary" onClick={() => void save({ enabled: true, ...(settings.pictures === 'off' && !keepsPicturesOut ? { pictures: 'used' as const } : {}) })} data-testid="backup-turn-on">
                    {t(`${O}.turnOn`)}
                  </Button>
                  <button type="button" onClick={onSaveOneFile} className="text-xs text-hs-text-muted transition-colors hover:text-hs-accent-hover">
                    {t(`${O}.saveOneFile`)}
                  </button>
                </div>
              )}
            </div>
            {settings.enabled && (
              <Button variant="secondary" size="sm" onClick={backUpNow} disabled={backup.running || restoreBusy} data-field-id="data.autoBackupNow" className="shrink-0">
                {backup.running ? t(`${K}.backingUp`) : t(`${K}.backUpNow`)}
              </Button>
            )}
          </div>
          {headline.kind === 'noPictures' && (
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px] text-hs-text-secondary sm:pl-[58px]" data-testid="backup-no-pictures">
              <p>
                {headline.coming
                  ? t(`${O}.picturesComing`)
                  : t(`${O}.picturesLeftOut`, { size: formatIconBytes(pictureSummary?.used.bytes ?? 0, locale) })}
              </p>
              {!headline.coming && (
                <Button variant="secondary" size="sm" onClick={() => void save({ pictures: 'used' })}>{t(`${O}.includePictures`)}</Button>
              )}
            </div>
          )}
          {runMessage && <p className="mt-2 text-xs text-hs-warning-ink sm:pl-[58px]" role="alert">{runMessage}</p>}
          {settings.enabled && <DayStrip days={status.days} />}
        </div>
      </section>

      {settings.enabled && (
        <section>
          <h2 className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.08em] text-hs-text-muted">
            {places === 0 ? t(`${O}.placesNone`) : t(`${O}.places`, { count: places })}
          </h2>
          <div className={`grid grid-cols-1 gap-2.5 ${plus ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
            <div className={TILE_CLASS} data-testid="backup-place-hub">
              <div className="flex items-start justify-between gap-2">
                <TileIcon icon={Home} />
                {status.copies.length > 0 && (
                  <button type="button" onClick={onSeeCopies} className="text-xs text-hs-text-muted transition-colors hover:text-hs-accent-hover">
                    {t(`${O}.seeThem`)}
                  </button>
                )}
              </div>
              <p className="mt-3 text-sm font-semibold text-hs-text-primary">{t(`${O}.hubName`)}</p>
              <FieldHint className="mt-0.5">{t(`${O}.hubWhy`)}</FieldHint>
              <p className="mt-2.5 flex gap-1.5 text-xs text-hs-text-secondary">
                <StatusDot tone={status.copies.length > 0 ? 'success' : 'neutral'} size="sm" className="mt-[5px]" />
                <span>
                  {status.copies.length > 0
                    ? t(`${O}.hubKept`, { count: status.copies.length, when: when.past(status.copies[0].savedAt) })
                    : t(`${O}.hubNone`)}
                </span>
              </p>
            </div>
            <FolderTile status={status} backup={backup} when={when} />
            {plus && <PlusBackupTile away={away} status={status} backup={backup} when={when} />}
          </div>
          {!offsiteSetUp && status.lastOkAt && (
            <p className="mt-2.5 text-xs text-hs-warning-ink">{t(`${K}.onlyHere`)}</p>
          )}
          <Contents settings={settings} status={status} pictureSummary={pictureSummary} locale={locale} />
        </section>
      )}
    </div>
  );
}

/** "Last backup", "Last good backup" and "Next backup" (or "Next try"), under the headline. */
function RunLines({ status, when, headline }: { status: AutoBackupStatus; when: When; headline: BackupHeadline }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const failed = !!status.lastError && !!status.lastAttemptAt;
  let last: { text: string; warning: boolean } | null = null;
  if (failed) {
    last = {
      text: t(`${K}.last.failed`, { when: when.past(status.lastAttemptAt!), reason: t(`${K}.errors.${status.lastError}`) }),
      warning: true,
    };
  } else if (status.lastOkAt) {
    const at = when.past(status.lastOkAt);
    if (status.picturesLeftOut) {
      last = {
        text: t(`${K}.last.noPictures`, {
          when: at,
          needed: formatIconBytes(status.picturesLeftOut.neededBytes, locale),
          free: formatIconBytes(status.picturesLeftOut.freeBytes, locale),
        }),
        warning: true,
      };
    } else if (status.keysLeftOut) {
      last = { text: t(`${K}.last.noKeys`, { when: at }), warning: true };
    } else if (status.pluginsLeftOut?.length) {
      last = { text: t(`${K}.last.noPlugins`, { when: at, names: status.pluginsLeftOut.join(', ') }), warning: true };
    } else if (status.offsite.lastOkAt && status.offsite.lastOkAt >= status.lastOkAt) {
      last = { text: t(`${K}.last.sent`, { when: at }), warning: false };
    } else {
      last = { text: at, warning: false };
    }
  }
  return (
    <div className="mt-1 space-y-0.5 text-[13px] leading-relaxed" data-testid="auto-backup-status">
      {headline.kind === 'behind' && headline.error === null && (
        <p className="text-hs-text-secondary">{t(`${O}.behindMissed`)}</p>
      )}
      {headline.kind === 'waiting' && !status.nextRun && (
        <p className="text-hs-text-secondary">{t(`${O}.waitingHelp`)}</p>
      )}
      {last && (
        <p>
          <span className="text-hs-text-muted">{t(`${K}.lastLabel`)}</span>{' '}
          <span className={last.warning ? 'text-hs-warning-ink' : 'text-hs-text-secondary'}>{last.text}</span>
        </p>
      )}
      {failed && status.lastOkAt && (
        <p>
          <span className="text-hs-text-muted">{t(`${K}.lastGoodLabel`)}</span>{' '}
          <span className="text-hs-text-secondary">{when.past(status.lastOkAt)}</span>
        </p>
      )}
      {status.nextRun && (
        <p>
          <span className="text-hs-text-muted">{failed ? t(`${K}.nextTryLabel`) : t(`${K}.nextLabel`)}</span>{' '}
          <span className="text-hs-text-secondary">{when.next(status.nextRun)}</span>
        </p>
      )}
    </div>
  );
}

const DAY_FILL: Record<BackupDayMark['state'], string> = {
  ok: 'bg-hs-success/55',
  failed: 'border border-dashed border-hs-warning/80',
  missed: 'border border-dashed border-hs-warning/80',
  none: 'bg-hs-border-subtle',
  unknown: 'bg-hs-border-subtle',
};

/** One block a day for the last two weeks, today on the right. Hidden until there is a day to show. */
function DayStrip({ days }: { days: BackupDayMark[] }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const words = useMemo(() => ({
    letter: (day: string) => formatDateInTZ(new Date(`${day}T12:00:00Z`), 'UTC', { weekday: 'narrow' }, locale),
    date: (day: string) => formatDateInTZ(new Date(`${day}T12:00:00Z`), 'UTC', { weekday: 'long', month: 'short', day: 'numeric' }, locale),
    short: (day: string) => formatDateInTZ(new Date(`${day}T12:00:00Z`), 'UTC', { month: 'short', day: 'numeric' }, locale),
  }), [locale]);

  if (days.every((d) => d.state === 'none' || d.state === 'unknown')) return null;
  const summary = backupDaysSummary(days);
  const without = days.filter((d) => d.state === 'failed' || d.state === 'missed');
  const note = without.length === 0
    ? null
    : without.length === 1
      ? t(`${O}.days.oneWithout.${without[0].state}`, { day: words.short(without[0].day) })
      : t(`${O}.days.manyWithout`, { count: without.length });

  return (
    <div className="mt-[18px]" data-testid="backup-days">
      <ol className="grid grid-cols-[repeat(14,minmax(0,1fr))] gap-1.5">
        {days.map((d, index) => {
          const today = index === days.length - 1;
          const label = t(`${O}.days.${d.state}`, { day: words.date(d.day) });
          return (
            <li key={d.day} title={label} data-state={d.state} className="text-center">
              <span
                className={`block h-[22px] rounded-[5px] ${DAY_FILL[d.state]}${
                  today && d.state === 'ok' ? ' !bg-hs-success ring-1 ring-hs-success/60 ring-offset-2 ring-offset-hs-panel' : ''
                }`}
              />
              <span className={`mt-1 block text-[10px] ${today ? 'text-hs-text-primary' : 'text-hs-text-faint'}`} aria-hidden>
                {words.letter(d.day)}
              </span>
              <span className="sr-only">{label}</span>
            </li>
          );
        })}
      </ol>
      <div className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-[11.5px] text-hs-text-muted">
        {summary && <span>{t(`${O}.days.summary`, summary)}</span>}
        {note && <span>{note}</span>}
      </div>
    </div>
  );
}

const CHIP = 'inline-flex items-center gap-1 rounded-full border border-hs-border bg-hs-panel px-2.5 py-0.5 text-[11.5px] text-hs-text-secondary';

/** What a backup made tonight would hold, as a row of small labels. */
function Contents({ settings, status, pictureSummary, locale }: {
  settings: AutoBackupSettingsHandle['settings'];
  status: AutoBackupStatus;
  pictureSummary: PictureBackupSummary | null;
  locale: string;
}) {
  const t = useTranslate('editor');
  const pictures = settings.pictures === 'off' || !pictureSummary ? null : pictureSummary[settings.pictures];
  const keys = settings.includeKeys && status.editorPasswordSet && status.hasBackupPassword;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="backup-contents">
      <span className="mr-0.5 text-[11.5px] text-hs-text-faint">{t(`${O}.inside.label`)}</span>
      <span className={CHIP}>{t(`${O}.inside.screens`)}</span>
      <span className={CHIP}>{t(`${O}.inside.family`)}</span>
      <span className={CHIP}>{t(`${O}.inside.lists`)}</span>
      {pictures && pictures.count > 0 && (
        <span className={CHIP}>
          {t(`${O}.inside.pictures.${settings.pictures === 'all' ? 'all' : 'used'}`, { size: formatIconBytes(pictures.bytes, locale) })}
        </span>
      )}
      {keys && (
        <span className={CHIP}>
          <Lock className="h-3 w-3" aria-hidden />
          {t(`${O}.inside.keys`)}
        </span>
      )}
    </div>
  );
}
