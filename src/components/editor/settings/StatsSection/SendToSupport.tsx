'use client';

import { useState } from 'react';
import { useTranslate } from '@/i18n';
import Button from '@/components/ui/Button';
import FieldHint from '@/components/ui/FieldHint';
import Notice from '@/components/ui/Notice';
import { isSessionExpired } from '@/lib/editor-fetch';
import { refusalText } from '@/lib/hub-request';
import { useConfirmStore } from '@/stores/confirm-store';
import { useLinkedToPlus } from '../useRemoteAccessStatus';
import { sendToSupport } from './fetchers';

const P = 'settings.statsSection.support';

/** Where a family writes to say what went wrong: the file alone does not. */
const SUPPORT_EMAIL = 'hello@homescreens.dev';

/** Sends the logs to Home Screens support. Only on a hub linked to an account: that is how support knows whose they are. */
export function SendToSupport() {
  const t = useTranslate('editor');
  const linked = useLinkedToPlus();
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);
  if (!linked) return null;

  const send = async () => {
    const ok = await useConfirmStore.getState().confirm({
      title: t(`${P}.confirmTitle`), message: t(`${P}.confirmMessage`), confirmLabel: t(`${P}.confirm`), variant: 'primary',
    });
    if (!ok) return;
    setState('sending');
    setError(null);
    try {
      await sendToSupport();
      setState('sent');
    } catch (e) {
      setState('idle');
      if (!isSessionExpired(e)) setError(refusalText(e, t, 'refusals.supportFile.unreachable'));
    }
  };

  return (
    <div className="mt-4" data-testid="send-to-support">
      <FieldHint>{t(`${P}.hint`)}</FieldHint>
      <Button variant="secondary" size="sm" className="mt-2" onClick={() => void send()} disabled={state === 'sending'}>
        {state === 'sending' ? t(`${P}.sending`) : t(`${P}.button`)}
      </Button>
      {state === 'sent' && <Notice tone="success" size="sm" role="status" className="mt-2">{t(`${P}.sent`, { email: SUPPORT_EMAIL })}</Notice>}
      {error && <Notice tone="danger" size="sm" role="alert" className="mt-2">{error}</Notice>}
    </div>
  );
}
