'use client';

import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { ArrowUpFromLine, CalendarClock, Check, FileDown, History, LayoutGrid, Link2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useEditorStore } from '@/stores/editor-store';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { useConfirmStore } from '@/stores/confirm-store';
import { editorFetch } from '@/lib/editor-fetch';
import { formatDateInTZ, formatTimeInTZ } from '@/lib/timezone';
import type { LayoutExport } from '@/types/layout-export';
import type { BackupReminderSettings } from '@/types/config';
import Button from '@/components/ui/Button';
import Toggle from '@/components/ui/Toggle';
import LayoutExportModal from '@/components/editor/LayoutExportModal';
import { useLayoutFileImport } from '@/hooks/useLayoutFileImport';
import LayoutImportModal from '@/components/editor/LayoutImportModal';
import BackupPasswordModal from '@/components/editor/settings/BackupPasswordModal';
import { useBackupRestore } from '@/components/editor/settings/useBackupRestore';
import {
  AutoBackupSchedule, LinkCard, RestorePoints, useAutoBackupSettings, useWhen,
} from '@/components/editor/settings/AutoBackupSection';
import { useAutoBackup } from '@/components/editor/settings/useAutoBackup';
import BackupsOverview from '@/components/editor/settings/BackupsOverview';
import { plusTileShown } from '@/components/editor/settings/PlusBackupTile';
import { FetchingBackupWindow, LockedBackupWindow, PlusBackupsWindow } from '@/components/editor/settings/PlusRestoreWindows';
import { useAwayBackups } from '@/components/editor/settings/useAwayBackups';
import { QuietRow, QuietRows } from '@/components/editor/settings/shared/QuietRows';
import { backupRowForField, type BackupRowId } from '@/lib/backup-page-rows';
import EarlierSavesSection from '@/components/editor/settings/EarlierSavesSection';
import { SettingsSectionHeading } from '@/components/editor/settings/shared/SettingsPanel';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { BACKUP_REMINDER_DEFAULTS, resolveBackupReminder } from '@/lib/backup-reminder';
import { attachCustomIcons, fetchCustomIconBackupSummary, getIncludeCustomIcons, setIncludeCustomIcons } from '@/lib/custom-icon-backup';
import { formatIconBytes } from '@/lib/custom-icons';
import { formatBytes } from '@/lib/format-bytes';
import {
  fetchPictureBackupSummary,
  getPictureBackupChoice,
  saveBackupFile,
  setPictureBackupChoice,
  type PictureBackupChoice,
  type PictureBackupSummary,
} from '@/lib/picture-backup';
import { settingsHref } from '@/lib/settings-route';
import { PLUGIN_BACKUP_NOTE_BYTES, fetchPluginBackupSummary } from '@/lib/plugin-backup';
import { householdTimeFormat } from '@/lib/clock-time';
import { describeConfigBackup, LAST_STABLE_BACKUP } from '@/lib/config-backup-label';
import { CHECKBOX_CLASS, SETTINGS_INPUT_SM_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import Notice from '@/components/ui/Notice';
import { refusalSentence } from '@/lib/hub-request';

interface DataSectionProps {
  onSettingsImported: () => void;
}

interface ConfigBackupFile {
  name: string;
  size: number;
  modified: string;
}

// kind drives styling/role explicitly: don't sniff English prefixes from message.
type RestoreStatusKind = 'progress' | 'success' | 'error';
interface RestoreStatus {
  message: string;
  kind: RestoreStatusKind;
}

export default function DataSection({ onSettingsImported }: DataSectionProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const { config, updateSettings, saveConfig, hostCapabilities } = useEditorStore();
  // The household's zone and date style, so the file name and the "Last
  // backup" date read the way the wall would say them.
  const timezone = useEditorHouseholdTimezone();
  const formattingLocale = useFormattingLocale();
  const hour12 = householdTimeFormat(config?.settings?.timeFormat, formattingLocale) === '12h';
  /** When a config backup was written, on the household's clock; '' when the hub could not read it. */
  const backupWrittenAt = (modified: string): string => {
    const at = new Date(modified);
    if (!modified || isNaN(at.getTime())) return '';
    const day = formatDateInTZ(at, timezone, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' }, formattingLocale);
    return `${day}, ${formatTimeInTZ(at, { timezone, locale: formattingLocale, hour12 })}`;
  };
  /**
   * What a snapshot is, in words, from its file name. The name itself is a
   * UTC stamp that reads as the wrong hour at home, so it only rides along
   * small, for anyone matching it against a file on disk.
   */
  const backupLabel = (name: string): string => {
    const info = describeConfigBackup(name);
    switch (info.kind) {
      case 'lastStable': return t('settings.dataPage.configBackups.kinds.lastStable');
      case 'update': return t('settings.dataPage.configBackups.kinds.update', { version: info.version });
      case 'migration': return t('settings.dataPage.configBackups.kinds.migration', { version: info.version });
      default: return t('settings.dataPage.configBackups.kinds.other');
    }
  };

  const intervalOptions = useMemo(
    () => [
      { value: 3, label: t('settings.dataPage.intervalOptions.threeDays') },
      { value: 7, label: t('settings.dataPage.intervalOptions.sevenDays') },
      { value: 14, label: t('settings.dataPage.intervalOptions.fourteenDays') },
      { value: 30, label: t('settings.dataPage.intervalOptions.thirtyDays') },
    ],
    [t],
  );

  // The automatic backups' status and settings, read once for the whole page:
  // the answer at the top, the list to restore from and the schedule row all
  // draw from the same read.
  const backup = useAutoBackup();
  const auto = useAutoBackupSettings(backup);
  const when = useWhen(backup.status?.today);

  // The folded parts at the bottom. A search result or a link naming a field
  // inside one opens it, so the field is there to scroll to.
  const [openRows, setOpenRows] = useState<ReadonlySet<BackupRowId>>(new Set());
  const toggleRow = useCallback((row: BackupRowId) => {
    setOpenRows((current) => {
      const next = new Set(current);
      if (next.has(row)) next.delete(row);
      else next.add(row);
      return next;
    });
  }, []);
  const openRow = useCallback((row: BackupRowId) => {
    setOpenRows((current) => (current.has(row) ? current : new Set(current).add(row)));
  }, []);
  const highlight = useSearchParams()?.get('highlight') ?? null;
  useEffect(() => {
    const row = highlight ? backupRowForField(highlight) : null;
    if (row) openRow(row);
  }, [highlight, openRow]);
  const rowRefs = useRef<Partial<Record<BackupRowId, HTMLElement | null>>>({});
  const showRow = useCallback((row: BackupRowId) => {
    openRow(row);
    requestAnimationFrame(() => rowRefs.current[row]?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [openRow]);
  const restorePanelRef = useRef<HTMLElement>(null);

  const backupInputRef = useRef<HTMLInputElement>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [importLayout, setImportLayout] = useState<LayoutExport | null>(null);
  const { inputRef: layoutInputRef, openFilePicker, handleFileChange } =
    useLayoutFileImport(setImportLayout);
  const [backupBusy, setBackupBusy] = useState(false);
  /** Filename of the backup that just downloaded, for the confirmation line. */
  const [backupSaved, setBackupSaved] = useState<string | null>(null);
  // Credential opt-in. Deliberately NOT persisted to config: it resets on
  // every mount, so an accidental tick never becomes the standing default for
  // future exports.
  const [includeCredentials, setIncludeCredentials] = useState(false);
  const [protectCredentials, setProtectCredentials] = useState(false);
  const [showExportPasswordModal, setShowExportPasswordModal] = useState(false);
  // The family's own icons. Unlike keys this choice is remembered (and
  // shared with the phone's backup), because leaving them in is the safe
  // default and leaving them out only makes the file smaller.
  const [includeIcons, setIncludeIcons] = useState(true);
  const [iconSummary, setIconSummary] = useState<{ count: number; bytes: number } | null>(null);
  useEffect(() => {
    setIncludeIcons(getIncludeCustomIcons());
    void fetchCustomIconBackupSummary(editorFetch).then(setIconSummary);
  }, []);

  // The library pictures, remembered the same way. `used` is the default:
  // a backup that cannot put the screens back on a new hub is not the one
  // anyone meant to make, and the size is on the label.
  const [pictureChoice, setPictureChoiceState] = useState<PictureBackupChoice>('used');
  const [pictureSummary, setPictureSummary] = useState<PictureBackupSummary | null>(null);
  useEffect(() => {
    setPictureChoiceState(getPictureBackupChoice());
    void fetchPictureBackupSummary(editorFetch).then(setPictureSummary);
  }, []);
  // The plugins ride in every backup with no switch. Only a set big enough
  // to notice in the file's size gets a line.
  const [pluginSummary, setPluginSummary] = useState<{ count: number; bytes: number } | null>(null);
  useEffect(() => {
    void fetchPluginBackupSummary(editorFetch).then(setPluginSummary);
  }, []);
  const choosePictures = useCallback((choice: PictureBackupChoice) => {
    setPictureChoiceState(choice);
    setPictureBackupChoice(choice);
  }, []);

  // The restore conversation: its questions, its password window and its
  // post, for a file from the computer and a copy kept on the hub alike.
  const away = useAwayBackups();
  // A backup that has just gone out, or failed to, changes how much room the account has left.
  const lastSend = `${backup.status?.away.lastOkAt ?? ''} ${backup.status?.away.lastError ?? ''}`;
  const refreshAway = away.refresh;
  useEffect(() => { void refreshAway(); }, [lastSend, refreshAway]);
  const [pickingAway, setPickingAway] = useState(false);
  const refreshBackups = backup.refresh;
  const restore = useBackupRestore({
    when,
    onRestored: useCallback(() => {
      onSettingsImported();
      // The schedule came with the backup, and the copy saved before it is in the list now.
      void refreshBackups();
      // The restored screens use other pictures than the ones the labels counted.
      void fetchPictureBackupSummary(editorFetch).then(setPictureSummary);
    }, [onSettingsImported, refreshBackups]),
  });
  const busy = backupBusy || restore.busy;
  const { restoreFile } = restore;
  const handleBackupRestore = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void restoreFile(file);
  }, [restoreFile]);

  // The credential export refuses to run without an editor password: a
  // password-less install has no way to tell the owner from anyone else on the
  // network, and this is the one thing that hands out raw keys. Disable the
  // opt-in rather than letting the export fail at the last step.
  const [authEnabled, setAuthEnabled] = useState<boolean | null>(null);

  // Backup reminder state
  const reminder = config?.settings?.backupReminder;
  const [lastBackupDate, setLastBackupDate] = useState<string | null>(null);

  // Automatic config snapshots (taken by the upgrade pipeline before each
  // update). Moved here from the System page so every backup surface lives
  // on one page: System keeps version rollback, which changes the app
  // version rather than the settings.
  const [configBackups, setConfigBackups] = useState<ConfigBackupFile[]>([]);
  const [restoreStatus, setRestoreStatus] = useState<RestoreStatus | null>(null);

  useEffect(() => {
    editorFetch('/api/backup/reminder')
      .then(async (res) => {
        if (res.ok) {
          const state = await res.json();
          setLastBackupDate(state.lastBackupDate);
        }
      })
      .catch(() => {});
    editorFetch('/api/auth/status')
      .then(async (res) => {
        if (res.ok) setAuthEnabled((await res.json()).authEnabled === true);
      })
      .catch(() => {});
    editorFetch('/api/system/backups')
      .then(async (res) => {
        if (res.ok) {
          const data = await res.json();
          setConfigBackups(data.backups ?? []);
        }
      })
      .catch(() => {});
  }, []);

  const handleRestoreConfigBackup = useCallback(async (name: string, what: string, when: string) => {
    const ok = await useConfirmStore.getState().confirm({
      title: t('settings.dataPage.configBackups.restoreDialog.title'),
      message: when
        ? t('settings.dataPage.configBackups.restoreDialog.message', { what, when })
        : t('settings.dataPage.configBackups.restoreDialog.messageNoDate', { what }),
      confirmLabel: t('settings.dataPage.configBackups.restoreDialog.confirm'),
      variant: 'danger',
    });
    if (!ok) return;
    setRestoreStatus({
      message: t('settings.dataPage.configBackups.restoreStatus.restoring'),
      kind: 'progress',
    });
    try {
      const res = await editorFetch('/api/system/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (res.ok) {
        setRestoreStatus({
          message: t('settings.dataPage.configBackups.restoreStatus.restored'),
          kind: 'success',
        });
      } else {
        const data = await res.json();
        setRestoreStatus({
          message: refusalSentence(data, tCore) ?? t('settings.dataPage.configBackups.restoreStatus.failed'),
          kind: 'error',
        });
      }
    } catch {
      setRestoreStatus({
        message: t('settings.dataPage.configBackups.restoreStatus.failed'),
        kind: 'error',
      });
    }
  }, [t, tCore]);

  const handleReminderChange = useCallback((updates: Partial<BackupReminderSettings>) => {
    const current: BackupReminderSettings = { ...resolveBackupReminder(reminder), ...updates };
    updateSettings({ backupReminder: current });
    saveConfig();
  }, [reminder, updateSettings, saveConfig]);

  // Two calls, not one: `GET /api/backup` never carries credentials, so the
  // opt-in section comes from a separate POST whose body can hold the
  // password (a URL would leak it into history and proxy logs).
  const runBackupExport = useCallback(async (password?: string) => {
    setBackupBusy(true);
    try {
      const res = await editorFetch('/api/backup');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let bundle = await res.json();
      try {
        bundle = await attachCustomIcons(bundle, editorFetch);
      } catch {
        // Don't throw away a good bundle because the pictures failed.
        const proceed = await useConfirmStore.getState().confirm({
          message: t('settings.dataPage.alerts.iconsExportFailed'),
          confirmLabel: t('settings.dataPage.alerts.credentialsExportFailedConfirm'),
          variant: 'primary',
        });
        if (!proceed) return;
      }

      let withCredentials = false;
      if (includeCredentials) {
        const credRes = await editorFetch('/api/backup/credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passphrase: password ?? '' }),
        });
        if (credRes.ok) {
          bundle.credentials = await credRes.json();
          withCredentials = true;
        } else {
          // Don't throw away a good bundle because the extra call failed.
          const proceed = await useConfirmStore.getState().confirm({
            title: t('settings.dataPage.alerts.credentialsExportFailedTitle'),
            message: t('settings.dataPage.alerts.credentialsExportFailed'),
            confirmLabel: t('settings.dataPage.alerts.credentialsExportFailedConfirm'),
            variant: 'primary',
          });
          if (!proceed) return;
        }
      }

      const saved = await saveBackupFile(bundle, editorFetch, { timezone, withKeys: withCredentials, pictures: pictureChoice });
      setLastBackupDate(new Date().toISOString());
      // Pressing the button used to change nothing on screen: the file
      // appeared in the browser's downloads and the only in-app trace was a
      // "Last backup" date below the fold. Say what happened, where the
      // button is.
      setBackupSaved(saved.filename);
      // The zip could not be made, so the JSON file was saved: a backup
      // without the pictures beats none, but the family should know.
      if (saved.picturesLeftOut) useConfirmStore.getState().alert(tCore('pictureBackup.leftOut'));
      // A plugin too big to fit in a file a restore would accept is listed
      // without its files; say which, now, while it can still be dealt with.
      else if (saved.pluginsLeftOut.length > 0) {
        useConfirmStore.getState().alert(tCore('pluginBackup.leftOut', { names: saved.pluginsLeftOut.join(', ') }));
      }
    } catch {
      useConfirmStore.getState().alert(t('settings.dataPage.alerts.exportBackupFailed'));
    } finally {
      setBackupBusy(false);
    }
  }, [includeCredentials, pictureChoice, timezone, t, tCore]);

  const handleBackupExport = useCallback(async () => {
    setBackupSaved(null);
    if (includeCredentials && protectCredentials) {
      setShowExportPasswordModal(true);
      return;
    }
    if (includeCredentials) {
      const ok = await useConfirmStore.getState().confirm({
        title: t('settings.dataPage.alerts.plaintextExportTitle'),
        message: t('settings.dataPage.alerts.plaintextExportMessage'),
        confirmLabel: t('settings.dataPage.alerts.plaintextExportConfirm'),
        variant: 'danger',
      });
      if (!ok) return;
    }
    await runBackupExport();
  }, [includeCredentials, protectCredentials, runBackupExport, t]);

  const { status } = backup;
  const O = 'settings.dataPage.overview';
  const K = 'settings.dataPage.autoBackup';
  const scheduleSummary = auto.settings.enabled
    ? t(`${O}.rows.scheduleOn`, {
        every: t(`${K}.every.${auto.settings.every}`),
        time: formatTimeInTZ(new Date(Date.UTC(2000, 0, 1, 0, auto.settings.minutes)), { timezone: 'UTC', locale: formattingLocale, hour12 }),
        count: auto.settings.keep,
      })
    : t(`${K}.stateOff`);
  const linkSummary = !status?.hasLink
    ? t(`${O}.rows.linkNone`)
    : status.lastPulledAt
      ? t(`${K}.link.lastFetched`, { when: when.past(status.lastPulledAt) })
      : t(`${K}.link.notFetched`);
  const rowProps = (row: BackupRowId) => ({
    open: openRows.has(row),
    onToggle: () => toggleRow(row),
    ref: (el: HTMLElement | null) => { rowRefs.current[row] = el; },
    'data-testid': `backup-row-${row}`,
  });

  return (
    <>
      <div className="space-y-5">
        <div className="space-y-5" data-testid="auto-backup">
          <BackupsOverview
            backup={backup}
            auto={auto}
            when={when}
            pictureSummary={pictureSummary}
            restoreBusy={busy}
            away={away}
            onSeeCopies={() => restorePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            onSaveOneFile={() => showRow('file')}
          />

          {/* Get something back: every backup kept on this hub, and a file from anywhere else */}
          <section
            ref={restorePanelRef}
            className="scroll-mt-4 rounded-xl border border-hs-border bg-hs-panel px-5 pb-3 pt-4"
            data-testid="backup-restore-panel"
          >
            <div className="mb-3.5 flex flex-wrap items-start gap-3">
              <div className="min-w-[12rem] flex-1">
                <h2 className="text-[15px] font-semibold text-hs-text-primary">{t(`${O}.restore.title`)}</h2>
                <p className="mt-0.5 text-xs text-hs-text-muted">{t(`${O}.restore.description`)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {plusTileShown(away) && (
                  <Button variant="secondary" size="sm" onClick={() => setPickingAway(true)} disabled={busy || backup.running} data-field-id="data.plusBackupsGet">
                    {t('settings.dataPage.plus.get.button')}
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => backupInputRef.current?.click()}
                  disabled={busy || backup.running}
                  data-field-id="data.fullBackupRestore"
                >
                  {t('settings.dataPage.fullBackup.restoreButton')}
                </Button>
              </div>
            </div>
            <div>
              {/* A hub with automatic backups off still holds the copies saved before a person, group or list was removed. */}
              {status && (auto.settings.enabled || status.copies.length > 0) && (
                <RestorePoints
                  status={status}
                  when={when}
                  restoreBusy={busy || backup.running}
                  onRestore={restore.restoreAutoCopy}
                  backup={backup}
                />
              )}
            {restore.finished && (
              <p className="mt-3 flex items-start gap-1.5 text-xs text-hs-success" aria-live="polite" data-testid="restore-finished">
                <Check className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>
                  {restore.awaiting > 0
                    ? t('settings.dataPage.restore.finishedPluginsAwaiting', { count: restore.awaiting })
                    : t(`settings.dataPage.restore.${restore.keysLeftOut ? 'finishedShort' : 'finished'}`)}
                  {restore.picturesKept > 0 && ` ${tCore('pictureBackup.restoreKept', { count: restore.picturesKept })}`}
                  {restore.picturesNotInBackup && ` ${tCore('pictureBackup.restoreNoPictures')}`}
                  {restore.keysLeftOut && ` ${t('settings.dataPage.restore.keysLeftOut')}`}
                </span>
              </p>
            )}
            </div>
          </section>
        </div>

        <QuietRows>
          <QuietRow icon={CalendarClock} title={t(`${K}.scheduleHeading`)} summary={scheduleSummary} {...rowProps('schedule')}>
            <AutoBackupSchedule backup={backup} auto={auto} pictureSummary={pictureSummary} />
          </QuietRow>

          {/* Save a file to keep: the backup made by hand, and the reminder to make one */}
          <QuietRow icon={FileDown} title={t(`${O}.rows.file`)} summary={t(`${O}.rows.fileSummary`)} {...rowProps('file')}>
            <FieldHint className="mb-3">{t('settings.dataPage.fullBackup.description')}</FieldHint>
            <div className="space-y-2 mb-3">
              {iconSummary && iconSummary.count > 0 && (
                <label className="flex items-start gap-2.5 cursor-pointer" data-field-id="data.fullBackupIncludeIcons">
                  <input
                    type="checkbox"
                    checked={includeIcons}
                    onChange={(e) => {
                      setIncludeIcons(e.target.checked);
                      setIncludeCustomIcons(e.target.checked);
                    }}
                    className={`${CHECKBOX_CLASS} mt-0.5`}
                  />
                  <span>
                    <span className="block text-xs text-hs-text-body">
                      {tCore('customIcons.backup.includeWithSize', { size: formatIconBytes(iconSummary.bytes, formattingLocale) })}
                    </span>
                    <span className="block text-xs text-hs-text-faint">{tCore('customIcons.backup.help')}</span>
                  </span>
                </label>
              )}
              {pictureSummary && pictureSummary.all.count > 0 && (
                <fieldset className="space-y-1.5 pt-1" data-field-id="data.fullBackupPictures">
                  <legend className="text-xs text-hs-text-body mb-1">{tCore('pictureBackup.heading')}</legend>
                  {(['off', 'used', 'all'] as const).map((choice) => {
                    const count = choice === 'off' ? null : pictureSummary[choice];
                    return (
                      <label key={choice} className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="radio"
                          name="backup-pictures"
                          value={choice}
                          checked={pictureChoice === choice}
                          onChange={() => choosePictures(choice)}
                          className={`${CHECKBOX_CLASS} mt-0.5`}
                        />
                        <span className="block text-xs text-hs-text-body">
                          {tCore(`pictureBackup.${choice}`)}
                          {count && (
                            <span className="text-hs-text-faint">
                              {' '}({tCore('pictureBackup.files', { count: count.count })}, {formatIconBytes(count.bytes, formattingLocale)})
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                  <FieldHint className="pl-6">{tCore('pictureBackup.help')}</FieldHint>
                  {pictureSummary.missing > 0 && (
                    <p className="text-xs text-hs-warning-ink pl-6">
                      {tCore('pictureBackup.missingNow', { count: pictureSummary.missing })}{' '}
                      <a href={settingsHref({ kind: 'defaults', page: 'media' })} className="underline">{tCore('pictureBackup.openLibrary')}</a>
                    </p>
                  )}
                </fieldset>
              )}
              <label
                className={`flex items-start gap-2.5 ${
                  authEnabled === false ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
                }`}
                data-field-id="data.fullBackupIncludeCredentials"
              >
                <input
                  type="checkbox"
                  checked={includeCredentials}
                  disabled={authEnabled === false}
                  onChange={(e) => {
                    setIncludeCredentials(e.target.checked);
                    if (!e.target.checked) setProtectCredentials(false);
                  }}
                  className={`${CHECKBOX_CLASS} mt-0.5`}
                />
                <span>
                  <span className="block text-xs text-hs-text-body">
                    {t('settings.dataPage.fullBackup.includeCredentialsLabel')}
                  </span>
                  <span className="block text-xs text-hs-text-faint">
                    {authEnabled === false
                      ? t('settings.dataPage.fullBackup.needsEditorPassword')
                      : t('settings.dataPage.fullBackup.includeCredentialsHelp')}
                  </span>
                </span>
              </label>

              {includeCredentials && (
                <div className="ml-6 space-y-2">
                  <label
                    className="flex items-start gap-2.5 cursor-pointer"
                    data-field-id="data.fullBackupProtectCredentials"
                  >
                    <input
                      type="checkbox"
                      checked={protectCredentials}
                      onChange={(e) => setProtectCredentials(e.target.checked)}
                      className={`${CHECKBOX_CLASS} mt-0.5`}
                    />
                    <span className="text-xs text-hs-text-body">
                      {t('settings.dataPage.fullBackup.protectLabel')}
                    </span>
                  </label>
                  {!protectCredentials && (
                    <Notice tone="warning" role="status">
                      {t('settings.dataPage.fullBackup.plaintextWarning')}
                    </Notice>
                  )}
                </div>
              )}
            </div>

            {pluginSummary && pluginSummary.bytes > PLUGIN_BACKUP_NOTE_BYTES && (
              <FieldHint className="mb-1" data-testid="backup-plugins-size">
                {t('settings.dataPage.fullBackup.pluginsSize', { size: formatIconBytes(pluginSummary.bytes, formattingLocale) })}
              </FieldHint>
            )}
            <FieldHint className="mb-3">
              {t('settings.dataPage.fullBackup.notIncluded')}
            </FieldHint>
            <div className="flex items-center gap-3">
              <Button
                variant="primary"
                onClick={handleBackupExport}
                disabled={busy}
                data-field-id="data.fullBackupExport"
              >
                {busy ? t('settings.dataPage.fullBackup.working') : t('settings.dataPage.fullBackup.backupButton')}
              </Button>
            </div>

            {backupSaved && (
              <p className="mt-2 text-xs text-hs-success" aria-live="polite">
                {t('settings.dataPage.fullBackup.savedTo', { filename: backupSaved })}
              </p>
            )}

            <div className="mt-5 border-t border-hs-border-subtle pt-4">
              <SettingsSectionHeading>{t('settings.dataPage.backupReminder.heading')}</SettingsSectionHeading>
            <FieldHint className="mb-3">
              {t('settings.dataPage.backupReminder.description')}
            </FieldHint>
            <div className="space-y-3" data-field-id="data.backupReminderEnabled">
              <Toggle
                label={t('settings.dataPage.backupReminder.enableLabel')}
                checked={reminder?.enabled ?? false}
                onChange={(enabled) => handleReminderChange({ enabled })}
              />
              {reminder?.enabled && (
                <label className="flex items-center justify-between gap-2" data-field-id="data.backupReminderInterval">
                  <span className="text-xs text-hs-text-muted">{t('settings.dataPage.backupReminder.remindAfterLabel')}</span>
                  <select
                    value={reminder.intervalDays ?? BACKUP_REMINDER_DEFAULTS.intervalDays}
                    onChange={(e) => handleReminderChange({ intervalDays: Number(e.target.value) })}
                    className={SETTINGS_INPUT_SM_CLASS}
                  >
                    {intervalOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </label>
              )}
              <FieldHint>
                {lastBackupDate
                  ? t('settings.dataPage.backupReminder.lastBackup', {
                      date: formatDateInTZ(new Date(lastBackupDate), timezone, { dateStyle: 'medium' }, formattingLocale),
                    })
                  : t('settings.dataPage.backupReminder.noBackups')}
              </FieldHint>
            </div>
            </div>
          </QuietRow>

          <QuietRow icon={History} title={t('settings.dataPage.earlierSaves.title')} summary={t(`${O}.rows.earlierSummary`)} {...rowProps('earlier')}>
            <EarlierSavesSection />
          </QuietRow>

          {/* Undo an update: the snapshots the upgrade pipeline takes before each update */}
          <QuietRow
            icon={ArrowUpFromLine}
            title={t('settings.dataPage.groups.update.title')}
            summary={t(`${O}.rows.updateSummary`, { count: configBackups.length })}
            data-field-id="data.configBackups"
            {...rowProps('update')}
          >
            <FieldHint className="mb-3">{t(hostCapabilities.selfUpdate ? 'settings.dataPage.configBackups.description' : 'settings.dataPage.configBackups.updatedElsewhere')}</FieldHint>
          <div>
            {configBackups.length === 0 ? (
              hostCapabilities.selfUpdate && (
                <FieldHint>
                  {t('settings.dataPage.configBackups.empty')}
                </FieldHint>
              )
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {configBackups.map((b) => {
                  const what = backupLabel(b.name);
                  const when = backupWrittenAt(b.modified);
                  const size = formatBytes(b.size, formattingLocale);
                  return (
                    <div
                      key={b.name}
                      data-testid="config-backup-row"
                      className="flex items-center gap-3 rounded-lg px-3 py-2.5 bg-hs-card border border-hs-border"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-hs-text-primary">
                          {what}
                          {/* The copy pinned before the first early access or
                              test build. The rotation never removes it, and it
                              is the one a normal release is guaranteed to read. */}
                          {b.name === LAST_STABLE_BACKUP && (
                            <span className="ml-1.5 rounded-full border border-hs-border-strong px-1.5 text-[10.5px] text-hs-text-muted align-[1px]">
                              {t('settings.dataPage.configBackups.keptBadge')}
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-hs-text-muted">
                          {when ? `${when} \u00b7 ${size}` : size}
                        </p>
                        <p className="text-[11px] text-hs-text-faint font-mono truncate mt-0.5">{b.name}</p>
                      </div>
                      <div className="flex items-center gap-3.5 shrink-0">
                        <a
                          href={`/api/system/backups?download=${encodeURIComponent(b.name)}`}
                          download={b.name}
                          className="text-xs text-hs-text-muted hover:text-hs-accent-hover transition-colors"
                        >
                          {t('settings.dataPage.configBackups.download')}
                        </a>
                        <button
                          onClick={() => handleRestoreConfigBackup(b.name, what, when)}
                          className="text-xs text-hs-text-muted hover:text-hs-accent-hover transition-colors"
                        >
                          {t('settings.dataPage.configBackups.restore')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {restoreStatus && (
              <p
                className={`text-xs mt-2 ${
                  restoreStatus.kind === 'error'
                    ? 'text-hs-danger'
                    : restoreStatus.kind === 'progress'
                      ? 'text-hs-text-faint'
                      : 'text-hs-success'
                }`}
                aria-live="polite"
                role={restoreStatus.kind === 'error' ? 'alert' : undefined}
              >
                {restoreStatus.message}
              </p>
            )}
          </div>
          </QuietRow>

          {status && (
            <QuietRow icon={Link2} title={t(`${K}.link.name`)} summary={linkSummary} {...rowProps('link')}>
              <LinkCard status={status} backup={backup} when={when} />
            </QuietRow>
          )}

          {/* Share layout: the screens' look, without the family's data */}
          <QuietRow
            icon={LayoutGrid}
            title={t('settings.dataPage.groups.layouts.title')}
            summary={t('settings.dataPage.groups.layouts.description')}
            {...rowProps('layouts')}
          >
            <FieldHint className="mb-3">
              {t('settings.dataPage.shareLayout.description')}
            </FieldHint>
            <div className="flex items-center gap-3">
              <Button
                variant="secondary"
                onClick={() => setShowExportModal(true)}
                data-field-id="data.shareLayoutExport"
              >
                {t('settings.dataPage.shareLayout.exportButton')}
              </Button>
              <Button
                variant="secondary"
                onClick={openFilePicker}
                data-field-id="data.shareLayoutImport"
              >
                {t('settings.dataPage.shareLayout.importButton')}
              </Button>
            </div>
          </QuietRow>
        </QuietRows>
      </div>

      {/* Hidden file inputs: separate for layout import and full restore */}
      <input
        ref={layoutInputRef}
        type="file"
        accept=".json"
        className="hidden"
        onChange={handleFileChange}
      />
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,.zip,.hsbackup,application/zip"
        data-testid="backup-restore-input"
        className="hidden"
        onChange={handleBackupRestore}
      />

      {/* Modals */}
      {showExportModal && (
        <LayoutExportModal onClose={() => setShowExportModal(false)} />
      )}
      {importLayout && (
        <LayoutImportModal
          layout={importLayout}
          onClose={() => setImportLayout(null)}
        />
      )}
      {showExportPasswordModal && (
        <BackupPasswordModal
          mode="set"
          busy={busy}
          onSubmit={async (password) => {
            setShowExportPasswordModal(false);
            await runBackupExport(password);
          }}
          onClose={() => setShowExportPasswordModal(false)}
        />
      )}
      {pickingAway && (
        <PlusBackupsWindow
          backups={away.overview?.kept?.backups ?? []}
          when={when}
          onPick={(id) => {
            setPickingAway(false);
            void restore.restoreAway(id);
          }}
          onClose={() => setPickingAway(false)}
        />
      )}
      {restore.fetching && !restore.lockedPrompt && <FetchingBackupWindow />}
      {restore.lockedPrompt && (
        <LockedBackupWindow
          wrong={restore.lockedPrompt.wrong}
          busy={busy}
          onSubmit={(secret) => void restore.submitLocked(secret)}
          onClose={restore.closeLockedPrompt}
        />
      )}
      {restore.passwordPrompt && (
        <BackupPasswordModal
          mode="enter"
          busy={busy}
          error={restore.passwordPrompt.error}
          backupOpened={restore.passwordPrompt.backupOpened}
          onUseSaved={restore.passwordPrompt.canUseSaved ? () => void restore.submitPassword({ saved: true }) : undefined}
          onSubmit={restore.submitPassword}
          onSkip={restore.restoreWithoutKeys}
          onClose={restore.closePasswordPrompt}
        />
      )}
    </>
  );
}
