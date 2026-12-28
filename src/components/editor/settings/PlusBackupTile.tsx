'use client';

import { useRef, useState } from 'react';
import { CloudUpload, KeyRound, Lock, Printer } from 'lucide-react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import Notice from '@/components/ui/Notice';
import StatusDot from '@/components/ui/StatusDot';
import { CHECKBOX_CLASS, MODAL_INPUT_CLASS } from '@/components/ui/input-classes';
import { useCopyFlash } from '@/hooks/useCopyFlash';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { formatBytes } from '@/lib/format-bytes';
import { downloadBlob } from '@/lib/download';
import { editorFetch, isSessionExpired } from '@/lib/editor-fetch';
import { REMOTE_MIN_PASSWORD_LENGTH, remotePasswordProblem } from '@/lib/remote-password';
import { recoverySheetHtml, recoverySheetText, type RecoverySheetWords } from '@/lib/recovery-sheet';
import { settingsPlaceText } from '@/lib/settings-route';
import { formatDateInTZ } from '@/lib/timezone';
import { useConfirmStore } from '@/stores/confirm-store';
import type { AutoBackupStatus } from '@/lib/auto-backup-types';
import { TILE_CLASS, TileIcon, type Backup, type When } from './AutoBackupSection';
import type { AwayBackups } from './useAwayBackups';

const P = 'settings.dataPage.plus';

/** What the hub answers when any of this is asked for from outside the home. */
const HOME_ONLY = 'remoteAccess.homeOnly';
const HOME_ONLY_WORDS = `refusals.${HOME_ONLY}`;

/** Whether the Backups page shows anything of Home Screens Plus: only for a linked hub with a subscription, or one that still has backups kept there. */
export function plusTileShown(away: AwayBackups): boolean {
  const o = away.overview;
  if (!o || !o.linked) return false;
  return o.subscribed === true || o.on || (o.kept?.backups.length ?? 0) > 0;
}

/**
 * Why the last backup was not sent, as far as that is still so. One that failed
 * because the subscription had ended says nothing about today once the account
 * has one again: the hub sends that backup again by itself, or, with none
 * waiting, the next one goes.
 */
export function awaySendError(o: NonNullable<AwayBackups['overview']>, { lastError, pending }: AutoBackupStatus['away']) {
  if (!o.on) return null;
  if (lastError === 'plus-needed' && o.subscribed === true) return pending ? 'failed' : null;
  // A longer password has been chosen since: the next backup goes.
  if (lastError === 'weak-password' && !passwordTooWeak(o)) return null;
  return lastError;
}

/**
 * The saved backup password is too short, or one lots of people use, to lock
 * a backup that leaves the home. The hub will not send with it.
 */
function passwordTooWeak(o: NonNullable<AwayBackups['overview']>): boolean {
  return o.hasBackupPassword && o.backupPasswordFit === false;
}

