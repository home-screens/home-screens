'use client';

import { useTranslate } from '@/i18n';
import { storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';
import Toast from '@/components/ui/Toast';

/**
 * Stands for as long as something is wrong with where the hub keeps its
 * data, with nothing to wave it off: while it shows, edits are lost on the
 * next reload, refused, or gone with the container.
 */
export default function StorageProblemToast() {
  const tCore = useTranslate('core');
  const found = useStorageProblem();
  if (!found) return null;
  // Losing everything later is a warning; losing every edit now is not.
  return <Toast tone={found.problem === 'not-kept' ? 'warning' : 'danger'} testId="storage-problem" message={storageProblemText(found, tCore)} />;
}
