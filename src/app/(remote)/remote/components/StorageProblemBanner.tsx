'use client';

import { useTranslate } from '@/i18n';
import { cannotSave, storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';

/**
 * Shown on every tab while something is wrong with where the hub keeps its
 * data: a tick or a new item made now could be lost.
 *
 * `forKids` is the kids' page: it speaks only while nothing at all can be
 * saved, and to the child, in words they can read. What to fix, and the
 * warnings that leave saving working, are for the grown-ups' pages. Running
 * low on room is the editor's to say: it is about updating Home Screens.
 */
export default function StorageProblemBanner({ forKids = false }: { forKids?: boolean }) {
  const t = useTranslate('remote');
  const tCore = useTranslate('core');
  const found = useStorageProblem();
  if (!found || found.problem === 'low-space') return null;
  if (forKids) {
    if (!cannotSave(found)) return null;
    return (
      <div
        role="alert"
        data-testid="storage-problem"
        className="mt-3 rounded-xl border border-hs-danger/30 bg-hs-danger/[0.08] px-4 py-3 text-[13px] text-hs-danger"
      >
        {t('choresKidView.cannotSave')}
      </div>
    );
  }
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
