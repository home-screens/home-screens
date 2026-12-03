'use client';

import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { Check } from 'lucide-react';
import { useEditorStore } from '@/stores/editor-store';
import { useEditorHouseholdTimezone } from '@/components/editor/useEditorHouseholdClock';
import { useConfirmStore } from '@/stores/confirm-store';
import { CONFIG_REVISION_HEADER } from '@/lib/config-revision';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { formatDateInTZ, formatTimeInTZ } from '@/lib/timezone';
import type { LayoutExport } from '@/types/layout-export';
import type { BackupReminderSettings } from '@/types/config';
import Button from '@/components/ui/Button';
import Toggle from '@/components/ui/Toggle';
import LayoutExportModal from '@/components/editor/LayoutExportModal';
import { useLayoutFileImport } from '@/hooks/useLayoutFileImport';
import LayoutImportModal from '@/components/editor/LayoutImportModal';
import TemplateFlow from '@/components/editor/TemplateFlow';
import BackupPasswordModal from '@/components/editor/settings/BackupPasswordModal';
import AutoBackupSection, { type AutoCopyRestore } from '@/components/editor/settings/AutoBackupSection';
import { SettingsPanel, SettingsPanelPart } from '@/components/editor/settings/shared/SettingsPanel';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { BACKUP_REMINDER_DEFAULTS, resolveBackupReminder } from '@/lib/backup-reminder';
import { lacksCustomIcons, summarizeBundle } from '@/lib/backup-summary';
import type { CredentialApplyResult } from '@/lib/backup-credentials-types';
import { attachCustomIcons, fetchCustomIconBackupSummary, getIncludeCustomIcons, setIncludeCustomIcons } from '@/lib/custom-icon-backup';
import { formatIconBytes } from '@/lib/custom-icons';
import {
  fetchPictureBackupSummary,
  getPictureBackupChoice,
  isZipBackup,
  saveBackupFile,
  setPictureBackupChoice,
  stageZipBackup,
  type PictureBackupChoice,
  type PictureBackupSummary,
} from '@/lib/picture-backup';
import { settingsHref, settingsPlaceText } from '@/lib/settings-route';
import { refreshCustomIcons } from '@/hooks/useCustomIcons';
import { usePluginStore } from '@/stores/plugin-store';
import { PLUGIN_BACKUP_NOTE_BYTES, fetchPluginBackupSummary } from '@/lib/plugin-backup';
import { householdTimeFormat } from '@/lib/clock-time';
import { describeConfigBackup, LAST_STABLE_BACKUP } from '@/lib/config-backup-label';
import { CHECKBOX_CLASS, SETTINGS_INPUT_SM_CLASS } from '@/components/ui/input-classes';
import FieldHint from '@/components/ui/FieldHint';
import Notice from '@/components/ui/Notice';
import { HubUnreachableError, refusalSentence } from '@/lib/hub-request';

interface DataSectionProps {
  onSettingsImported: () => void;
}

interface ConfigBackupFile {
  name: string;
  size: number;
  modified: string;
}

/** Recoverable credential errors from POST /api/backup: the `code` beside the
 *  server's sentence, so the client can drive the unlock modal in any language. */
const CREDENTIAL_ERROR_CODES = ['passphrase_required', 'bad_passphrase', 'invalid_credentials'] as const;
type CredentialErrorCode = (typeof CREDENTIAL_ERROR_CODES)[number];

function isCredentialErrorCode(value: unknown): value is CredentialErrorCode {
  return typeof value === 'string' && (CREDENTIAL_ERROR_CODES as readonly string[]).includes(value);
}

interface RestoreResponse {
  restored?: Record<string, boolean>;
  credentials?: CredentialApplyResult;
  /** Restored items pointing at icons the backup did not carry. */
  missingIcons?: number;
  /** Screens, day rules and slideshows pointing at library files this hub does not hold. */
  missingPictures?: number;
  /** Plugins the backup put back, and the ones the restored screens still need. */
  plugins?: { restored?: number; awaiting?: { moduleType: string; name?: string }[] };
}

