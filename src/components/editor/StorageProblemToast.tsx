'use client';

import { useTranslate } from '@/i18n';
import { storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';
import Toast from '@/components/ui/Toast';

/**
 * Stands for as long as the hub cannot save, with nothing to wave it off:
 * every edit made while it shows is lost on the next reload.
 */
export default function StorageProblemToast() {
  const tCore = useTranslate('core');
  const found = useStorageProblem();
  if (!found) return null;
  return <Toast tone="danger" testId="storage-problem" message={storageProblemText(found, tCore)} />;
}