/** The third place a backup is kept: Home Screens Plus, away from home. */
export default function PlusBackupTile({ away, status, backup, when }: { away: AwayBackups; status: AutoBackupStatus; backup: Backup; when: When }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const [turningOn, setTurningOn] = useState(false);
  const o = away.overview;
  if (!o) return null;

  const kept = o.kept;
  const stored = kept?.backups.length ?? 0;
  const ended = o.subscribed === false;
  const sendError = awaySendError(o, status.away);

  const turnOff = async () => {
    const ok = await useConfirmStore.getState().confirm({
      title: t(`${P}.turnOff.title`),
      message: t(`${P}.turnOff.message`, { count: stored }),
      confirmLabel: t(`${P}.turnOff.confirm`),
      variant: 'danger',
    });
    if (!ok) return;
    const refused = await away.turnOff();
    if (refused) useConfirmStore.getState().alert(t(refused === HOME_ONLY ? HOME_ONLY_WORDS : `${P}.tile.unreachable`));
  };

  const line = (() => {
    if (ended) return { tone: 'warning' as const, text: t(`${P}.tile.ended`, { count: stored }) };
    if (!o.on) return { tone: 'neutral' as const, text: t(`${P}.tile.notOn`) };
    if (sendError) return { tone: 'warning' as const, text: t(`${P}.tile.errors.${sendError}`) };
    if (status.away.lastOkAt) return { tone: 'success' as const, text: t(`${P}.tile.sent`, { when: when.past(status.away.lastOkAt) }) };
    return { tone: 'neutral' as const, text: t(`${P}.tile.waiting`) };
  })();

  return (
    <div className={TILE_CLASS} data-testid="backup-place-plus" data-field-id="data.plusBackups">
      <div className="flex items-start justify-between gap-2">
        <TileIcon icon={CloudUpload} />
        {o.on && (
          <button type="button" onClick={() => void turnOff()} disabled={o.fromOutside} className="text-xs text-hs-text-muted transition-colors hover:text-hs-accent-hover disabled:pointer-events-none disabled:opacity-50">
            {t(`${P}.tile.turnOff`)}
          </button>
        )}
      </div>
      <p className="mt-3 text-sm font-semibold text-hs-text-primary">{t(`${P}.tile.name`)}</p>
      <FieldHint className="mt-0.5">{t(`${P}.tile.why`)}</FieldHint>
      <p className="mt-2.5 flex gap-1.5 text-xs text-hs-text-secondary">
        <StatusDot tone={line.tone} size="sm" className="mt-[5px]" />
        <span className={line.tone === 'warning' ? 'text-hs-warning-ink' : undefined}>{line.text}</span>
      </p>
      {kept && (o.on || stored > 0) && (
        <div className="mt-2.5" data-testid="plus-room">
          <div className="h-1 overflow-hidden rounded-full bg-hs-border-subtle" aria-hidden>
            <div className="h-full rounded-full bg-hs-accent" style={{ width: `${Math.min(100, Math.round((kept.used / Math.max(1, kept.limit)) * 100))}%` }} />
          </div>
          <p className="mt-1 text-[11.5px] text-hs-text-muted">
            {t(`${P}.tile.room`, { used: formatBytes(kept.used, locale), limit: formatBytes(kept.limit, locale) })}
          </p>
        </div>
      )}
      {!kept && o.problem && <p className="mt-2 text-[11.5px] text-hs-text-muted">{t(`${P}.tile.unreachable`)}</p>}
      {sendError === 'weak-password' && !ended && (
        <Button variant="primary" size="sm" className="mt-3" onClick={() => setTurningOn(true)} disabled={o.fromOutside} data-testid="plus-longer-password">
          {t(`${P}.tile.longerPassword`)}
        </Button>
      )}
      {o.hasRecoveryCode && o.on && <SeeCodeButton className="mt-2" disabled={o.fromOutside} />}
      {!o.on && !ended && (
        <Button variant="primary" size="sm" className="mt-3" onClick={() => setTurningOn(true)} disabled={o.fromOutside} data-testid="plus-turn-on">
          {t(`${P}.tile.turnOn`)}
        </Button>
      )}
      {o.fromOutside && (o.on || !ended) && <HomeOnlyHint />}
      {turningOn && (
        <TurnOnWindow
          away={away}
          needsPassword={!status.hasBackupPassword}
          editorPasswordSet={status.editorPasswordSet}
          savePassword={(backupPassword) => backup.saveSecrets({ backupPassword })}
          onClose={() => setTurningOn(false)}
        />
      )}
    </div>
  );
}

/** Beside the buttons that are locked while the page is open from outside, so nobody types a password for nothing. */
export function HomeOnlyHint() {
  const t = useTranslate('editor');
  return <FieldHint className="mt-2" data-testid="plus-home-only">{t(`${P}.homeOnly`)}</FieldHint>;
}

/** Refusal codes the window has its own words for; anything else gets the general line. */
const PROBLEMS = ['awayBackup.notLinked', 'awayBackup.plusNeeded', 'awayBackup.unreachable', 'awayBackup.noEditorPassword', 'awayBackup.noPassword', 'awayBackup.weakPassword'];

/**
 * Two steps in one window: what turning on does (and a backup password, for
 * a home with none or with one too short to leave the home), then the
 * recovery code, which has to be saved before anything is sent.
 */
