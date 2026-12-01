'use client';

import { useEffect } from 'react';
import { LockOpen } from 'lucide-react';
import Toast from '@/components/ui/Toast';
import { useEditorStore } from '@/stores/editor-store';
import { useLayoutLockNoticeStore } from '@/stores/layout-lock-notice-store';
import { getActiveScreens } from '@/lib/editor-multi-display';
import { layoutLockOf } from '@/lib/layout-lock';
import { useTranslate } from '@/i18n';

/** How long the message stays up when nobody answers it. */
const SHOWN_FOR_MS = 6000;

/**
 * Said when a lock refuses a drag, an arrow key, Delete or a new module, so a
 * module that will not move never looks broken. Its one button takes off the
 * lock that refused. Gone once that lock is off by any route, or another
 * screen is picked.
 */
export default function LayoutLockedToast() {
  const t = useTranslate('editor');
  const notice = useLayoutLockNoticeStore((s) => s.notice);
  const clear = useLayoutLockNoticeStore((s) => s.clear);
  const stillLocked = useEditorStore((s) => {
    if (!notice || !s.config || s.selectedScreenId !== notice.screenId) return false;
    const screen = getActiveScreens(s.config, s.selectedDisplayId).find((sc) => sc.id === notice.screenId);
    const mod = notice.moduleId ? screen?.modules.find((m) => m.id === notice.moduleId) : undefined;
    return layoutLockOf(screen, mod) === notice.lock;
  });

  useEffect(() => {
    if (!notice) return;
    if (!stillLocked) { clear(); return; }
    const timer = setTimeout(clear, SHOWN_FOR_MS);
    return () => clearTimeout(timer);
  }, [notice, stillLocked, clear]);

  if (!notice || !stillLocked) return null;
  const screenLock = notice.lock === 'screen';
  return (
    <Toast
      testId="layout-locked-toast"
      message={t(screenLock ? 'canvas.lock.screenToast' : 'canvas.lock.moduleToast')}
      action={{
        label: t(screenLock ? 'canvas.lock.unlockLayout' : 'canvas.lock.unlockModule'),
        icon: LockOpen,
        onClick: () => {
          const store = useEditorStore.getState();
          if (screenLock) store.updateScreen(notice.screenId, { layoutLocked: undefined });
          else if (notice.moduleId) store.updateModule(notice.screenId, notice.moduleId, { locked: undefined });
          clear();
        },
      }}
      onDismiss={clear}
      dismissLabel={t('canvas.lock.dismissToast')}
    />
  );
}
