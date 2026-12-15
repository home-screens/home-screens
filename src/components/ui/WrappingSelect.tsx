'use client';

import { ChevronDown } from 'lucide-react';
import { useElementBox } from '@/hooks/useElementBox';

interface WrappingSelectProps<T extends string> {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** The box, drawn and picked alike: a tier from `input-classes.ts` with its width. */
  boxClassName: string;
  /** Spacing around the box (`mt-1`), kept off the select that lies over it. */
  className?: string;
  'aria-label': string;
  /** On the real select, so tests pick and read it as any other select. */
  'data-testid'?: string;
  /** On the drawn words. */
  nameTestId?: string;
}

/**
 * A select whose chosen option is always read whole. A select cannot wrap
 * its text, and the editor's columns are narrow (more so inside a condition
 * group, and again in a group inside a group), so in several languages the
 * chosen words were cut off mid-word with no ellipsis and read as a
 * different sentence. The chosen option is drawn as text that wraps, and the
 * real select lies over it, invisible, for the pick itself: the browser's
 * own list, keyboard and screen reader all work as for any other select.
 *
 * Words wrap whole. Only where one word is wider than the box ("Uhrzeit"
 * four groups deep, "Sonnenuntergang") does it break, at a syllable with a
 * hyphen in the page's language rather than at whichever letter reaches the
 * edge; while every word fits, nothing is hyphenated, so "Feste Uhrzeit"
 * never becomes "Feste Uhr-zeit".
 *
 * Use it where a choice's meaning lives in a sentence-long option; a select
 * of short words (days, units) needs none of this.
 */
export default function WrappingSelect<T extends string>({
  value,
  options,
  onChange,
  boxClassName,
  className,
  'aria-label': ariaLabel,
  'data-testid': testId,
  nameTestId,
}: WrappingSelectProps<T>) {
  const chosen = options.find((option) => option.value === value)?.label ?? '';
  const [roomRef, room] = useElementBox<HTMLSpanElement>();
  const [widestRef, widest] = useElementBox<HTMLSpanElement>('border');
  const hyphenate = room.width > 0 && widest.width > room.width;
  // Spans, not divs: it often sits inside a <label> beside its caption.
  return (
    <span className={`relative block min-w-0 ${className ?? ''}`}>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        aria-label={ariaLabel}
        data-testid={testId}
        className={`${boxClassName} peer absolute inset-0 h-full cursor-pointer opacity-0`}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
      <span
        aria-hidden="true"
        data-testid={nameTestId}
        className={`${boxClassName} pointer-events-none flex items-center gap-1 peer-focus:border-hs-accent`}
      >
        <span ref={roomRef} className={`min-w-0 flex-1 break-words ${hyphenate ? 'hyphens-auto' : ''}`}>{chosen}</span>
        <ChevronDown size={12} className="shrink-0 text-hs-text-faint" />
        {/* The chosen words at their narrowest, out of sight in a box with no
            size: as wide as the longest word. Written by CSS from an
            attribute, so the box's own text stays the chosen option alone. */}
        <span className="invisible absolute left-0 top-0 h-0 w-0 overflow-hidden">
          <span ref={widestRef} data-words={chosen} className="block w-min whitespace-normal hyphens-manual before:content-[attr(data-words)]" />
        </span>
      </span>
    </span>
  );
}
