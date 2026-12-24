'use client';

import { useCallback, useState } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { useConfirmStore } from '@/stores/confirm-store';
import { usePluginStore } from '@/stores/plugin-store';
import { CONFIG_REVISION_HEADER } from '@/lib/config-revision';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { looksLikeBackup, summarizeBundle } from '@/lib/backup-summary';
import type { BackupContentsSummary } from '@/lib/auto-backup-types';
import { formatIconBytes } from '@/lib/custom-icons';
import { isLockedBackup, isZipBackup, stageZipBackup, type StagedBackup } from '@/lib/picture-backup';
import { refusalFromBody } from '@/lib/refusal';
import { settingsPlaceText } from '@/lib/settings-route';
import { refreshCustomIcons } from '@/hooks/useCustomIcons';
import { HubUnreachableError, refusalSentence } from '@/lib/hub-request';
import {
  NO_COPY_CODE,
  afterCredentialCode,
  isCredentialErrorCode,
  needsKeysPassword,
  restoreNotices,
  restoreQuestion,
  restoreRequestBody,
  type CredentialErrorCode,
  type RestoreNotice,
  type RestorePostOptions,
  type RestoreQuestionLine,
  type RestoreResponse,
  type RestoreSource,
} from '@/lib/backup-restore-flow';
import type { AutoCopyRestore, When } from '@/components/editor/settings/AutoBackupSection';
import type { LockedSecret } from '@/components/editor/settings/PlusRestoreWindows';

/** A locked backup waiting to be opened: a file already put on the hub, or one kept with Home Screens Plus. */
type LockedSource = { kind: 'staged'; id: string } | { kind: 'away'; id: string };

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

interface Options {
  /** The restored setup is loaded in the editor: refresh whatever else showed the old one. */
  onRestored: () => void;
  /** Day words on the household's clock, for the date in the question. */
  when: Pick<When, 'full'>;
}

export interface BackupRestore {
  /** A restore is being staged or posted. */
  busy: boolean;
  /** Said under the buttons once a restore has landed. */
  finished: boolean;
  /** How many plugins the last restore could not put back. */
  awaiting: number;
  /** How many pictures the last restore kept beside a restored one of the same name. */
  picturesKept: number;
  /** The last backup restored held no pictures, and the screens show some. */
  picturesNotInBackup: boolean;
  /** The last restore was asked to leave the backup's saved keys out. */
  keysLeftOut: boolean;
  /**
   * The password window for a backup with locked keys, while it is open.
   * `backupOpened`: the lock around the whole backup is already open, and
   * this is the one the keys have of their own.
   */
  passwordPrompt: { error: string | null; canUseSaved: boolean; backupOpened: boolean } | null;
  /** A file picked from the computer: a JSON backup or a zip. */
  restoreFile: (file: File) => Promise<void>;
  /** An automatic backup kept on the hub. */
  restoreAutoCopy: (restore: AutoCopyRestore) => Promise<void>;
  submitPassword: (password: string | { saved: true }) => Promise<void>;
  /** The question for a locked backup, while it is open. */
  lockedPrompt: { wrong: boolean } | null;
  /** A backup is coming from Home Screens Plus. */
  fetching: boolean;
  /** A backup kept with Home Screens Plus, by its id. */
  restoreAway: (id: string) => Promise<void>;
  submitLocked: (secret: LockedSecret) => Promise<void>;
  closeLockedPrompt: () => void;
  /** Drop the saved keys and restore everything else. */
  restoreWithoutKeys: () => Promise<void>;
  closePasswordPrompt: () => void;
}

/**
 * The restore conversation, for all three places a backup can come from: the
 * questions before the post, the password window, the post, and what is said
 * and reloaded afterwards. The rules are in `backup-restore-flow.ts`; this
 * holds the state and does the asking.
 */
