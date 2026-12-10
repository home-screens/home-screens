'use client';

import { useTranslate } from '@/i18n';
import { storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';

/** Shown on every tab while the hub cannot save: a tick or a new item made now would be lost. */
export default function StorageProblemBanner() {
  const tCore = useTranslate('core');
  const found = useStorageProblem();
  if (!found) return null;
  return (
    <div
      role="alert"
      data-testid="storage-problem"
      className="mx-4 mt-2 rounded-xl border border-hs-danger/30 bg-hs-danger/[0.08] px-4 py-3 text-[13px] text-hs-danger"
    >
      {storageProblemText(found, tCore)}
    </div>
  );
}
