'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { getThemeChoice, setThemeChoice, type ThemeChoice } from '@/lib/theme';
import { formatUptime } from '@/lib/time-format';
import { formatDateInTZ } from '@/lib/timezone';
import { editorFetch } from '@/lib/editor-fetch';
import { HubUnreachableError, publicFetch, refusalSentence } from '@/lib/hub-request';
import { settingsPlaceText } from '@/lib/settings-route';
import { useFormattingLocale, useTranslate } from '@/i18n';
import type { SystemStats } from '@/lib/system-stats-types';
import ConfirmSheet from './ConfirmSheet';
import FormOverlay from './FormOverlay';
import PhoneFamilyManager from '@/components/family/PhoneFamilyManager';
import { ChevronRight, ImagePlus, KeyRound, Lock, LogOut, QrCode, Users } from 'lucide-react';
import CustomIconsOverlay from './CustomIconsOverlay';
import SlideUpSheet from './SlideUpSheet';
import AppSettingsRow from './AppSettingsRow';
import KidViewRow from './KidViewRow';
import SheetRow from './SheetRow';
import PhoneSwitch from './PhoneSwitch';
import PrimaryButton from './PrimaryButton';
import GrownUpCodeSetSheet from './GrownUpCodeSetSheet';
import SharePhoneSheet from './SharePhoneSheet';
import { segmentStyle } from './remote-styles';
import { showToast } from '../remote-toast';
import { useHouseholdTimezone } from '../household-clock';
import { usePhoneSignIn } from '../phone-sign-in';
import { fetchCustomIconBackupSummary, getIncludeCustomIcons, setIncludeCustomIcons } from '@/lib/custom-icon-backup';
import { formatIconBytes } from '@/lib/custom-icons';
import { NO_COPY_CODE } from '@/lib/backup-restore-flow';
import { lacksCustomIcons, looksLikeBackup, summarizeBundle } from '@/lib/backup-summary';
import {
  fetchPictureBackupSummary,
  getPictureBackupChoice,
  isLockedBackup,
  isZipBackup,
  nextPictureBackupChoice,
  setPictureBackupChoice,
  stageZipBackup,
  type PictureBackupChoice,
  type PictureBackupSummary,
} from '@/lib/picture-backup';
import { refreshCustomIcons, useCustomIcons } from '@/hooks/useCustomIcons';

export type PowerAction = 'restart-service' | 'reboot';

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  onBackup: () => Promise<boolean>;
  backupBusy: boolean;
  /** The last backup went without the family's icons (they could not be read). */
  backupIconsLeftOut?: boolean;
  /** The last backup went without the library pictures (the zip could not be made). */
  backupPicturesLeftOut?: boolean;
  /** Names of the plugins the last backup listed without their files (they did not fit). */
  backupPluginsLeftOut?: string[];
  /**
   * The user confirmed a restart or reboot of the hub and it was sent. The
   * parent closes this sheet and shows the reconnecting state: the silence
   * that follows is expected, not a lost connection.
   */
  onPowerAction: (action: PowerAction) => void;
  /**
   * Opened by typing the password for "More settings": it opens on the rows
   * that unlocked, which are otherwise below the fold.
   */
  startAtUnlocked?: boolean;
}

/**
 * The full-screen Family screen. Opened from the Settings sheet's Family row
 * and from the Lists tab's item sheet when the roster is empty: over a sheet
 * either way, so it is on the rung over one.
 */
export function FamilySettingsView({ onBack }: { onBack: () => void }) {
  const t = useTranslate('core');
  const tRemote = useTranslate('remote');
  // A full-screen form like every other: Back, the Back gesture and Escape
  // all come from FormOverlay.
  return (
    <FormOverlay title={t('family.title')} onBack={onBack} layer="sheetOverSheet">
      <p style={{ margin: '0 0 20px', fontSize: 14, lineHeight: 1.45, color: 'var(--hs-text-muted)' }}>{tRemote('settingsSheet.family.description')}</p>
      <PhoneFamilyManager />
    </FormOverlay>
  );
}

