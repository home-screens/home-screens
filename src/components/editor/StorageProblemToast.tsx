'use client';

import { useState } from 'react';
import { useTranslate } from '@/i18n';
import { storageProblemText, useStorageProblem } from '@/hooks/useStorageProblem';
import Toast from '@/components/ui/Toast';

/**
 * Stands for as long as something is wrong with where the hub keeps its
 * data, with nothing to wave it off: while it shows, edits are lost on the
 * next reload, refused, or gone with the container.
 *
 * Running low on room is the one that can be waved off, until the page is
 * loaded again: saving still works, and it is said so there is time to make
 * room before an update or a save needs it.
 */
export default function StorageProblemToast() {
  const tCore = useTranslate('core');
  const found = useStorageProblem();
  const [lowSpaceSeen, setLowSpaceSeen] = useState(false);
  if (!found) return null;
  if (found.problem === 'low-space') {
    if (lowSpaceSeen) return null;
    return (
      <Toast
        tone="warning"
        testId="storage-problem"
        message={storageProblemText(found, tCore)}
        onDismiss={() => setLowSpaceSeen(true)}
        dismissLabel={tCore('actions.close')}
      />
    );
  }
  // Losing everything later is a warning; losing every edit now is not.
  return <Toast tone={found.problem === 'not-kept' ? 'warning' : 'danger'} testId="storage-problem" message={storageProblemText(found, tCore)} />;
}
