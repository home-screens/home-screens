'use client';

import { useCallback, useLayoutEffect, useRef } from 'react';

/** Rounding between a measured box and the content laid out in it. */
const SLACK_PX = 1;

/**
 * Whether what `view` draws reaches past its box. The scroll height sees what
 * runs out at the bottom, however deep it sits; content centred in the view
 * runs out at the top too, which only its own boxes show.
 */
function runsOut(view: HTMLElement): boolean {
  if (view.scrollHeight > view.clientHeight + SLACK_PX) return true;
  const top = view.getBoundingClientRect().top - SLACK_PX;
  return [...(view.firstElementChild?.children ?? [])].some((el) => {
    const box = el.getBoundingClientRect();
    return box.height > 0 && box.top < top;
  });
}

/**
 * Takes an extra line under a card's view away while the view needs its room.
 *
 * On a small card the "Any day this week" line pushed the next meal's own
 * heading out of the top. The meal is what the card is for, so the line goes
 * rather than the heading. Judged with the line in place, before paint, on
 * every render and whenever the card changes size, and written straight to
 * the line's own style: a state would draw once with it and once without.
 */
export function useLineGivesWay(): {
  cardRef: (el: HTMLDivElement | null) => void;
  viewRef: React.RefObject<HTMLDivElement | null>;
  lineRef: React.RefObject<HTMLDivElement | null>;
} {
  const viewRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const observer = useRef<ResizeObserver | null>(null);

  const judge = useCallback(() => {
    const line = lineRef.current;
    if (!line) return;
    line.style.display = '';
    if (viewRef.current && runsOut(viewRef.current)) line.style.display = 'none';
  }, []);

  useLayoutEffect(judge);

  const cardRef = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!el || typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(judge);
    observer.current.observe(el);
  }, [judge]);

  return { cardRef, viewRef, lineRef };
}
