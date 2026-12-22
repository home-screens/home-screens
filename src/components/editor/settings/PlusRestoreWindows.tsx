'use client';

import { useState } from 'react';
import ModalFrame, { ModalBody, ModalFooter, ModalHeader, ModalPanel } from '@/components/ui/ModalFrame';
import FieldHint from '@/components/ui/FieldHint';
import { LoadingLine } from '@/components/ui/Spinner';
import { CHECKBOX_CLASS, MODAL_INPUT_CLASS } from '@/components/ui/input-classes';
import { useFormattingLocale, useTranslate } from '@/i18n';
import { formatBytes } from '@/lib/format-bytes';
import type { AwayBackup } from '@/lib/remote-backup-service';
import type { When } from './AutoBackupSection';

const P = 'settings.dataPage.plus';

/** What a locked backup is opened with. */
export type LockedSecret = { password: string } | { recoveryCode: string };

/** Pick one of the backups the account keeps. Nothing is fetched until Next. */
export function PlusBackupsWindow({ backups, when, onPick, onClose }: {
  backups: AwayBackup[];
  when: When;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const t = useTranslate('editor');
  const locale = useFormattingLocale();
  const newestFirst = [...backups].sort((a, b) => b.madeAt - a.madeAt);
  const [picked, setPicked] = useState<string | null>(newestFirst[0]?.id ?? null);
  return (
    <ModalFrame labelledBy="plus-backups-title" onClose={onClose} className="w-full max-w-md">
      <ModalPanel>
        <ModalHeader titleId="plus-backups-title" title={t(`${P}.get.title`)} onClose={onClose} />
        <ModalBody>
          {newestFirst.length === 0 && <FieldHint>{t(`${P}.get.empty`)}</FieldHint>}
          <ul className="max-h-[50vh] space-y-1.5 overflow-y-auto" data-testid="plus-backups">
            {newestFirst.map((b) => (
              <li key={b.id}>
                <label className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 transition-colors ${picked === b.id ? 'border-hs-accent bg-hs-card' : 'border-hs-border hover:border-hs-border-strong'}`}>
                  <input type="radio" name="plus-backup" className={`mt-0.5 ${CHECKBOX_CLASS}`} checked={picked === b.id} onChange={() => setPicked(b.id)} />
                  <span className="min-w-0">
                    <span className="block text-sm text-hs-text-primary first-letter:uppercase">{when.past(new Date(b.madeAt).toISOString())}</span>
                    <span className="block text-xs text-hs-text-muted">
                      {t(`${P}.get.${b.pictures ? 'rowPictures' : 'row'}`, { size: formatBytes(b.size, locale), hub: b.label })}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </ModalBody>
        <ModalFooter
          onCancel={onClose}
          primary={{ label: t(`${P}.turnOn.next`), onClick: () => picked && onPick(picked), disabled: !picked }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}

/** The question a locked backup asks: its password, or the recovery code. */
export function LockedBackupWindow({ wrong, busy, onSubmit, onClose }: {
  /** The last answer did not open it. */
  wrong: boolean;
  busy: boolean;
  onSubmit: (secret: LockedSecret) => void;
  onClose: () => void;
}) {
  const t = useTranslate('editor');
  const [mode, setMode] = useState<'password' | 'code'>('password');
  const [value, setValue] = useState('');
  // The line about a wrong answer goes as soon as a new one is being typed.
  const [answered, setAnswered] = useState(false);
  const submit = () => {
    if (!value.trim() || busy) return;
    setAnswered(true);
    onSubmit(mode === 'password' ? { password: value } : { recoveryCode: value.trim() });
  };
  const change = (next: string) => {
    setValue(next);
    setAnswered(false);
  };
  const swap = () => {
    setMode(mode === 'password' ? 'code' : 'password');
    change('');
  };
  return (
    <ModalFrame labelledBy="locked-backup-title" onClose={onClose} closable={!busy} className="w-full max-w-md">
      <ModalPanel>
        <ModalHeader titleId="locked-backup-title" title={t(`${P}.locked.title`)} onClose={onClose} closable={!busy} />
        <ModalBody>
          <FieldHint className="mb-4">{t(`${P}.locked.${mode}Help`)}</FieldHint>
          <label className="mb-1 block text-sm text-hs-text-muted" htmlFor="locked-backup-secret">{t(`${P}.locked.${mode}Label`)}</label>
          <input
            id="locked-backup-secret"
            key={mode}
            type={mode === 'password' ? 'password' : 'text'}
            autoFocus
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={value}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder={mode === 'code' ? 'XXXXX-XXXXX-XXXXX-XXXXX-XXXXX' : undefined}
            className={`mb-3 ${MODAL_INPUT_CLASS}${mode === 'code' ? ' font-mono' : ''}`}
          />
          {wrong && answered && !busy && (
            <p className="mb-3 text-xs text-hs-danger" role="alert">{t(`${P}.locked.${mode}Wrong`)}</p>
          )}
          <button type="button" onClick={swap} disabled={busy} className="text-xs text-hs-text-muted transition-colors hover:text-hs-accent-hover disabled:opacity-50">
            {t(`${P}.locked.${mode === 'password' ? 'useCode' : 'usePassword'}`)}
          </button>
        </ModalBody>
        <ModalFooter
          onCancel={onClose}
          cancelDisabled={busy}
          primary={{ label: busy ? t('settings.dataPage.fullBackup.working') : t(`${P}.locked.open`), onClick: submit, disabled: !value.trim() || busy }}
        />
      </ModalPanel>
    </ModalFrame>
  );
}

/** While a backup comes from Home Screens Plus and is unlocked on the hub. */
export function FetchingBackupWindow() {
  const t = useTranslate('editor');
  return (
    <ModalFrame labelledBy="fetching-backup-title" onClose={() => {}} closable={false} className="w-full max-w-md">
      <ModalPanel>
        <ModalHeader titleId="fetching-backup-title" title={t(`${P}.fetching.title`)} onClose={() => {}} closable={false} />
        <ModalBody>
          <LoadingLine label={t(`${P}.fetching.working`)} />
          <FieldHint className="mt-3">{t(`${P}.fetching.safe`)}</FieldHint>
        </ModalBody>
      </ModalPanel>
    </ModalFrame>
  );
}
