'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadDayOverview, type DayOverview, type OverviewDay } from '@/lib/day-overview-client';

/** How often the page asks again while it is in front. */
const OVERVIEW_POLL_MS = 60_000;

/**
 * One day for the Today page. Asked when the page opens, when the day is
 * switched, when the phone comes back to the page, and once a minute while it
 * is in front. Each day's last answer is kept, so switching back and forth
 * never shows an empty page, and an answer that fails leaves the last one up.
 * `failed` is true only while there is nothing to show for the day.
 */
export function useDayOverview(day: OverviewDay) {
  const [answers, setAnswers] = useState<Partial<Record<OverviewDay, DayOverview>>>({});
  const [failedDay, setFailedDay] = useState<OverviewDay | null>(null);
  const asked = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const answer = await loadDayOverview(day, '');
      if (mine !== asked.current) return;
      setAnswers((current) => ({ ...current, [day]: answer }));
      setFailedDay(null);
    } catch {
      if (mine === asked.current) setFailedDay(day);
    }
  }, [day]);

  useEffect(() => {
    void reload();
    const inFront = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    const timer = window.setInterval(inFront, OVERVIEW_POLL_MS);
    document.addEventListener('visibilitychange', inFront);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', inFront);
    };
  }, [reload]);

  const data = answers[day] ?? null;
  return { data, failed: failedDay === day && !data, reload };
}
