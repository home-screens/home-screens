'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslate } from '@/i18n';
import { editorFetch } from '@/lib/editor-fetch';
import { settingsHref } from '@/lib/settings-route';
import { useConfirmStore } from '@/stores/confirm-store';
import { useEditorStore } from '@/stores/editor-store';
import Toast from '@/components/ui/Toast';

/** What the link a family is sent carries: `/editor?plus=on`. */
const PARAM = 'plus';

/** Takes the link's word out of the address, so loading the page again asks nothing. True when it was there. */
function takeFromAddress(): boolean {
  const url = new URL(window.location.href);
  const asked = url.searchParams.get(PARAM) === 'on';
  if (url.searchParams.has(PARAM)) {
    url.searchParams.delete(PARAM);
    window.history.replaceState(null, '', url.toString());
  }
  return asked;
}

/**
 * A family asked to try Home Screens Plus is sent a link to their own
 * editor. Opened by a signed-in grown-up, it asks once whether to turn Plus
 * on for this hub, and on yes goes to its page in Settings, which is there
 * from that moment. On a hub that offers it already the link just opens that
 * page. Nothing is asked of the hub before the yes.
 */
export default function PlusLinkWatcher() {
  const t = useTranslate('editor');
  const tCore = useTranslate('core');
  const router = useRouter();
  const loaded = useEditorStore((s) => s.config !== null);
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  const began = useRef(false);

  useEffect(() => {
    if (takeFromAddress()) setAsked(true);
  }, []);

  useEffect(() => {
    // Whether this hub offers it already comes with the editor's first read.
    if (!asked || !loaded || began.current) return;
    began.current = true;
    const open = () => router.push(`/editor/settings${settingsHref({ kind: 'defaults', page: 'remoteAccess' })}`);
    void (async () => {
      if (useEditorStore.getState().remoteAccessOffered) return open();
      const yes = await useConfirmStore.getState().confirm({
        title: t('plusLink.title'), message: t('plusLink.message'), confirmLabel: t('plusLink.confirm'), variant: 'primary',
      });
      if (!yes) return;
      try {
        const res = await editorFetch('/api/remote-access/offer', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }),
        });
        if (!res.ok) throw new Error(`refused: ${res.status}`);
        // The read says the hub offers it now, which is what puts the page in Settings.
        await useEditorStore.getState().loadConfig();
        open();
      } catch {
        setFailed(true);
      }
    })();
  }, [asked, loaded, router, t]);

  if (!failed) return null;
  return <Toast tone="danger" testId="plus-link-failed" message={t('plusLink.failed')} onDismiss={() => setFailed(false)} dismissLabel={tCore('actions.close')} />;
}
