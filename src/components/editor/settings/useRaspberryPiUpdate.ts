'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslate } from '@/i18n';
import { NO_COPY_CODE } from '@/lib/backup-restore-flow';
import { editorFetch } from '@/lib/editor-fetch';
import { refusalSentence } from '@/lib/hub-request';
import { useConfirmStore } from '@/stores/confirm-store';
import { isRunActive, type SystemUpdateAnswer } from '@/lib/system-update-rules';

const POLL_MS = 2_000;

type Answer = SystemUpdateAnswer & { log?: string };
type Action = 'start' | 'stop' | 'dismiss' | 'check';

export interface RaspberryPiUpdate {
  /** Null until the hub has answered. */
  answer: Answer | null;
  /** A copy is being saved or the update is somewhere before its end. */
  active: boolean;
  checking: boolean;
  starting: boolean;
  error: string | null;
  /** What to send again once the device's password has been accepted. */
  needsPasswordFor: Action | null;
  showLog: boolean;
  setShowLog: (show: boolean) => void;
  send: (action: Action, options?: { withoutCopy?: boolean }) => Promise<void>;
  cancelPassword: () => void;
}

/**
 * The Raspberry Pi update as the page sees it. The update runs on the Pi, so
 * this only asks how it is going, and keeps what it last heard while the hub
 * is away for the restart.
 */
export function useRaspberryPiUpdate(): RaspberryPiUpdate {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [checking, setChecking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsPasswordFor, setNeedsPasswordFor] = useState<Action | null>(null);
  const [showLog, setShowLog] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await editorFetch(`/api/system/system-update${showLog ? '?log=1' : ''}`);
      if (res.ok) setAnswer(await res.json() as Answer);
    } catch {
      // Away for the restart. The next ask tries again.
    }
  }, [showLog]);

  useEffect(() => { void refresh(); }, [refresh]);

  const active = starting || answer?.copying === true || isRunActive(answer?.run ?? null);
  useEffect(() => {
    if (!active) return;
    let asking = false;
    const timer = setInterval(() => {
      if (asking) return;
      asking = true;
      void refresh().finally(() => { asking = false; });
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  async function send(action: Action, { withoutCopy = false } = {}): Promise<void> {
    setError(null);
    setNeedsPasswordFor(null);
    if (action === 'check') setChecking(true);
    if (action === 'start') setStarting(true);
    let askAboutCopy = false;
    try {
      // Saving the copy and looking for updates both take as long as they take.
      const res = action === 'check'
        ? await editorFetch('/api/system/system-update/check', { method: 'POST', timeoutMs: null })
        : await editorFetch('/api/system/system-update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, ...(withoutCopy ? { withoutCopy } : {}) }),
          timeoutMs: null,
        });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as { needsSudoPassword?: boolean; code?: string };
        if (data.needsSudoPassword) setNeedsPasswordFor(action);
        else if (data.code === NO_COPY_CODE) askAboutCopy = true;
        else setError(refusalSentence(data, tCore) ?? tCore('refusals.failed'));
      }
      await refresh();
    } catch {
      setError(tCore('refusals.unreachable'));
    } finally {
      if (action === 'check') setChecking(false);
      if (action === 'start') setStarting(false);
    }
    // The window before this one promised a copy, so going on without is theirs to say.
    if (askAboutCopy && await useConfirmStore.getState().confirm({
      title: t('settings.systemPage.raspberryPi.noCopy.title'),
      message: t('settings.systemPage.raspberryPi.noCopy.line'),
      confirmLabel: t('settings.systemPage.raspberryPi.dialog.confirmAnyway'),
      variant: 'danger',
    })) await send('start', { withoutCopy: true });
  }

  return {
    answer, active, checking, starting, error, needsPasswordFor, showLog, setShowLog, send,
    cancelPassword: () => setNeedsPasswordFor(null),
  };
}