export function useBackupRestore({ onRestored, when }: Options): BackupRestore {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const formattingLocale = useFormattingLocale();
  const importConfig = useEditorStore((s) => s.importConfig);

  const [busy, setBusy] = useState(false);
  // A page that looks the same as before leaves the person wondering whether
  // anything happened.
  const [finished, setFinished] = useState(false);
  const [awaiting, setAwaiting] = useState(0);
  const [picturesKept, setPicturesKept] = useState(0);
  const [picturesNotInBackup, setPicturesNotInBackup] = useState(false);
  const [keysLeftOut, setKeysLeftOut] = useState(false);
  // The backup waiting on its password, between the questions and a
  // successful unlock.
  const [pending, setPending] = useState<RestoreSource | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ source: LockedSource; wrong: boolean } | null>(null);
  const [fetching, setFetching] = useState(false);

  const noticeText = useCallback((notice: RestoreNotice): string => {
    switch (notice.kind) {
      case 'missingIcons': return tCore('customIcons.backup.missing');
      case 'missingPictures': return tCore('pictureBackup.restoreMissing');
      case 'pluginsAwaiting': return t('settings.dataPage.restore.pluginsAwaiting', { count: notice.count, names: notice.names });
      case 'pluginsAwaitingUnnamed': return t('settings.dataPage.restore.pluginsAwaitingUnnamed', { count: notice.count });
      case 'ipRulesNotRestored': return t('settings.dataPage.restore.ipRulesNotRestored', { place: settingsPlaceText(tCore, 'security') });
      case 'loginNotRestored': return t('settings.dataPage.restore.loginNotRestored');
    }
  }, [t, tCore]);

  // Finish a successful restore. Reloading the server-authoritative config
  // (rather than hydrating from the upload) is what runs migrate-on-boot;
  // hydrating directly would leave the editor on a pre-migration shape until
  // the next save.
  const finishRestore = useCallback(async (result: RestoreResponse) => {
    const told = restoreNotices(result);
    const notices = told.notices.map(noticeText);
    setAwaiting(told.awaiting);
    const kept = result.pictures?.keptBeside ?? 0;
    setPicturesKept(kept);
    const noPictures = result.picturesNotInBackup === true;
    setPicturesNotInBackup(noPictures);
    // The plugins that did come back are on the hub now; the editor loads them.
    void usePluginStore.getState().loadPlugins('editor');

    // Restoring auth.json swapped the cookie secret, which just invalidated
    // the session cookie this tab is holding. Any follow-up fetch would 401
    // into a confusing half-loaded editor, so send the user to /login instead
    // of reloading the config.
    if (told.signInAgain) {
      await useConfirmStore.getState().alert(
        [t('settings.dataPage.restore.signInAgain'), kept > 0 && tCore('pictureBackup.restoreKept', { count: kept }), noPictures && tCore('pictureBackup.restoreNoPictures'), ...notices].filter(Boolean).join('\n\n'),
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
    onRestored();
    setFinished(true);
  }, [importConfig, noticeText, onRestored, t, tCore]);

  /**
   * Post the backup and, once the hub has it, reload. Resolves to a
   * credential error code when the server needs a password (or got the wrong
   * one): those are recoverable and drive the password window rather than
   * failing the whole restore.
   */
  const post = useCallback(async (
    source: RestoreSource,
    options?: RestorePostOptions,
  ): Promise<CredentialErrorCode | null> => {
    let result: RestoreResponse;
    setFinished(false);
    setBusy(true);
    const send = (sent?: RestorePostOptions) => editorFetch('/api/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(restoreRequestBody(source, sent)),
      // A backup with icons is large, and a restore cut off after the hub
      // had committed it would say it failed.
      timeoutMs: null,
    });
    try {
      let res = await send(options);
      let data = res.ok ? null : await res.json().catch(() => ({}));
      if (data?.code === NO_COPY_CODE) {
        // Nothing has been replaced yet. A home whose card is full needs its
        // backup back more than anyone, so this is a question and not an end.
        setPending(null);
        const goOn = await useConfirmStore.getState().confirm({
          title: tCore('confirm.noCopyTitle'),
          message: [tCore('confirm.noCopyBody'), data.noRoom === true && tCore('confirm.noCopyNoRoom')].filter(Boolean).join(' '),
          confirmLabel: tCore('confirm.noCopyButton'),
          variant: 'danger',
        });
        if (!goOn) return null;
        res = await send({ ...options, withoutCopy: true });
        data = res.ok ? null : await res.json().catch(() => ({}));
      }
      if (!res.ok) {
        if (res.status === 400 && isCredentialErrorCode(data?.code)) return data.code;
        // The hub says which file and which entry it could not accept, and
        // what to do about it: that goes to the person, not just "failed".
        throw new RestoreRefused(`HTTP ${res.status}`, typeof data?.error === 'string' ? data.error : null, refusalSentence(data, tCore));
      }
      result = await res.json();
      setKeysLeftOut(options?.withoutKeys === true);
      void refreshCustomIcons();
    } finally {
      setBusy(false);
    }
    // The hub has restored it, so the password window has done its job: it
    // closes now, before "Restore finished" or the sign-in message opens,
    // rather than staying behind them with its buttons live.
    setPending(null);

    // Deliberately outside the block above. Everything past this point has
    // already been committed on the server, so a failure here is a reload
    // problem, not a failed restore. Reporting it as one would tell the user
    // nothing happened to a device that has just been rewritten.
    try {
      await finishRestore(result);
    } catch (err) {
      if (isSessionExpired(err)) throw err;
      useConfirmStore.getState().alert(t('settings.dataPage.restore.reloadFailed'));
    }
    return null;
  }, [finishRestore, t, tCore]);

  /**
   * The one place a failed restore is said. A sign-in that ran out has
   * already sent the browser to the sign-in page, so it says nothing.
   */
  const reportingFailure = useCallback(async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (err) {
      setPending(null);
      if (isSessionExpired(err)) return;
      useConfirmStore.getState().alert(restoreFailureText(err, t('settings.dataPage.alerts.restoreBackupFailed'), tCore('refusals.unreachable')));
    }
  }, [t, tCore]);

  const openPasswordPrompt = useCallback((source: RestoreSource) => {
    setPasswordError(null);
    setPending(source);
  }, []);

  const questionLine = useCallback((line: RestoreQuestionLine, savedWords?: string): string => {
    const Q = 'settings.dataPage.autoBackup.copies.restoreConfirm';
    switch (line.kind) {
      case 'saved': return t(`${Q}.saved`, { when: savedWords ?? when.full(line.at) });
      case 'holds': return t(`${Q}.holds`, { contents: line.contents.map((part) => t(`settings.dataPage.overview.inside.${part}`)).join(' \u00b7 ') });
      case 'replaces': return t(`${Q}.message`);
      case 'pictures': return [t(`${Q}.pictures`, { count: line.count, size: formatIconBytes(line.bytes, formattingLocale) }), tCore('pictureBackup.restoreSameName')].join(' ');
      case 'savedNotes': return t(`${Q}.savedNotes`, { count: line.count });
      case 'noIcons': return tCore('customIcons.backup.restoreNoIcons');
      case 'keys': return t('settings.dataPage.restore.plaintextMessage');
      case 'copyFirst': return [t(`${Q}.copyFirst`), line.keysAtStake && t(`${Q}.copyFirstKeys`)].filter(Boolean).join(' ');
    }
  }, [formattingLocale, t, tCore, when]);

  /**
   * Ask, then post. Every source ends up here, so nothing is restored
   * without the question and nothing is asked twice. `saved` is a kept
   * copy's own date, and how its row in the list says it.
   */
  const start = useCallback(async (
    source: RestoreSource,
    summary: BackupContentsSummary & { keysUnlocked?: boolean },
    saved?: { at: string; words: string },
  ) => {
    const Q = 'settings.dataPage.autoBackup.copies.restoreConfirm';
    const ok = await useConfirmStore.getState().confirm({
      title: t(`${Q}.title`),
      message: restoreQuestion(summary, saved?.at).map((line) => questionLine(line, saved?.words)).join('\n\n'),
      confirmLabel: t(`${Q}.confirm`),
      variant: 'danger',
    });
    if (!ok) return;
    if (needsKeysPassword(summary)) {
      openPasswordPrompt(source);
      return;
    }
    await reportingFailure(async () => {
      // The server rejects a credential section the client's cheaper check
      // let through: a hand-edited file, a truncated download. Without this
      // the restore would just stop, with no message and nothing changed.
      const outcome = afterCredentialCode(await post(source), 'first');
      if (outcome.kind === 'askPassword') openPasswordPrompt(source);
      else if (outcome.kind === 'alert') useConfirmStore.getState().alert(t(`settings.dataPage.restore.${outcome.message}`));
    });
  }, [openPasswordPrompt, post, questionLine, reportingFailure, t]);

  /**
   * A zip is put on the hub first (`POST /api/backup/upload`) and the hub
   * says what is inside, so the pictures travel once and the restore itself
   * posts only the archive's id. `stage` answers null when there is nothing
   * to restore yet: the backup is still locked.
   */
  const startStaged = useCallback(async (stage: () => Promise<StagedBackup | null>) => {
    let staged: StagedBackup | null;
    setBusy(true);
    try {
      staged = await stage();
    } catch (err) {
      setLocked(null);
      if (isSessionExpired(err)) return;
      // The hub's coded answer (not a backup, no room), a hub out of reach, or the usual words.
      useConfirmStore.getState().alert(err instanceof HubUnreachableError
        ? tCore('refusals.unreachable')
        : refusalSentence(err, tCore) ?? t('settings.dataPage.alerts.restoreBackupFailed'));
      return;
    } finally {
      // The fetch is over: its window gives way to the question.
      setBusy(false);
      setFetching(false);
    }
    if (!staged) return;
    await start({ kind: 'archive', id: staged.id, ...(staged.keysUnlocked === false ? { keysStillLocked: true } : {}) }, staged);
  }, [start, t, tCore]);

  /**
   * Open a locked backup on the hub with `secret`. A wrong one leaves the
   * question open with a line saying so; with `{ useSaved: true }`, tried
   * first without asking, it opens the question instead.
   */
  const openLocked = useCallback((source: LockedSource, secret: LockedSecret | { useSaved: true }) => startStaged(async () => {
    if (source.kind === 'away') setFetching(true);
    const res = await editorFetch(`/api/remote-access/backups/${source.kind === 'away' ? 'fetch' : 'open'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: source.id, ...secret }),
      // A backup with pictures takes minutes to come back and unlock.
      timeoutMs: null,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      setLocked(null);
      return data as StagedBackup;
    }
    if (data?.code === 'backup.wrongSecret') {
      setLocked({ source, wrong: !('useSaved' in secret) });
      return null;
    }
    throw refusalFromBody(data, res.status, `HTTP ${res.status}`) ?? new Error(`HTTP ${res.status}`);
  }), [startStaged]);

  const restoreAway = useCallback((id: string) => openLocked({ kind: 'away', id }, { useSaved: true }), [openLocked]);
  const submitLocked = useCallback(async (secret: LockedSecret) => {
    if (locked) await openLocked(locked.source, secret);
  }, [locked, openLocked]);
  const closeLockedPrompt = useCallback(() => setLocked(null), []);

  const restoreFile = useCallback(async (file: File) => {
    if (await isLockedBackup(file)) {
      let id: string | null = null;
      await startStaged(async () => {
        id = (await stageZipBackup(file, editorFetch)).id;
        return null;
      });
      if (id) await openLocked({ kind: 'staged', id }, { useSaved: true });
      return;
    }
    if (isZipBackup(file)) {
      await startStaged(() => stageZipBackup(file, editorFetch));
      return;
    }

    let bundle: Record<string, unknown>;
    try {
      // Only that it is one of ours (the API enforces the rest): a file that
      // is not must be said so before anyone is asked to restore it.
      bundle = JSON.parse(await file.text());
      if (!bundle || typeof bundle !== 'object' || !looksLikeBackup(bundle)) throw new Error('not a backup');
    } catch {
      useConfirmStore.getState().alert(tCore('refusals.backup.notABackup'));
      return;
    }
    await start({ kind: 'json', bundle }, summarizeBundle(bundle, null));
  }, [openLocked, start, startStaged, tCore]);

  const restoreAutoCopy = useCallback(async ({ copy, summary, hasSavedPassword, savedWords }: AutoCopyRestore) => {
    await start({ kind: 'auto', name: copy.name, hasSavedPassword }, summary, { at: copy.savedAt, words: savedWords });
  }, [start]);

  const submitPassword = useCallback(async (password: string | { saved: true }) => {
    if (!pending) return;
    const useSaved = typeof password !== 'string';
    await reportingFailure(async () => {
      const code = await post(pending, useSaved ? { useSavedPassword: true } : { password });
      const outcome = afterCredentialCode(code, useSaved ? 'saved' : 'typed');
      if (outcome.kind === 'passwordError') {
        setPasswordError(t(`settings.dataPage.restore.${outcome.message}`));
        return;
      }
      setPending(null);
    });
  }, [pending, post, reportingFailure, t]);

  // The escape hatch that keeps a forgotten password from costing the whole
  // restore: drop the credential section and restore everything else.
  const restoreWithoutKeys = useCallback(async () => {
    if (!pending) return;
    setPending(null);
    await reportingFailure(async () => {
      await post(pending, { withoutKeys: true });
    });
  }, [pending, post, reportingFailure]);

  const closePasswordPrompt = useCallback(() => setPending(null), []);

  return {
    busy,
    finished,
    awaiting,
    picturesKept,
    picturesNotInBackup,
    keysLeftOut,
    passwordPrompt: pending
      ? {
          error: passwordError,
          canUseSaved: pending.kind === 'auto' && pending.hasSavedPassword,
          backupOpened: pending.kind === 'archive' && pending.keysStillLocked === true,
        }
      : null,
    lockedPrompt: locked ? { wrong: locked.wrong } : null,
    fetching,
    restoreAway,
    submitLocked,
    closeLockedPrompt,
    restoreFile,
    restoreAutoCopy,
    submitPassword,
    restoreWithoutKeys,
    closePasswordPrompt,
  };
}
