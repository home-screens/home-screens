'use client';

import { useCallback, useState } from 'react';
import { useEditorStore } from '@/stores/editor-store';
import { useConfirmStore } from '@/stores/confirm-store';
import { usePluginStore } from '@/stores/plugin-store';
import { CONFIG_REVISION_HEADER } from '@/lib/config-revision';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { summarizeBundle } from '@/lib/backup-summary';
import type { BackupContentsSummary } from '@/lib/auto-backup-types';
import { formatIconBytes } from '@/lib/custom-icons';
import { isZipBackup, stageZipBackup, type StagedBackup } from '@/lib/picture-backup';
import { refusalFromBody } from '@/lib/refusal';
import { settingsPlaceText } from '@/lib/settings-route';
import { refreshCustomIcons } from '@/hooks/useCustomIcons';
import { HubUnreachableError, refusalSentence } from '@/lib/hub-request';
import {
  afterCredentialCode,
  isCredentialErrorCode,
  restoreNotices,
  restorePrompts,
  restoreRequestBody,
  type CredentialErrorCode,
  type RestoreNotice,
  type RestorePostOptions,
  type RestorePrompt,
  type RestoreResponse,
  type RestoreSource,
} from '@/lib/backup-restore-flow';
import type { AutoCopyRestore } from '@/components/editor/settings/AutoBackupSection';
import type { LockedSecret } from '@/components/editor/settings/PlusRestoreWindows';

/** A locked backup waiting to be opened: a file already put on the hub, or one kept with Home Screens Plus. */
type LockedSource = { kind: 'staged'; id: string } | { kind: 'away'; id: string };