export function TurnOnWindow({ away, needsPassword: hasNone, editorPasswordSet, savePassword, onClose }: {
  away: AwayBackups;
  needsPassword: boolean;
  /** Without one the hub refuses, so the window says so before anything is typed. */
  editorPasswordSet: boolean;
  savePassword: (password: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const place = settingsPlaceText(tCore, 'security');
  const [problem, setProblem] = useState<string | null>(
    editorPasswordSet ? null : t(`${P}.turnOn.problems.noEditorPassword`, { place }),
  );
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [saved, setSaved] = useState(false);

  // Kept from when the window opened: saving a longer one must not swap the words under the person typing.
  const [replaces] = useState(() => !hasNone && !!away.overview && passwordTooWeak(away.overview));
  const needsPassword = hasNone || replaces;
  // The hub's own rule, so a password it would refuse is never saved first.
  const passwordProblem = remotePasswordProblem(password);
  const passwordReady = !needsPassword || (passwordProblem === null && password === again);
  const say = (refusal: string) => setProblem(refusal === HOME_ONLY
    ? t(HOME_ONLY_WORDS)
    : t(`${P}.turnOn.problems.${PROBLEMS.includes(refusal) ? refusal.slice('awayBackup.'.length) : 'failed'}`, { place, count: REMOTE_MIN_PASSWORD_LENGTH }));

  const next = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const refused = needsPassword ? await savePassword(password) : null;
      if (refused) return say(refused === 'editor_password_required' ? 'awayBackup.noEditorPassword' : 'failed');
      const ready = await away.prepare();
      if (!ready.ok) return say(ready.code);
      // A home that has saved its code before goes straight on.
      if (ready.recoveryCode) return setCode(ready.recoveryCode);
      await finish();
    } finally {
      setBusy(false);
    }
  };
  const finish = async () => {
    setBusy(true);
    const on = await away.turnOn();
    setBusy(false);
    if (on.ok) onClose();
    else say(on.code);
  };

  return (
    <ModalFrame labelledBy="plus-turn-on-title" onClose={onClose} closable={!busy} className="w-full max-w-md">
      <ModalPanel>
        <ModalHeader
          titleId="plus-turn-on-title"
          title={code ? t(`${P}.code.title`) : t(`${P}.turnOn.title`)}
          onClose={onClose}
          closable={!busy}
        />
        <ModalBody>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-hs-text-muted">{t(`${P}.turnOn.step`, { step: code ? 2 : 1 })}</p>
          {code ? (
            <>
              <RecoveryCode code={code} />
              <label className="mt-4 flex items-center gap-2 text-sm text-hs-text-body">
                <input type="checkbox" className={CHECKBOX_CLASS} checked={saved} onChange={(e) => setSaved(e.target.checked)} data-testid="plus-code-saved" />
                {t(`${P}.code.tick`)}
              </label>
            </>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-hs-text-body">{t(`${P}.turnOn.what`)}</p>
              <p className="mt-2.5 text-sm leading-relaxed text-hs-text-body">{t(`${P}.turnOn.${replaces ? 'longerPassword' : needsPassword ? 'choosePassword' : 'locked'}`, { count: REMOTE_MIN_PASSWORD_LENGTH })}</p>
              {needsPassword && (
                <div className="mt-4">
                  <label className="mb-1 block text-sm text-hs-text-muted" htmlFor="plus-password">{t('settings.dataPage.backupPassword.passwordLabel')}</label>
                  <input id="plus-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={`mb-3 ${MODAL_INPUT_CLASS}`} />
                  <label className="mb-1 block text-sm text-hs-text-muted" htmlFor="plus-password-again">{t('settings.dataPage.backupPassword.confirmLabel')}</label>
                  <input id="plus-password-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={`mb-2 ${MODAL_INPUT_CLASS}`} />
                  {again.length > 0 && password !== again && <p className="mb-2 text-xs text-hs-danger" role="alert">{t('settings.dataPage.backupPassword.mismatch')}</p>}
                  {passwordProblem === 'common' && <p className="mb-2 text-xs text-hs-danger" role="alert">{t(`${P}.turnOn.commonPassword`)}</p>}
                  <FieldHint>{t(`${P}.turnOn.passwordHint`, { count: REMOTE_MIN_PASSWORD_LENGTH })}</FieldHint>
                </div>
              )}
              <FieldHint className="mt-3">{t(`${P}.turnOn.follows`)}</FieldHint>
            </>
          )}
          {problem && <Notice tone="warning" role="alert" className="mt-4">{problem}</Notice>}
        </ModalBody>
        <ModalFooter
          onCancel={code ? () => setCode(null) : onClose}
          cancelLabel={code ? t(`${P}.code.back`) : undefined}
          cancelDisabled={busy}
          primary={code
            ? { label: t(`${P}.tile.turnOn`), onClick: () => void finish(), disabled: !saved || busy }
            : { label: t(`${P}.turnOn.next`), onClick: () => void next(), disabled: !passwordReady || !editorPasswordSet || busy }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}

/** "Recovery code", and the window that shows it again once the sign-in password has been typed. */
export function SeeCodeButton({ className = '', disabled = false, asButton = false }: {
  className?: string;
  disabled?: boolean;
  /** Drawn as a button beside other buttons, with a lock on it while it cannot be pressed, in place of the quiet link. */
  asButton?: boolean;
}) {
  const t = useTranslate('editor');
  const [open, setOpen] = useState(false);
  const Icon = disabled ? Lock : KeyRound;
  return (
    <>
      {asButton ? (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} disabled={disabled} className={`inline-flex items-center gap-1.5 border border-hs-border-strong ${className}`} data-testid="plus-see-code">
          <Icon className="h-3.5 w-3.5" aria-hidden />
          {t(`${P}.seeCode.button`)}
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          disabled={disabled}
          className={`block text-xs text-hs-text-muted underline-offset-2 transition-colors hover:text-hs-accent-hover hover:underline disabled:pointer-events-none disabled:opacity-50 ${className}`}
          data-testid="plus-see-code"
        >
          {t(`${P}.seeCode.button`)}
        </button>
      )}
      {open && <SeeCodeWindow onClose={() => setOpen(false)} />}
    </>
  );
}

function SeeCodeWindow({ onClose }: { onClose: () => void }) {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const show = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const res = await editorFetch('/api/remote-access/backups/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && typeof data.recoveryCode === 'string') setCode(data.recoveryCode);
      else if (res.status === 429) setProblem(tCore('login.errors.tooManyTries', { count: Number(data.retryAfterMinutes) || 15 }));
      else if (data.code === HOME_ONLY) setProblem(t(HOME_ONLY_WORDS));
      else setProblem(data.code === 'wrong_password' ? tCore('login.errors.wrongPassword') : t(`${P}.seeCode.failed`));
    } catch (error) {
      if (!isSessionExpired(error)) setProblem(t(`${P}.seeCode.failed`));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalFrame labelledBy="plus-see-code-title" onClose={onClose} closable={!busy} className="w-full max-w-md">
      <ModalPanel>
        <ModalHeader titleId="plus-see-code-title" title={t(`${P}.seeCode.title`)} onClose={onClose} closable={!busy} />
        <ModalBody>
          {code ? <RecoveryCode code={code} /> : (
            <form onSubmit={(e) => { e.preventDefault(); if (password && !busy) void show(); }}>
              <p className="text-sm leading-relaxed text-hs-text-body">{t(`${P}.seeCode.ask`)}</p>
              <label className="mb-1 mt-4 block text-sm text-hs-text-muted" htmlFor="plus-see-code-password">{t(`${P}.seeCode.passwordLabel`)}</label>
              <input id="plus-see-code-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} className={MODAL_INPUT_CLASS} />
            </form>
          )}
          {problem && <Notice tone="warning" role="alert" className="mt-4">{problem}</Notice>}
        </ModalBody>
        {code
          ? <ModalFooter primary={{ label: t(`${P}.seeCode.done`), onClick: onClose }} />
          : <ModalFooter onCancel={onClose} cancelDisabled={busy} primary={{ label: t(`${P}.seeCode.show`), onClick: () => void show(), disabled: !password || busy }} />}
      </ModalPanel>
    </ModalFrame>
  );
}

/** The code in big letters, with the three ways to keep it. */
function RecoveryCode({ code }: { code: string }) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const { copied, copy } = useCopyFlash();
  const frame = useRef<HTMLIFrameElement>(null);

  const words: RecoverySheetWords = {
    title: t(`${P}.sheet.title`),
    intro: t(`${P}.sheet.intro`),
    madeOn: t(`${P}.sheet.madeOn`, { date: formatDateInTZ(new Date(), undefined, { year: 'numeric', month: 'long', day: 'numeric' }, locale) }),
    passwordLine: t(`${P}.locked.passwordLabel`),
    how: t(`${P}.sheet.how`),
    keepSafe: t(`${P}.sheet.keepSafe`),
  };

  return (
    <>
      <p className="text-sm leading-relaxed text-hs-text-body">{t(`${P}.code.why`)}</p>
      <p className="mt-3 select-all rounded-lg border border-hs-border-strong bg-hs-card px-3 py-3.5 text-center font-mono text-[17px] font-semibold tracking-wide text-hs-text-primary" data-testid="plus-recovery-code">
        {code}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" onClick={() => frame.current?.contentWindow?.print()}>
          <span className="flex items-center gap-1.5">
            <Printer className="h-3.5 w-3.5" aria-hidden />
            {t(`${P}.code.print`)}
          </span>
        </Button>
        <Button variant="secondary" size="sm" onClick={() => void copy(code)}>
          {copied ? t(`${P}.code.copied`) : t(`${P}.code.copy`)}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => downloadBlob(new Blob([recoverySheetText(code, words)], { type: 'text/plain' }), 'home-screens-recovery-code.txt')}
        >
          {t(`${P}.code.saveFile`)}
        </Button>
      </div>
      <FieldHint className="mt-3">{t(`${P}.code.keep`)}</FieldHint>
      <Notice tone="warning" className="mt-3">{t(`${P}.code.warning`)}</Notice>
      <iframe ref={frame} title={words.title} srcDoc={recoverySheetHtml(code, words)} className="hidden" aria-hidden tabIndex={-1} />
    </>
  );
}
