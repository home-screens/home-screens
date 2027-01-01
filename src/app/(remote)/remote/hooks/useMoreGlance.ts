'use client';

import { useCallback, useEffect, useState } from 'react';
import { loadDayGlance, type DayGlance } from '@/lib/day-overview-client';

/** How often the bar asks while the page is in front. */
const GLANCE_POLL_MS = 60_000;

/**
 * What is going on in the tabs behind More: tonight's dinner, how many notes
 * are up, a running timer, a reward somebody is waiting on. The bar shows a
 * dot for the last two, and the sheet says each in a line. Asked when the
 * page opens and once a minute while it is in front; `again` asks now (the
 * sheet opening). Null until the first answer, and after one that failed: the
 * tiles then carry no line, which is better than a wrong one.
 */
export function useMoreGlance(): { glance: DayGlance | null; again: () => void } {
  const [glance, setGlance] = useState<DayGlance | null>(null);
  const again = useCallback(() => {
    loadDayGlance().then(setGlance, () => setGlance(null));
  }, []);
  useEffect(() => {
    again();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') again();
    }, GLANCE_POLL_MS);
    return () => window.clearInterval(timer);
  }, [again]);
  return { glance, again };
}