/** A locked backup file starts with these letters, whatever it is called. */
async function isLockedBackup(file: File): Promise<boolean> {
  try {
    return new TextDecoder().decode(await file.slice(0, 8).arrayBuffer()) === 'HSBKSEAL';
  } catch {
    return false;
  }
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

interface Options {
  /** The restored setup is loaded in the editor: refresh whatever else showed the old one. */
  onRestored: () => void;
}

export interface BackupRestore {
  /** A restore is being staged or posted. */
  busy: boolean;
  /** Said under the buttons once a restore has landed. */
  finished: boolean;
  /** How many plugins the last restore could not put back. */
  awaiting: number;
  /** The password window for a backup with locked keys, while it is open. */
  passwordPrompt: { error: string | null; canUseSaved: boolean } | null;
  /** A file picked from the computer: a JSON backup or a zip. */
  restoreFile: (file: File) => Promise<void>;
  /** An automatic backup kept on the hub, already confirmed where it was picked. */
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
export function useBackupRestore({ onRestored }: Options): BackupRestore {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const formattingLocale = useFormattingLocale();
  const importConfig = useEditorStore((s) => s.importConfig);

  const [busy, setBusy] = useState(false);
  // A page that looks the same as before leaves the person wondering whether
  // anything happened.
  const [finished, setFinished] = useState(false);
  const [awaiting, setAwaiting] = useState(0);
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
    // The plugins that did come back are on the hub now; the editor loads them.
    void usePluginStore.getState().loadPlugins('editor');

    // Restoring auth.json swapped the cookie secret, which just invalidated
    // the session cookie this tab is holding. Any follow-up fetch would 401
    // into a confusing half-loaded editor, so send the user to /login instead
    // of reloading the config.
    if (told.signInAgain) {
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
    onRestored();
    setFinished(true);
  }, [importConfig, noticeText, onRestored, t]);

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
    try {
      const res = await editorFetch('/api/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(restoreRequestBody(source, options)),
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

  /** Ask one question. True to go on. */
  const ask = useCallback((prompt: Exclude<RestorePrompt, 'needsPassword'>, summary: BackupContentsSummary): Promise<boolean> => {
    const { confirm } = useConfirmStore.getState();
    switch (prompt) {
      case 'pictures':
        return confirm({
          message: tCore('pictureBackup.restoreConfirm', { count: summary.pictures.count, size: formatIconBytes(summary.pictures.bytes, formattingLocale) }),
          confirmLabel: tCore('pictureBackup.restoreConfirmButton'),
          variant: 'danger',
        });
      // A backup made with its pictures left out, from a household that used
      // some: say so before it replaces anything, not after.
      case 'noIcons':
        return confirm({
          message: tCore('customIcons.backup.restoreNoIcons'),
          confirmLabel: t('settings.dataPage.restore.restoreAnyway'),
          variant: 'danger',
        });
      case 'plainKeys':
        return confirm({
          title: t('settings.dataPage.restore.plaintextTitle'),
          message: t('settings.dataPage.restore.plaintextMessage'),
          confirmLabel: t('settings.dataPage.restore.plaintextConfirm'),
          variant: 'danger',
        });
    }
  }, [formattingLocale, t, tCore]);

  /** Ask what is left to ask, then post. Every source ends up here. */
  const start = useCallback(async (source: RestoreSource, summary: BackupContentsSummary, prompts: RestorePrompt[]) => {
    for (const prompt of prompts) {
      if (prompt === 'needsPassword') {
        openPasswordPrompt(source);
        return;
      }
      if (!(await ask(prompt, summary))) return;
    }
    await reportingFailure(async () => {
      // The server rejects a credential section the client's cheaper check
      // let through: a hand-edited file, a truncated download. Without this
      // the restore would just stop, with no message and nothing changed.
      const outcome = afterCredentialCode(await post(source), 'first');
      if (outcome.kind === 'askPassword') openPasswordPrompt(source);
      else if (outcome.kind === 'alert') useConfirmStore.getState().alert(t(`settings.dataPage.restore.${outcome.message}`));
    });
  }, [ask, openPasswordPrompt, post, reportingFailure, t]);

  // What the file holds decides the questions: a JSON backup is read here,
  // a zip is put on the hub first (`POST /api/backup/upload`) and the hub
  // says what is inside, so the pictures travel once and the restore itself
  // posts only the archive's id.
  /** A backup the hub holds ready: ask about its pictures while the buttons still say the hub is working, then the rest. */
  const startStaged = useCallback(async (stage: () => Promise<StagedBackup | null>, askFirst = false) => {
    let staged: StagedBackup | null;
    let prompts: RestorePrompt[];
    setBusy(true);
    try {
      staged = await stage();
      if (!staged) return;
      prompts = restorePrompts(staged, 'archive');
      // A backup picked from a list is asked about like one kept on the hub: what it replaces, and its pictures in the same question.
      if (askFirst) {
        // The fetch is over: its window gives way to the question.
        setFetching(false);
        const K = 'settings.dataPage.autoBackup.copies.restoreConfirm';
        const lines = [t(`${K}.message`)];
        if (staged.pictures.count > 0) lines.push(t(`${K}.pictures`, { count: staged.pictures.count, size: formatIconBytes(staged.pictures.bytes, formattingLocale) }));
        const ok = await useConfirmStore.getState().confirm({ title: t(`${K}.title`), message: lines.join('\n\n'), confirmLabel: t(`${K}.confirm`), variant: 'danger' });
        if (!ok) return;
        prompts = prompts.filter((prompt) => prompt !== 'pictures');
      } else if (prompts[0] === 'pictures') {
        if (!(await ask('pictures', staged))) return;
        prompts = prompts.slice(1);
      }
    } catch (err) {
      setLocked(null);
      if (isSessionExpired(err)) return;
      // The hub's coded answer (not a backup, no room), a hub out of reach, or the usual words.
      useConfirmStore.getState().alert(err instanceof HubUnreachableError
        ? tCore('refusals.unreachable')
        : refusalSentence(err, tCore) ?? t('settings.dataPage.alerts.restoreBackupFailed'));
      return;
    } finally {
      setBusy(false);
      setFetching(false);
    }
    await start({ kind: 'archive', id: staged.id }, staged, prompts);
  }, [ask, formattingLocale, start, t, tCore]);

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
  }, source.kind === 'away'), [startStaged]);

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
      // Only that the JSON parses (the API enforces shape): all that is
      // needed here is whether this bundle carries saved keys, and whether
      // they are locked, before deciding what to ask.
      bundle = JSON.parse(await file.text());
      if (!bundle || typeof bundle !== 'object') throw new Error('not an object');
    } catch {
      useConfirmStore.getState().alert(tCore('refusals.backup.notABackup'));
      return;
    }
    const summary = summarizeBundle(bundle, null);
    await start({ kind: 'json', bundle }, summary, restorePrompts(summary, 'json'));
  }, [openLocked, start, startStaged, tCore]);

  const restoreAutoCopy = useCallback(async ({ copy, summary, hasSavedPassword }: AutoCopyRestore) => {
    await start({ kind: 'auto', name: copy.name, hasSavedPassword }, summary, restorePrompts(summary, 'auto'));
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
    passwordPrompt: pending
      ? { error: passwordError, canUseSaved: pending.kind === 'auto' && pending.hasSavedPassword }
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