function UsageBar({ used, total, label, color }: { used: number; total: number; label: string; color: string }) {
  const pct = total > 0 ? Math.round((used / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3 py-2.5">
      <span className="text-[13px] text-hs-text-muted w-14 shrink-0">{label}</span>
      <div className="flex-1 h-1.5 bg-hs-border rounded-full overflow-hidden">
        <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="text-xs text-hs-text-faint w-10 text-right tabular-nums shrink-0">{pct}%</span>
    </div>
  );
}

export default function SettingsSheet({ open, onClose, onBackup, backupBusy, backupIconsLeftOut = false, backupPicturesLeftOut = false, backupPluginsLeftOut = [], onPowerAction, startAtUnlocked = false }: SettingsSheetProps) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const locale = useFormattingLocale();
  const timezone = useHouseholdTimezone();
  // Signed in with the phone's own key, the hub refuses backups, the grown-up
  // code and restarting, so a row to the password stands in for them.
  const { inApp, byKey, kidViewWithPin } = usePhoneSignIn();
  const [familyOpen, setFamilyOpen] = useState(false);
  const [iconsOpen, setIconsOpen] = useState(false);
  const { icons } = useCustomIcons();
  const [iconSummary, setIconSummary] = useState<{ count: number; bytes: number } | null>(null);
  const [includeIcons, setIncludeIcons] = useState(true);
  /** Restored items pointing at icons that were not in the backup. */
  const [missingIcons, setMissingIcons] = useState(0);
  /** Screens pointing at library pictures this hub does not hold after the restore. */
  const [missingPictures, setMissingPictures] = useState(0);
  /** Plugins the restored screens need that the backup could not put back. */
  const [awaitingPlugins, setAwaitingPlugins] = useState(0);
  // Which library pictures the backup carries, remembered like the icons switch.
  const [pictureChoice, setPictureChoiceState] = useState<PictureBackupChoice>('used');
  const [pictureSummary, setPictureSummary] = useState<PictureBackupSummary | null>(null);
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backupDone, setBackupDone] = useState(false);
  const [themeChoice, setTheme] = useState<ThemeChoice>('dark');
  // Which power action is waiting on its confirm sheet, if any.
  const [confirmPower, setConfirmPower] = useState<PowerAction | null>(null);

  // Restore state machine: idle → confirming (the question is open) → busy → done/invalid-file/restore-failed
  /** Why staging a zip failed, in the family's words, when it was not simply a bad file. */
  const [restoreProblem, setRestoreProblem] = useState<string | null>(null);
  const [restoreState, setRestoreState] = useState<'idle' | 'confirming' | 'confirming-without-copy' | 'busy' | 'done' | 'done-without-keys' | 'invalid-file' | 'locked-file' | 'restore-failed'>('idle');
  const restoreDataRef = useRef<string | null>(null);
  /** True when the selected bundle carried keys this sheet chose not to apply. */
  const credentialsSkippedRef = useRef(false);
  /** The chosen bundle points at pictures it does not carry. */
  const restoreLacksIconsRef = useRef(false);
  /** Pictures and their size in the chosen zip, for the confirming line. */
  const restorePicturesRef = useRef<{ count: number; bytes: number } | null>(null);
  /** When the chosen backup was made, for the question. */
  const restoreSavedAtRef = useRef<string | null>(null);
  /** The hub could not keep a copy of how things were before the restore. */
  const [picturesKept, setPicturesKept] = useState(0);
  const [picturesNotInBackup, setPicturesNotInBackup] = useState(false);
  const [noRoomForCopy, setNoRoomForCopy] = useState(false);
  const restoreInputRef = useRef<HTMLInputElement>(null);

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await editorFetch('/api/system/stats');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setStats(await res.json());
    } catch {
      setError(t('settingsSheet.system.errorFailedToLoad'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  // The hub-wide wait after too many wrong grown-up codes, which this
  // signed-in phone may end: whole minutes left when the sheet opened.
  const [lockedMinutes, setLockedMinutes] = useState(0);
  const [lockState, setLockState] = useState<'idle' | 'busy' | 'failed'>('idle');
  // Whether a grown-up code is set, for its row; null until the hub answers.
  const [codeSet, setCodeSet] = useState<boolean | null>(null);
  const [codeSheetOpen, setCodeSheetOpen] = useState(false);
  // Whether Home Screens asks for a password: the share sheet says so, and
  // only then is there anything to sign out of. Null until it has answered.
  const [passwordSet, setPasswordSet] = useState<boolean | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [signOutState, setSignOutState] = useState<'idle' | 'asking' | 'busy'>('idle');
  const readPasswordSet = useCallback(() => {
    publicFetch('/api/auth/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((status: { authEnabled?: boolean } | null) => setPasswordSet(status ? status.authEnabled === true : null))
      .catch(() => setPasswordSet(null));
  }, []);
  const signOut = async () => {
    setSignOutState('busy');
    try {
      const res = await editorFetch('/api/auth/logout', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // A fresh load, so nothing this phone was showing stays on screen.
      window.location.href = '/login?from=%2Fremote';
    } catch {
      setSignOutState('idle');
      showToast(t('settingsSheet.thisPhone.signOut.failed'), 'error');
    }
  };
  const readCodeLock = useCallback(() => {
    editorFetch('/api/grown-up-code')
      .then((res) => (res.ok ? res.json() : null))
      .then((status: { set?: boolean; lockedSeconds?: number } | null) => {
        setLockedMinutes(status?.lockedSeconds ? Math.ceil(status.lockedSeconds / 60) : 0);
        setCodeSet(status ? status.set === true : null);
      })
      .catch(() => setLockedMinutes(0));
  }, []);
  const clearCodeLock = async () => {
    setLockState('busy');
    try {
      const res = await editorFetch('/api/grown-up-code/unlock', { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setLockedMinutes(0);
      setLockState('idle');
    } catch {
      setLockState('failed');
    }
  };

  // Re-fetch stats each time the sheet opens; reset data action states
  useEffect(() => {
    if (open && !loading) fetchStats();
    if (open) {
      if (!byKey) readCodeLock();
      readPasswordSet();
      setLockState('idle');
      setShareOpen(false);
      setSignOutState('idle');
      setFamilyOpen(false);
      setIconsOpen(false);
      setBackupDone(false);
      setMissingIcons(0);
      setMissingPictures(0);
      setPicturesKept(0);
      setPicturesNotInBackup(false);
      setIncludeIcons(getIncludeCustomIcons());
      setPictureChoiceState(getPictureBackupChoice());
      if (!byKey) {
        void fetchCustomIconBackupSummary(editorFetch).then(setIconSummary);
        void fetchPictureBackupSummary(editorFetch).then(setPictureSummary);
      }
      void refreshCustomIcons();
      setConfirmPower(null);
      setRestoreState('idle');
      restoreDataRef.current = null;
      setTheme(getThemeChoice());
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- fetchStats and loading are intentionally excluded; we want to trigger on open, not re-trigger when stats load

  const handleBackup = async () => {
    const ok = await onBackup();
    if (ok) setBackupDone(true);
  };

  const cyclePictureChoice = () => {
    const next = nextPictureBackupChoice(pictureChoice);
    setPictureChoiceState(next);
    setPictureBackupChoice(next);
  };

  /** A good file is in hand: ask before it replaces anything, as every other replace on the phone does. */
  const armRestore = (data: Record<string, unknown>) => {
    restoreDataRef.current = JSON.stringify(data);
    setRestoreState('confirming');
  };

  const cancelRestore = () => {
    setRestoreState('idle');
    restoreDataRef.current = null;
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    restorePicturesRef.current = null;
    setRestoreProblem(null);
    if (await isLockedBackup(file)) {
      // One of ours, but opening it takes a password question this sheet does not have.
      input.value = '';
      setRestoreState('locked-file');
      return;
    }
    if (isZipBackup(file)) {
      // The zip goes to the hub once; the hub says what is inside, and the
      // restore then posts only its id. Keys are dropped the way they are
      // for a JSON backup, by the hub this time.
      input.value = '';
      setRestoreState('busy');
      stageZipBackup(file, editorFetch).then((staged) => {
        credentialsSkippedRef.current = staged.hasCredentials;
        restoreLacksIconsRef.current = lacksCustomIcons(staged);
        restoreSavedAtRef.current = staged.savedAt ?? null;
        restorePicturesRef.current = staged.pictures.count > 0 ? staged.pictures : null;
        armRestore({ _archive: staged.id, ...(staged.hasCredentials ? { _withoutKeys: true } : {}) });
      }).catch((err: unknown) => {
        // Only the hub can say the file is not a backup; a hub out of reach is not the file's fault.
        setRestoreProblem(err instanceof HubUnreachableError
          ? tCore('refusals.unreachable')
          : refusalSentence(err, tCore) ?? t('settingsSheet.data.restore.failedLabel'));
        setRestoreState('restore-failed');
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result as string);
        // Validate: must be a bundle or a legacy config
        if (!looksLikeBackup(data)) {
          setRestoreState('invalid-file');
          return;
        }
        // A bundle can carry an opt-in credential section, and an encrypted
        // one needs a password prompt this sheet deliberately doesn't have:
        // /remote manages data, the editor manages setup. Drop the section and
        // restore everything else, then say so, rather than dead-ending on a
        // `passphrase_required` the user can't act on from a phone.
        const summary = summarizeBundle(data, null);
        credentialsSkippedRef.current = summary.hasCredentials;
        // A backup made with its icons left out, from a household that
        // used some: say so before it replaces anything.
        restoreLacksIconsRef.current = lacksCustomIcons(summary);
        restoreSavedAtRef.current = summary.savedAt ?? null;
        if (credentialsSkippedRef.current) delete data.credentials;

        armRestore(data);
      } catch {
        setRestoreState('invalid-file');
      }
    };
    reader.readAsText(file);
    input.value = '';
  };

  const handleRestoreConfirm = async ({ withoutCopy = false } = {}) => {
    if (!restoreDataRef.current) return;
    setRestoreState('busy');
    try {
      const res = await editorFetch('/api/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: withoutCopy ? JSON.stringify({ ...JSON.parse(restoreDataRef.current), _withoutCopy: true }) : restoreDataRef.current,
        // A backup with icons is large, and a restore cut off after the hub
        // had committed it would say it failed.
        timeoutMs: null,
      });
      if (!res.ok) {
        const refused = await res.json().catch(() => ({}));
        // Nothing has been replaced yet: go on without a copy to go back to?
        if (refused?.code === NO_COPY_CODE) {
          setNoRoomForCopy(refused.noRoom === true);
          setRestoreState('confirming-without-copy');
          return;
        }
        setRestoreProblem(refusalSentence(refused, tCore));
        setRestoreState('restore-failed');
        return;
      }
      const result = (await res.json().catch(() => ({}))) as { missingIcons?: number; missingPictures?: number; pictures?: { keptBeside?: number }; picturesNotInBackup?: boolean; plugins?: { awaiting?: unknown[] } };
      setMissingIcons(result.missingIcons ?? 0);
      setMissingPictures(result.missingPictures ?? 0);
      setPicturesKept(result.pictures?.keptBeside ?? 0);
      setPicturesNotInBackup(result.picturesNotInBackup === true);
      setAwaitingPlugins(result.plugins?.awaiting?.length ?? 0);
      void refreshCustomIcons();
      setRestoreState(credentialsSkippedRef.current ? 'done-without-keys' : 'done');
      restoreDataRef.current = null;
    } catch (err) {
      // A hub out of reach says so; anything else keeps the usual words.
      setRestoreProblem(err instanceof HubUnreachableError ? tCore('refusals.unreachable') : null);
      setRestoreState('restore-failed');
    }
  };

  const sendPower = async (action: PowerAction) => {
    setConfirmPower(null);
    let res: Response;
    try {
      res = await editorFetch('/api/system/power', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
    } catch {
      // No answer at all: the server may already be on its way down.
      onPowerAction(action);
      return;
    }
    if (!res.ok) {
      // The hub said no. Showing "restarting" here promised a restart that
      // was never going to happen.
      const data: unknown = await res.json().catch(() => null);
      showToast(refusalSentence(data, tCore) ?? tCore('refusals.failed'));
      return;
    }
    onPowerAction(action);
  };

  // Again once the grown-up code's row is in above, which pushes the rest down.
  const unlockedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open && startAtUnlocked && !byKey) unlockedRef.current?.scrollIntoView({ block: 'start' });
  }, [open, startAtUnlocked, byKey, codeSet]);

  // What to do with a locked backup is said below the row that was tapped,
  // which may be the last one showing in the sheet.
  const restoreRowRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (restoreState === 'locked-file') restoreRowRef.current?.scrollIntoView({ block: 'center' });
  }, [restoreState]);

  return (
    <>
      <SlideUpSheet
        open={open}
        onClose={onClose}
        title={t('settingsSheet.title')}
        closeLabel={t('settingsSheet.closeAriaLabel')}
        maxHeight="70dvh"
        covered={familyOpen || iconsOpen || shareOpen}
      >
        {/* First, because handing the phone to a child is done in a hurry. */}
        {inApp && <div className="px-5 pb-3"><KidViewRow withPin={kidViewWithPin} onOpen={onClose} /><AppSettingsRow onOpen={onClose} /></div>}
        {lockedMinutes > 0 && (
          <div className="px-5">
            <div
              data-testid="grown-up-lock-card"
              style={{
                margin: '0 0 20px', padding: '14px 16px', borderRadius: 14,
                border: '1px solid color-mix(in srgb, var(--hs-warning) 45%, transparent)',
                background: 'color-mix(in srgb, var(--hs-warning) 12%, transparent)',
              }}
            >
              <b style={{ display: 'block', fontSize: 15, color: 'var(--hs-text-primary)' }}>{tCore('grownUp.lockedTitle')}</b>
              <p style={{ fontSize: 13, lineHeight: 1.4, marginTop: 4, color: 'var(--hs-text-muted)' }}>
                {t('settingsSheet.grownUpLock.body', { count: lockedMinutes })}
              </p>
              {lockState === 'failed' && (
                <p role="alert" style={{ fontSize: 13, marginTop: 6, color: 'var(--hs-danger)' }}>{tCore('grownUp.clearFailed')}</p>
              )}
              <PrimaryButton compact busy={lockState === 'busy'} onClick={() => void clearCodeLock()} style={{ marginTop: 12 }} data-testid="grown-up-lock-clear">
                {tCore('grownUp.letThemTry')}
              </PrimaryButton>
            </div>
          </div>
        )}

        <div className="px-5 pb-5">
          <h3 className="text-xs font-semibold text-hs-text-faint uppercase tracking-wider mb-2">{t('settingsSheet.theme.heading')}</h3>
          <div className="flex gap-2">
            {(['light', 'dark', 'system'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                aria-pressed={themeChoice === opt}
                onClick={() => { setTheme(opt); setThemeChoice(opt); }}
                style={segmentStyle(themeChoice === opt)}
              >
                {opt === 'system' ? t('settingsSheet.theme.system') : opt === 'light' ? t('settingsSheet.theme.light') : t('settingsSheet.theme.dark')}
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 pb-5">
          <h3 className="text-xs font-semibold text-hs-text-faint uppercase tracking-wider mb-2">{t('settingsSheet.data.heading')}</h3>
          <SheetRow
            label={tCore('family.title')}
            description={t('settingsSheet.family.description')}
            onClick={() => setFamilyOpen(true)}
            iconBg="bg-hs-accent-soft"
            iconColor="text-hs-accent"
            icon={<Users size={18} />}
          />
          <SheetRow
            label={t('settingsSheet.share.rowLabel')}
            description={t('settingsSheet.share.rowDescription')}
            onClick={() => setShareOpen(true)}
            iconBg="bg-hs-accent-soft"
            iconColor="text-hs-accent"
            icon={<QrCode size={18} />}
            testId="remote-share-phone"
          />
          {codeSet !== null && (
            <SheetRow
              label={tCore('grownUp.title')}
              description={t(codeSet ? 'settingsSheet.grownUpCode.on' : 'settingsSheet.grownUpCode.off')}
              onClick={() => setCodeSheetOpen(true)}
              iconBg="bg-hs-warning/[0.12]"
              iconColor="text-hs-warning-ink"
              icon={<Lock size={18} />}
            />
          )}
          <SheetRow
            label={tCore('customIcons.yourIcons')}
            description={tCore('customIcons.settingsRow.description', { count: icons.length })}
            onClick={() => setIconsOpen(true)}
            iconBg="bg-hs-warning/[0.12]"
            iconColor="text-hs-warning-ink"
            icon={<ImagePlus size={18} />}
          />
          {!byKey && <>
          <div ref={unlockedRef} />
          {/* Above the Backup row it changes: read top to bottom, the row
              downloaded before anyone reached a switch placed under it. The
              whole row toggles, not just the knob. */}
          {iconSummary && iconSummary.count > 0 && (
            <PhoneSwitch
              checked={includeIcons}
              onChange={(next) => { setIncludeIcons(next); setIncludeCustomIcons(next); }}
              label={tCore('customIcons.backup.include')}
              description={includeIcons
                ? tCore('customIcons.backup.adds', { size: formatIconBytes(iconSummary.bytes, locale) })
                : tCore('customIcons.backup.leftOutWhenOff')}
              // In line with the rows' words, past the space their icons take.
              style={{ minHeight: 52, padding: '12px 0 12px 48px' }}
            />
          )}
          {pictureSummary && pictureSummary.all.count > 0 && (
            <button
              type="button"
              onClick={cyclePictureChoice}
              className="w-full flex items-center gap-3 py-3 text-left min-h-[52px]"
              data-testid="remote-backup-pictures"
            >
              <div className="w-9 shrink-0" aria-hidden />
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-hs-text-primary">{tCore('pictureBackup.phoneRow')}</div>
                {/* The state sits under the title, not in a pill beside it:
                    "Only the ones on screen · 0.2 MB" is wider than half a
                    phone in every language and pushed the title onto two lines. */}
                <div className={`text-xs mt-0.5 ${pictureChoice === 'off' ? 'text-hs-text-faint' : 'text-hs-accent-hover'}`}>
                  {pictureChoice === 'off'
                    ? tCore('pictureBackup.phoneOff')
                    : `${tCore(pictureChoice === 'used' ? 'pictureBackup.phoneUsed' : 'pictureBackup.phoneAll')} · ${formatIconBytes(pictureSummary[pictureChoice].bytes, locale)}`}
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-hs-text-faint shrink-0" strokeWidth={2} aria-hidden="true" />
            </button>
          )}
          <button
            onClick={handleBackup}
            // Left enabled when the icons or pictures were left out, so a tap tries again.
            disabled={backupBusy || (backupDone && !backupIconsLeftOut && !backupPicturesLeftOut)}
            className="flex items-center gap-3.5 py-3.5 w-full text-left transition-opacity active:opacity-70 disabled:opacity-40"
          >
            <div className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 bg-hs-warning/[0.12] text-hs-warning-ink">
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-[18px] h-[18px]">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <div className={`text-[15px] font-medium ${backupDone ? 'text-hs-success' : 'text-hs-text-primary'}`}>
                {backupDone ? t('settingsSheet.data.backup.savedLabel') : backupBusy ? t('settingsSheet.data.backup.busyLabel') : t('settingsSheet.data.backup.label')}
              </div>
              {!backupBusy && !backupDone && (
                <div className="text-xs text-hs-text-faint mt-0.5">{t('settingsSheet.data.backup.description')}</div>
              )}
              {!backupBusy && backupDone && backupIconsLeftOut && (
                <div role="status" className="text-xs text-hs-warning-ink mt-0.5">{tCore('customIcons.backup.leftOut')}</div>
              )}
              {!backupBusy && backupDone && !backupIconsLeftOut && backupPicturesLeftOut && (
                <div role="status" className="text-xs text-hs-warning-ink mt-0.5">{tCore('pictureBackup.leftOut')}</div>
              )}
              {!backupBusy && backupDone && !backupIconsLeftOut && !backupPicturesLeftOut && backupPluginsLeftOut.length > 0 && (
                <div role="status" className="text-xs text-hs-warning-ink mt-0.5">{tCore('pluginBackup.leftOut', { names: backupPluginsLeftOut.join(', ') })}</div>
              )}
            </div>
            {!backupBusy && !backupDone && (
              <ChevronRight className="w-4 h-4 text-hs-text-faint shrink-0" strokeWidth={2} aria-hidden="true" />
            )}
          </button>

          <button
            ref={restoreRowRef}
            onClick={() => restoreInputRef.current?.click()}
            disabled={restoreState === 'busy' || restoreState === 'done' || restoreState === 'done-without-keys'}
            className="flex items-center gap-3.5 py-3.5 w-full text-left transition-opacity active:opacity-70 disabled:opacity-40"
          >
            <div className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${
              restoreState === 'invalid-file' || restoreState === 'locked-file' || restoreState === 'restore-failed' ? 'bg-hs-danger/[0.12] text-hs-danger' : 'bg-hs-accent-soft text-hs-accent-hover'
            }`}>
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-[18px] h-[18px]">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <div className={`text-[15px] font-medium ${
                restoreState === 'done' || restoreState === 'done-without-keys' ? 'text-hs-success'
                : restoreState === 'invalid-file' || restoreState === 'locked-file' || restoreState === 'restore-failed' ? 'text-hs-danger'
                : 'text-hs-text-primary'
              }`}>
                {restoreState === 'busy' ? t('settingsSheet.data.restore.busyLabel')
                : restoreState === 'done' ? t('settingsSheet.data.restore.doneLabel')
                : restoreState === 'done-without-keys' ? t('settingsSheet.data.restore.doneWithoutKeysLabel')
                : restoreState === 'locked-file' ? t('settingsSheet.data.restore.lockedLabel')
                : restoreState === 'invalid-file' ? tCore('refusals.backup.notABackup')
                : restoreState === 'restore-failed' ? restoreProblem ?? t('settingsSheet.data.restore.failedLabel')
                : t('settingsSheet.data.restore.label')}
              </div>
              {(restoreState === 'idle' || restoreState === 'confirming') && (
                <div className="text-xs text-hs-text-faint mt-0.5">{t('settingsSheet.data.restore.idleDescription')}</div>
              )}
              {restoreState === 'locked-file' && (
                <div className="text-xs text-hs-text-faint mt-0.5">{t('settingsSheet.data.restore.lockedDescription', { place: settingsPlaceText(tCore, 'data') })}</div>
              )}
              {restoreState === 'done-without-keys' && (
                <div className="text-xs text-hs-text-faint mt-0.5">{t('settingsSheet.data.restore.doneWithoutKeysDescription')}</div>
              )}
            </div>
            {(restoreState === 'idle' || restoreState === 'confirming') && (
              <ChevronRight className="w-4 h-4 text-hs-text-faint shrink-0" strokeWidth={2} aria-hidden="true" />
            )}
          </button>
          <input
            ref={restoreInputRef}
            type="file"
            accept=".json,.zip,application/zip"
            className="hidden"
            onChange={handleRestoreFile}
          />
          {missingIcons > 0 && (restoreState === 'done' || restoreState === 'done-without-keys') && (
            <p role="status" className="text-sm text-hs-warning-ink border border-hs-warning/40 bg-hs-warning/10 rounded-xl px-3.5 py-3 mt-1">
              {tCore('customIcons.backup.missing')}
            </p>
          )}
          {picturesKept > 0 && (restoreState === 'done' || restoreState === 'done-without-keys') && (
            <p role="status" className="text-xs text-hs-text-secondary pl-[50px] pb-3">
              {tCore('pictureBackup.restoreKept', { count: picturesKept })}
            </p>
          )}
          {picturesNotInBackup && (restoreState === 'done' || restoreState === 'done-without-keys') && (
            <p role="status" className="text-xs text-hs-text-secondary pl-[50px] pb-3">
              {tCore('pictureBackup.restoreNoPictures')}
            </p>
          )}
          {missingPictures > 0 && (restoreState === 'done' || restoreState === 'done-without-keys') && (
            <p role="status" className="text-sm text-hs-warning-ink border border-hs-warning/40 bg-hs-warning/10 rounded-xl px-3.5 py-3 mt-1">
              {tCore('pictureBackup.phoneRestoreMissing', { place: settingsPlaceText(tCore, 'media') })}
            </p>
          )}
          {awaitingPlugins > 0 && (restoreState === 'done' || restoreState === 'done-without-keys') && (
            <p role="status" className="text-sm text-hs-warning-ink border border-hs-warning/40 bg-hs-warning/10 rounded-xl px-3.5 py-3 mt-1">
              {tCore('pluginBackup.phoneRestoreAwaiting', { count: awaitingPlugins })}
            </p>
          )}
          </>}
        </div>

        {byKey ? (
          <div className="px-5 pb-6">
            <SheetRow
              label={t('settingsSheet.withPassword.label')}
              description={t('settingsSheet.withPassword.description')}
              href="/login?from=%2Fremote%3Fsettings%3D1&needs=password"
              iconBg="bg-hs-warning/[0.12]"
              iconColor="text-hs-warning-ink"
              icon={<KeyRound size={18} />}
              testId="remote-with-password"
            />
          </div>
        ) : (
        <div className="px-5 pb-6">
          <h3 className="text-xs font-semibold text-hs-text-faint uppercase tracking-wider mb-1">{t('settingsSheet.power.heading')}</h3>

          {/* An update finished that the wall only picks up after a restart.
              Parents may never open the editor, so the phone says it too; the
              button asks through the same confirm as Restart everything below. */}
          {stats?.restartNeeded && (
            <div
              data-testid="remote-restart-needed"
              className="rounded-2xl border border-hs-accent/40 bg-hs-accent-soft p-4 mt-2 mb-2"
            >
              <div className="text-[15px] font-semibold text-hs-text-primary">{t('settingsSheet.power.restartNeeded.title')}</div>
              <div className="text-[13px] text-hs-text-muted mt-1">{t('settingsSheet.power.restartNeeded.description')}</div>
              <PrimaryButton onClick={() => setConfirmPower('reboot')} style={{ marginTop: 12 }}>
                {t('settingsSheet.power.restartNeeded.button')}
              </PrimaryButton>
            </div>
          )}

          <div className="divide-y divide-hs-border">
            <SheetRow
              label={t('settingsSheet.power.restartService.label')}
              description={stats?.capabilities?.install === 'docker'
                ? t('settingsSheet.power.restartService.dockerDescription')
                : t('settingsSheet.power.restartService.description')}
              onClick={() => setConfirmPower('restart-service')}
              iconBg="bg-hs-accent-soft"
              iconColor="text-hs-accent-hover"
              icon={
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-[18px] h-[18px]">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182" />
                </svg>
              }
            />

            {(stats?.capabilities?.restartDevice ?? true) && (
            <SheetRow
              label={t('settingsSheet.power.reboot.label')}
              description={t('settingsSheet.power.reboot.description')}
              onClick={() => setConfirmPower('reboot')}
              iconBg="bg-hs-danger/[0.12]"
              iconColor="text-hs-danger"
              icon={
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-[18px] h-[18px]">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5.636 5.636a9 9 0 1012.728 0M12 3v9" />
                </svg>
              }
            />
            )}
          </div>
        </div>
        )}

        {/* Below Power, so it is never beside a restart. With no password
            there is no sign-in to end. In the app its own settings have it. */}
        {!inApp && passwordSet && (
          <div className="px-5 pb-6">
            <h3 className="text-xs font-semibold text-hs-text-faint uppercase tracking-wider mb-1">{t('settingsSheet.thisPhone.heading')}</h3>
            <SheetRow
              label={t('settingsSheet.thisPhone.signOut.label')}
              description={t('settingsSheet.thisPhone.signOut.description')}
              onClick={() => setSignOutState('asking')}
              iconBg="bg-hs-card"
              iconColor="text-hs-text-muted"
              icon={<LogOut size={18} />}
              testId="remote-sign-out"
            />
          </div>
        )}

        {/* Last: about the computer, which few come here for. */}
        <div className="px-5 pb-6">
          <h3 className="text-xs font-semibold text-hs-text-faint uppercase tracking-wider mb-2">{t('settingsSheet.system.heading')}</h3>

          {loading ? (
            <p className="text-sm text-hs-text-faint text-center py-4">{tCore('loading')}</p>
          ) : error ? (
            <p className="text-sm text-hs-danger text-center py-4">{error}</p>
          ) : stats ? (
            <div className="space-y-0">
              {/* An install that does not own its computer's name (a container)
                  sees only a name of its own, like a random container id,
                  which is not what the home network calls the computer. */}
              {stats.capabilities?.systemSettings !== false && (
                <div className="flex justify-between text-[13px] py-1.5">
                  <span className="text-hs-text-muted">{t('settingsSheet.system.hostLabel')}</span>
                  <span className="text-hs-text-primary font-medium">{stats.os.hostname}</span>
                </div>
              )}
              <div className="flex justify-between text-[13px] py-1.5 mb-2">
                <span className="text-hs-text-muted">{t('settingsSheet.system.uptimeLabel')}</span>
                <span className="text-hs-text-primary font-medium">{formatUptime(stats.os.uptime)}</span>
              </div>
              <UsageBar used={stats.memory.used} total={stats.memory.total} label={t('settingsSheet.system.memoryLabel')} color="var(--hs-accent)" />
              <UsageBar used={stats.disk.used} total={stats.disk.total} label={t('settingsSheet.system.diskLabel')} color="var(--hs-success)" />
            </div>
          ) : null}
        </div>
      </SlideUpSheet>

      {open && familyOpen && <FamilySettingsView onBack={() => setFamilyOpen(false)} />}
      {open && codeSheetOpen && (
        <GrownUpCodeSetSheet changing={codeSet === true} layer="sheetOverSheet" onClose={() => setCodeSheetOpen(false)} onSaved={readCodeLock} />
      )}
      {open && iconsOpen && <CustomIconsOverlay onBack={() => setIconsOpen(false)} />}
      {open && shareOpen && <SharePhoneSheet passwordSet={passwordSet} onClose={() => setShareOpen(false)} />}

      {open && signOutState !== 'idle' && (
        <ConfirmSheet
          title={t('settingsSheet.thisPhone.signOut.confirmTitle')}
          description={t('settingsSheet.thisPhone.signOut.confirmBody')}
          confirmLabel={t('settingsSheet.thisPhone.signOut.confirmButton')}
          tone="primary"
          busy={signOutState === 'busy'}
          onConfirm={() => void signOut()}
          onCancel={() => setSignOutState('idle')}
        />
      )}

      {restoreState === 'confirming' && (
        <ConfirmSheet
          title={t('settingsSheet.data.restore.confirmTitle')}
          description={[
            restoreSavedAtRef.current && t('settingsSheet.data.restore.saved', {
              date: formatDateInTZ(new Date(restoreSavedAtRef.current), timezone, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }, locale),
            }),
            t('settingsSheet.data.restore.confirmingDescription'),
            restoreLacksIconsRef.current && tCore('customIcons.backup.restoreNoIcons'),
            restorePicturesRef.current && tCore('pictureBackup.restoreConfirm', { count: restorePicturesRef.current.count, size: formatIconBytes(restorePicturesRef.current.bytes, locale) }),
            restorePicturesRef.current && tCore('pictureBackup.restoreSameName'),
            tCore('confirm.backupFirst', { place: settingsPlaceText(tCore, 'data') }),
          ].filter(Boolean).join(' ')}
          confirmLabel={t('settingsSheet.data.restore.confirmButton')}
          onConfirm={() => void handleRestoreConfirm()}
          onCancel={cancelRestore}
        />
      )}

      {restoreState === 'confirming-without-copy' && (
        <ConfirmSheet
          title={tCore('confirm.noCopyTitle')}
          description={[tCore('confirm.noCopyBody'), noRoomForCopy && tCore('confirm.noCopyNoRoom')].filter(Boolean).join(' ')}
          confirmLabel={tCore('confirm.noCopyButton')}
          onConfirm={() => void handleRestoreConfirm({ withoutCopy: true })}
          onCancel={cancelRestore}
        />
      )}

      {confirmPower && (
        <ConfirmSheet
          title={t(`settingsSheet.power.${confirmPower === 'reboot' ? 'reboot' : 'restartService'}.confirmTitle`)}
          description={t(`settingsSheet.power.${confirmPower === 'reboot' ? 'reboot' : 'restartService'}.confirmBody`)}
          confirmLabel={t(`settingsSheet.power.${confirmPower === 'reboot' ? 'reboot' : 'restartService'}.confirmButton`)}
          tone={confirmPower === 'reboot' ? 'danger' : 'primary'}
          onConfirm={() => void sendPower(confirmPower)}
          onCancel={() => setConfirmPower(null)}
        />
      )}
    </>
  );
}