// kind drives styling/role explicitly — don't sniff English prefixes from message.
type RestoreStatusKind = 'progress' | 'success' | 'error';
interface RestoreStatus {
  message: string;
  kind: RestoreStatusKind;
}

/**
 * The hub refused a restore. `sentence` is a coded refusal said in the
 * household's language, the whole story on its own ("That file isn't a
 * Home Screens backup."); `reason` is an uncoded explanation, when it gave one.
 */
class RestoreRefused extends Error {
  constructor(message: string, readonly reason: string | null, readonly sentence: string | null = null) {
    super(message);
  }
}

/**
 * The hub's own sentence when it has one; "Couldn't reach Home Screens" when
 * it could not be reached; else "Couldn't restore that backup. Try again.",
 * followed by why when the hub said.
 */
function restoreFailureText(err: unknown, summary: string, unreachable: string): string {
  if (err instanceof HubUnreachableError) return unreachable;
  if (err instanceof RestoreRefused && err.sentence) return err.sentence;
  return err instanceof RestoreRefused && err.reason ? `${summary}\n\n${err.reason}` : summary;
}

export default function DataSection({ onSettingsImported }: DataSectionProps) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const { importConfig, config, updateSettings, saveConfig, selectedScreenId } = useEditorStore();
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

  const backupInputRef = useRef<HTMLInputElement>(null);
  const [showExportModal, setShowExportModal] = useState(false);
  const [importLayout, setImportLayout] = useState<LayoutExport | null>(null);
  const { inputRef: layoutInputRef, openFilePicker, handleFileChange } =
    useLayoutFileImport(setImportLayout);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  /** Filename of the backup that just downloaded, for the confirmation line. */
  const [backupSaved, setBackupSaved] = useState<string | null>(null);
  // Said under the buttons once a restore has landed: a page that looks the
  // same as before leaves the person wondering whether anything happened.
  const [restoreFinished, setRestoreFinished] = useState(false);
  /** How many plugins the last restore could not put back; the finished line must not say everything is. */
  const [restoreAwaiting, setRestoreAwaiting] = useState(0);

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

  // Restore-side password prompt for an encrypted bundle. `pendingRestore`
  // holds the parsed bundle between the file read and a successful unlock.
  const [pendingRestore, setPendingRestore] = useState<Record<string, unknown> | null>(null);
  const [restorePasswordError, setRestorePasswordError] = useState<string | null>(null);
  /** The pending restore is an automatic backup and the hub holds the password it was locked with. */
  const [pendingHasSavedPassword, setPendingHasSavedPassword] = useState(false);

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
  // on one page — System keeps version rollback, which changes the app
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

  // Say what a restore replaces before the OS file picker takes over the
  // screen. Opening the picker first put the destructive explanation after
  // the point of no return.
  const handleRestoreClick = useCallback(async () => {
    const ok = await useConfirmStore.getState().confirm({
      title: t('settings.dataPage.restoreConfirm.title'),
      message: t('settings.dataPage.restoreConfirm.message'),
      confirmLabel: t('settings.dataPage.restoreConfirm.confirm'),
      variant: 'danger',
    });
    if (ok) backupInputRef.current?.click();
  }, [t]);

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

  // Finish a successful restore. Reloading the server-authoritative config
  // (rather than hydrating from the upload) is what runs migrate-on-boot;
  // hydrating directly would leave the editor on a pre-migration shape until
  // the next save.
  const finishRestore = useCallback(async (result: RestoreResponse) => {
    const credentials = result.credentials;
    const notices: string[] = [];
    if (result.missingIcons) notices.push(tCore('customIcons.backup.missing'));
    if (result.missingPictures) notices.push(tCore('pictureBackup.restoreMissing'));
    const awaiting = result.plugins?.awaiting ?? [];
    if (awaiting.length > 0) {
      const names = awaiting.map((row) => row.name).filter((name): name is string => !!name);
      // Named only when every one is known: "2 plugins: Home Assistant" would read as a miscount.
      notices.push(names.length === awaiting.length
        ? t('settings.dataPage.restore.pluginsAwaiting', { count: awaiting.length, names: names.join(', ') })
        : t('settings.dataPage.restore.pluginsAwaitingUnnamed', { count: awaiting.length }));
    }
    setRestoreAwaiting(awaiting.length);
    // The plugins that did come back are on the hub now; the editor loads them.
    void usePluginStore.getState().loadPlugins('editor');
    if (credentials?.skipped.includes('auth.ipRestrictAccess')) {
      notices.push(t('settings.dataPage.restore.ipRulesNotRestored', { place: settingsPlaceText(tCore, 'security') }));
    }
    if (credentials?.skipped.includes('auth')) {
      notices.push(t('settings.dataPage.restore.loginNotRestored'));
    }

    // Restoring auth.json swapped the cookie secret, which just invalidated
    // the session cookie this tab is holding. Any follow-up fetch would 401
    // into a confusing half-loaded editor, so send the user to /login instead
    // of reloading the config.
    if (credentials?.applied.includes('auth')) {
      await useConfirmStore.getState().alert(
        [t('settings.dataPage.restore.signInAgain'), ...notices].join('\n\n'),
        t('settings.dataPage.restore.completeTitle'),
      );
      window.location.assign('/login');
      return;
    }

    if (notices.length > 0) {
      await useConfirmStore.getState().alert(
        notices.join('\n\n'),
        t('settings.dataPage.restore.completeTitle'),
      );
    }

    // Throw rather than skip on a bad response. `editorFetch` only throws on
    // 401, so an `if (configRes.ok)` guard would swallow a 500 and leave the
    // editor quietly showing pre-restore config with no sign anything was
    // wrong. The caller turns this into "restored, but couldn't reload".
    const configRes = await editorFetch('/api/config');
    if (!configRes.ok) throw new Error(`HTTP ${configRes.status}`);
    // The revision comes along so the follow-up save is not refused as a
    // conflict with the restore itself.
    importConfig(JSON.stringify(await configRes.json()), configRes.headers.get(CONFIG_REVISION_HEADER));
    onSettingsImported();
    setRestoreFinished(true);
    // The restored screens use other pictures than the ones the labels counted.
    void fetchPictureBackupSummary(editorFetch).then(setPictureSummary);
  }, [importConfig, onSettingsImported, t, tCore]);

  /**
   * Shared restore path for legacy raw-config uploads and bundles alike.
   * Resolves to a credential error code when the server needs a password (or
   * got the wrong one) — those are recoverable and drive the unlock modal
   * rather than failing the whole restore.
   */
  const postBackupAndReload = useCallback(async (
    bundle: Record<string, unknown>,
    password?: string,
  ): Promise<CredentialErrorCode | null> => {
    let result: RestoreResponse;
    setRestoreFinished(false);
    setBackupBusy(true);
    try {
      const body = password ? { ...bundle, _passphrase: password } : bundle;
      const res = await editorFetch('/api/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        // A backup with icons is large, and a restore cut off after the hub
        // had committed it would say it failed.
        timeoutMs: null,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (res.status === 400 && isCredentialErrorCode(data?.code)) return data.code;
        // The hub says which file and which entry it could not accept, and
        // what to do about it: that goes to the person, not just "failed".
        throw new RestoreRefused(`HTTP ${res.status}`, typeof data?.error === 'string' ? data.error : null, refusalSentence(data, tCore));
      }
      result = await res.json();
      void refreshCustomIcons();
    } finally {
      setBackupBusy(false);
    }

    // Deliberately outside the block above. Everything past this point has
    // already been committed on the server, so a failure here is a reload
    // problem, not a failed restore — reporting it as one would tell the user
    // nothing happened to a device that has just been rewritten.
    try {
      await finishRestore(result);
    } catch (err) {
      if (isSessionExpired(err)) throw err;
      useConfirmStore.getState().alert(t('settings.dataPage.restore.reloadFailed'));
    }
    return null;
  }, [finishRestore, t, tCore]);

  const handleBackupRestore = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    // What the file holds decides the prompts: a JSON backup is read here,
    // a zip is put on the hub first (`POST /api/backup/upload`) and the
    // hub says what is inside, so the pictures travel once and the restore
    // itself posts only the archive's id.
    let bundle: Record<string, unknown>;
    let lacksIcons: boolean;
    let hasCredentials: boolean;
    let credentialsEncrypted: boolean;
    if (isZipBackup(file)) {
      setBackupBusy(true);
      try {
        const staged = await stageZipBackup(file, editorFetch);
        bundle = { _archive: staged.id };
        lacksIcons = lacksCustomIcons(staged);
        hasCredentials = staged.hasCredentials;
        credentialsEncrypted = staged.credentialsEncrypted;
        if (staged.pictures.count > 0) {
          const ok = await useConfirmStore.getState().confirm({
            message: tCore('pictureBackup.restoreConfirm', { count: staged.pictures.count, size: formatIconBytes(staged.pictures.bytes, formattingLocale) }),
            confirmLabel: tCore('pictureBackup.restoreConfirmButton'),
            variant: 'danger',
          });
          if (!ok) return;
        }
      } catch (err) {
        if (isSessionExpired(err)) return;
        // The hub's coded answer (not a backup, no room), a hub out of reach, or the usual words.
        useConfirmStore.getState().alert(err instanceof HubUnreachableError
          ? tCore('refusals.unreachable')
          : refusalSentence(err, tCore) ?? t('settings.dataPage.alerts.restoreBackupFailed'));
        return;
      } finally {
        setBackupBusy(false);
      }
    } else {
      try {
        // Validate JSON parses (the API enforces shape — we only need to see
        // whether this bundle carries a credential section, and whether it is
        // locked, before deciding what to prompt for).
        bundle = JSON.parse(await file.text());
        if (!bundle || typeof bundle !== 'object') throw new Error('not an object');
      } catch {
        useConfirmStore.getState().alert(tCore('refusals.backup.notABackup'));
        return;
      }
      const summary = summarizeBundle(bundle, null);
      lacksIcons = lacksCustomIcons(summary);
      hasCredentials = summary.hasCredentials;
      credentialsEncrypted = summary.credentialsEncrypted;
    }

    // A backup made with its pictures left out, from a household that used
    // some: say so before it replaces anything, not after.
    if (lacksIcons) {
      const ok = await useConfirmStore.getState().confirm({
        message: tCore('customIcons.backup.restoreNoIcons'),
        confirmLabel: t('settings.dataPage.restore.restoreAnyway'),
        variant: 'danger',
      });
      if (!ok) return;
    }

    if (hasCredentials) {
      if (credentialsEncrypted) {
        setRestorePasswordError(null);
        setPendingHasSavedPassword(false);
        setPendingRestore(bundle);
        return;
      }
      const ok = await useConfirmStore.getState().confirm({
        title: t('settings.dataPage.restore.plaintextTitle'),
        message: t('settings.dataPage.restore.plaintextMessage'),
        confirmLabel: t('settings.dataPage.restore.plaintextConfirm'),
        variant: 'danger',
      });
      if (!ok) return;
    }

    try {
      const code = await postBackupAndReload(bundle);
      // The server rejects a credential section the client's cheaper
      // `isEncryptedEnvelope` check let through — a hand-edited file, a
      // truncated download. Without this the restore would just stop, with no
      // message and nothing changed.
      if (code === 'passphrase_required') {
        setRestorePasswordError(null);
        setPendingHasSavedPassword(false);
        setPendingRestore(bundle);
        return;
      }
      if (code) {
        useConfirmStore.getState().alert(t('settings.dataPage.restore.damagedKeys'));
      }
    } catch (err) {
      if (isSessionExpired(err)) return;
      useConfirmStore.getState().alert(restoreFailureText(err, t('settings.dataPage.alerts.restoreBackupFailed'), tCore('refusals.unreachable')));
    }
  }, [formattingLocale, postBackupAndReload, t, tCore]);

  const handleRestorePassword = useCallback(async (password: string | { saved: true }) => {
    if (!pendingRestore) return;
    const useSaved = typeof password !== 'string';
    try {
      const code = useSaved
        ? await postBackupAndReload({ ...pendingRestore, _useSavedPassword: true })
        : await postBackupAndReload(pendingRestore, password);
      if (code === 'bad_passphrase' || code === 'passphrase_required') {
        setRestorePasswordError(useSaved
          ? t('settings.dataPage.restore.savedPasswordWrong')
          : t('settings.dataPage.restore.wrongPassword'));
        return;
      }
      if (code === 'invalid_credentials') {
        setRestorePasswordError(t('settings.dataPage.restore.damagedKeys'));
        return;
      }
      setPendingRestore(null);
    } catch (err) {
      setPendingRestore(null);
      if (isSessionExpired(err)) return;
      useConfirmStore.getState().alert(restoreFailureText(err, t('settings.dataPage.alerts.restoreBackupFailed'), tCore('refusals.unreachable')));
    }
  }, [pendingRestore, postBackupAndReload, t, tCore]);

  // The escape hatch that keeps a forgotten password from costing the whole
  // restore: drop the credential section and restore everything else.
  const handleRestoreWithoutKeys = useCallback(async () => {
    if (!pendingRestore) return;
    // A staged zip's or a kept copy's bundle is on the hub, which drops the section itself.
    const { credentials: _dropped, ...withoutCredentials } = pendingRestore;
    if (pendingRestore._archive !== undefined || pendingRestore._auto !== undefined) withoutCredentials._withoutKeys = true;
    setPendingRestore(null);
    try {
      await postBackupAndReload(withoutCredentials);
    } catch (err) {
      if (isSessionExpired(err)) return;
      useConfirmStore.getState().alert(restoreFailureText(err, t('settings.dataPage.alerts.restoreBackupFailed'), tCore('refusals.unreachable')));
    }
  }, [pendingRestore, postBackupAndReload, t, tCore]);

  /**
   * Restore an automatic backup kept on the hub. It is already confirmed
   * (with its date and pictures) where it was picked; from here it runs the
   * same prompts and the same post as a file from the computer, with the
   * copy's name in place of the file.
   */
  const handleRestoreAutoCopy = useCallback(async ({ copy, summary, hasSavedPassword }: AutoCopyRestore) => {
    const bundle: Record<string, unknown> = { _auto: copy.name };
    if (summary.usesCustomIcons && !summary.hasCustomIcons) {
      const ok = await useConfirmStore.getState().confirm({
        message: tCore('customIcons.backup.restoreNoIcons'),
        confirmLabel: t('settings.dataPage.restore.restoreAnyway'),
        variant: 'danger',
      });
      if (!ok) return;
    }
    if (summary.hasCredentials && summary.credentialsEncrypted) {
      setRestorePasswordError(null);
      setPendingHasSavedPassword(hasSavedPassword);
      setPendingRestore(bundle);
      return;
    }
    try {
      const code = await postBackupAndReload(bundle);
      if (code === 'passphrase_required') {
        setRestorePasswordError(null);
        setPendingHasSavedPassword(hasSavedPassword);
        setPendingRestore(bundle);
        return;
      }
      if (code) useConfirmStore.getState().alert(t('settings.dataPage.restore.damagedKeys'));
    } catch (err) {
      if (isSessionExpired(err)) return;
      useConfirmStore.getState().alert(restoreFailureText(err, t('settings.dataPage.alerts.restoreBackupFailed'), tCore('refusals.unreachable')));
    }
  }, [postBackupAndReload, t, tCore]);

  return (
    <>
      <div className="space-y-4">
        {/* Save or restore a file: the backup made by hand, and the reminder to make one */}
        <SettingsPanel title={t('settings.dataPage.groups.file.title')} description={t('settings.dataPage.fullBackup.description')}>
          <SettingsPanelPart>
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
                      {tCore('customIcons.backup.includeWithSize', { size: formatIconBytes(iconSummary.bytes) })}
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
                disabled={backupBusy}
                data-field-id="data.fullBackupExport"
              >
                {backupBusy ? t('settings.dataPage.fullBackup.working') : t('settings.dataPage.fullBackup.backupButton')}
              </Button>
              <Button
                variant="secondary"
                onClick={handleRestoreClick}
                disabled={backupBusy}
                data-field-id="data.fullBackupRestore"
              >
                {t('settings.dataPage.fullBackup.restoreButton')}
              </Button>
            </div>

            {backupSaved && (
              <p className="mt-2 text-xs text-hs-success" aria-live="polite">
                {t('settings.dataPage.fullBackup.savedTo', { filename: backupSaved })}
              </p>
            )}
            {restoreFinished && (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-hs-success" aria-live="polite" data-testid="restore-finished">
                <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {restoreAwaiting > 0
                  ? t('settings.dataPage.restore.finishedPluginsAwaiting', { count: restoreAwaiting })
                  : t('settings.dataPage.restore.finished')}
              </p>
            )}
          </SettingsPanelPart>

          <SettingsPanelPart heading={t('settings.dataPage.backupReminder.heading')}>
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
          </SettingsPanelPart>
        </SettingsPanel>

        <AutoBackupSection
          pictureSummary={pictureSummary}
          restoreBusy={backupBusy}
          onRestoreCopy={handleRestoreAutoCopy}
        />

        {/* Undo an update: the snapshots the upgrade pipeline takes before each update */}
        <SettingsPanel
          title={t('settings.dataPage.groups.update.title')}
          description={t('settings.dataPage.configBackups.description')}
          data-field-id="data.configBackups"
        >
          <div>
            {configBackups.length === 0 ? (
              <FieldHint>
                {t('settings.dataPage.configBackups.empty')}
              </FieldHint>
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {configBackups.map((b) => {
                  const what = backupLabel(b.name);
                  const when = backupWrittenAt(b.modified);
                  const size = t('settings.dataPage.configBackups.sizeKb', {
                    size: (b.size / 1024).toLocaleString(formattingLocale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
                  });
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
        </SettingsPanel>

        {/* Layouts and templates: the screens' look, without the family's data */}
        <SettingsPanel title={t('settings.dataPage.groups.layouts.title')} description={t('settings.dataPage.groups.layouts.description')}>
          <SettingsPanelPart heading={t('settings.dataPage.shareLayout.heading')}>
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
          </SettingsPanelPart>

          <SettingsPanelPart heading={t('settings.dataPage.templates.heading')}>
            <FieldHint className="mb-3">
              {t('settings.dataPage.templates.description')}
            </FieldHint>
            <Button
              variant="secondary"
              onClick={() => setShowTemplatePicker(true)}
              data-field-id="data.templatesBrowse"
            >
              {t('settings.dataPage.templates.browseButton')}
            </Button>
          </SettingsPanelPart>
        </SettingsPanel>
      </div>

      {/* Hidden file inputs — separate for layout import and full restore */}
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
        accept=".json,.zip,application/zip"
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
      <TemplateFlow
        open={showTemplatePicker}
        onClose={() => setShowTemplatePicker(false)}
        replaceEmptyScreenId={selectedScreenId ?? undefined}
      />
      {showExportPasswordModal && (
        <BackupPasswordModal
          mode="set"
          busy={backupBusy}
          onSubmit={async (password) => {
            setShowExportPasswordModal(false);
            await runBackupExport(password);
          }}
          onClose={() => setShowExportPasswordModal(false)}
        />
      )}
      {pendingRestore && (
        <BackupPasswordModal
          mode="enter"
          busy={backupBusy}
          error={restorePasswordError}
          onUseSaved={pendingRestore._auto !== undefined && pendingHasSavedPassword ? () => void handleRestorePassword({ saved: true }) : undefined}
          onSubmit={handleRestorePassword}
          onSkip={handleRestoreWithoutKeys}
          onClose={() => setPendingRestore(null)}
        />
      )}
    </>
  );
}
