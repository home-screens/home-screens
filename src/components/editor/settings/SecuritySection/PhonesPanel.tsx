'use client';

import { useCallback, useState } from 'react';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import { INPUT_CLASS } from '@/components/ui/input-classes';
import { useFamilyData } from '@/hooks/useFamilyData';
import { usePolledFetch } from '@/hooks/usePolledFetch';
import { useLocale, useTranslate } from '@/i18n';
import { buildDeleteConfirm } from '@/lib/delete-confirmations';
import { editorFetch } from '@/lib/editor-fetch';
import type { PhoneView } from '@/lib/phone-session-policy';
import type { PhoneApiEntry, PhonesApiResponse } from '@/lib/phones-api-types';
import { formatLastSeen } from '@/lib/time-format';
import { useConfirmStore } from '@/stores/confirm-store';

/** A view as one choice in the list: `grownUp`, `everybody`, `nobody`, or `one:` and the child. */
function choiceOf(view: PhoneView): string {
  if (view.kind === 'grownUp') return 'grownUp';
  if (view.everybody) return 'everybody';
  return view.memberId ? `one:${view.memberId}` : 'nobody';
}

/** What the hub is asked for. Nobody is never asked for: it is what is left when a child leaves the family. */
function viewFor(choice: string) {
  if (choice === 'grownUp') return { kind: 'grownUp' };
  return choice === 'everybody' ? { kind: 'kid', everybody: true } : { kind: 'kid', memberId: choice.slice('one:'.length) };
}

/**
 * The phones signed in with the Home Screens app: what each is called, whose
 * it is, when it was last used, what it is for (a grown-up, or kid view for
 * one child or all of them), and Remove, which signs that one phone out.
 * Says nothing until there is one, as the walls list does.
 */
export default function PhonesPanel() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const locale = useLocale();
  const { members } = useFamilyData();
  const [phones, setPhones] = useState<PhoneApiEntry[]>([]);
  const [failed, setFailed] = useState<'remove' | 'view' | null>(null);

  const poll = useCallback(async (isMounted: () => boolean) => {
    try {
      const res = await editorFetch('/api/phones');
      if (!res.ok) return;
      const answer = (await res.json()) as PhonesApiResponse;
      if (isMounted()) setPhones(answer.phones);
    } catch {
      // Keep what we had; the next turn tries again.
    }
  }, []);
  usePolledFetch(poll, [], { intervalMs: 15_000, pauseWhenHidden: true });

  const remove = async (phone: PhoneApiEntry) => {
    const ok = await useConfirmStore.getState().confirm(
      buildDeleteConfirm({ verb: 'remove', name: phone.name, consequence: t('settings.securityPage.phones.removeConsequence') }, tCore),
    );
    if (!ok) return;
    let gone = false;
    try {
      const res = await editorFetch(`/api/phones/${encodeURIComponent(phone.id)}`, { method: 'DELETE' });
      // Already signed out by itself is what was asked for.
      gone = res.ok || res.status === 404;
    } catch {
      // Said below.
    }
    setFailed(gone ? null : 'remove');
    // A removal that could not be saved keeps its row, so it can be tried again.
    if (gone) setPhones((now) => now.filter((other) => other.id !== phone.id));
  };

  const changeView = async (phone: PhoneApiEntry, choice: string) => {
    let view: PhoneView | null = null;
    try {
      const res = await editorFetch(`/api/phones/${encodeURIComponent(phone.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ view: viewFor(choice) }),
      });
      if (res.ok) ({ view } = (await res.json()) as { view: PhoneView });
    } catch {
      // Said below.
    }
    setFailed(view ? null : 'view');
    // The choice moves once the hub has saved it, so it never shows a phone as handed over when it is not.
    if (view) setPhones((now) => now.map((other) => (other.id === phone.id ? { ...other, view } : other)));
  };

  if (phones.length === 0) return null;
  const lastUsedFirst = [...phones].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  return (
    <div className="rounded-lg border border-hs-border bg-hs-panel/40 px-4 py-3.5" data-testid="phones-panel" data-field-id="security.phones">
      <div className="text-[13px] font-semibold text-hs-text-primary">{t('settings.securityPage.phones.heading')}</div>
      <FieldHint>{t('settings.securityPage.phones.hint')}</FieldHint>
      <FieldHint className="mb-3">{t('settings.securityPage.phones.view.hint')}</FieldHint>
      <div className="space-y-2">
        {lastUsedFirst.map((phone) => {
          const person = members.find((member) => member.id === phone.memberId);
          return (
            <div key={phone.id} className="rounded-md border border-hs-border-strong bg-hs-card px-3 py-2.5 flex items-center gap-3 flex-wrap" data-testid={`phone-${phone.id}`}>
              <div className="flex-1 min-w-[120px]">
                <div className="text-[13px] font-medium text-hs-text-primary break-words">{phone.name}</div>
                <div className="flex items-center gap-3 text-[11px] text-hs-text-faint mt-0.5 flex-wrap">
                  {person && <span>{person.name}</span>}
                  <span>{t('settings.securityPage.phones.lastUsed', { time: formatLastSeen(phone.lastSeenAt, locale) })}</span>
                </div>
              </div>
              <select
                aria-label={t('settings.securityPage.phones.view.label', { name: phone.name })}
                value={choiceOf(phone.view)}
                onChange={(e) => void changeView(phone, e.target.value)}
                className={`${INPUT_CLASS} !w-auto max-w-full`}
              >
                <option value="grownUp">{t('settings.securityPage.phones.view.grownUp')}</option>
                <option value="everybody">{t('settings.securityPage.phones.view.everybody')}</option>
                {members.map((member) => (
                  <option key={member.id} value={`one:${member.id}`}>{t('settings.securityPage.phones.view.one', { name: member.name })}</option>
                ))}
                {choiceOf(phone.view) === 'nobody' && <option value="nobody" disabled>{t('settings.securityPage.phones.view.nobody')}</option>}
              </select>
              <Button variant="ghost" size="sm" className="!text-hs-danger" onClick={() => remove(phone)}>
                {tCore('actions.remove')}
              </Button>
            </div>
          );
        })}
      </div>
      {failed && <p className="text-xs text-hs-danger mt-2" role="alert">{t(failed === 'view' ? 'settings.securityPage.phones.view.failed' : 'settings.securityPage.phones.removeFailed')}</p>}
    </div>
  );
}
