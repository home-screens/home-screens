'use client';

import { useTranslate } from '@/i18n';
import { storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';

/** Shown on every tab while something is wrong with where the hub keeps its data: a tick or a new item made now could be lost. */
export default function StorageProblemBanner() {
  const tCore = useTranslate('core');
  const found = useStorageProblem();
  if (!found) return null;
  return (
    <div
      role="alert"
      data-testid="storage-problem"
      className={found.problem === 'not-kept'
        ? 'mx-4 mt-2 rounded-xl border border-hs-warning/30 bg-hs-warning/[0.08] px-4 py-3 text-[13px] text-hs-warning-ink'
        : 'mx-4 mt-2 rounded-xl border border-hs-danger/30 bg-hs-danger/[0.08] px-4 py-3 text-[13px] text-hs-danger'}
    >
      {storageProblemText(found, tCore)}
    </div>
  );
}
