'use client';

import { useEffect } from 'react';
import { Undo2 } from 'lucide-react';
import Toast from '@/components/ui/Toast';
import { UNDO_WINDOW_MS } from '@/lib/undo-window';
import { useEditorStore } from '@/stores/editor-store';
import { useEditUndoToastStore } from '@/stores/edit-undo-toast-store';
import { useTranslate } from '@/i18n';

/**
 * What a one-press edit just did, with the editor's own undo as a button.
 * Gone once the undo history moves on (Cmd+Z, redo, another edit, a reload):
 * its Undo would otherwise take back whatever happened last.
 */
export default function EditUndoToast() {
  const t = useTranslate('editor');
  const toast = useEditUndoToastStore((s) => s.toast);
  const clear = useEditUndoToastStore((s) => s.clear);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(clear, UNDO_WINDOW_MS);
    const unsubscribe = useEditorStore.subscribe((state) => { if (state._past !== toast.history) clear(); });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [toast, clear]);
  if (!toast) return null;
  return (
    <Toast
      testId={toast.testId ?? 'edit-undo-toast'}
      message={toast.message}
      action={{
        label: t('editUndo.undo'),
        icon: Undo2,
        onClick: () => {
          const store = useEditorStore.getState();
          if (store._past === toast.history) store.undo();
          clear();
        },
      }}
      onDismiss={clear}
      dismissLabel={t('editUndo.dismiss')}
    />
  );
}
