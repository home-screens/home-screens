'use client';

import type { InputHTMLAttributes, Ref } from 'react';
import { Search, X } from 'lucide-react';
import { MODAL_INPUT_CLASS } from './input-classes';

/**
 * How the box is drawn, by where it sits:
 *   - `sidebar`: above a list in a side column (the module list, the Settings
 *     pages list).
 *   - `modal`: inside a window, on the same tier as the window's other fields.
 */
const TIER_CLASS = {
  sidebar:
    'w-full pl-8 pr-3 py-1.5 text-sm bg-hs-card border border-hs-border-strong rounded-lg text-hs-text-body placeholder:text-hs-text-faint focus:outline-none focus:border-hs-accent',
  modal: `${MODAL_INPUT_CLASS} pl-8`,
} as const;

/**
 * The editor's box for filtering a list as you type: a magnifying glass
 * inside the left edge and, when `clearLabel` is given, an x that empties it.
 *
 * - The placeholder is also the box's name for a screen reader unless
 *   `aria-label` says otherwise.
 * - `onClear` runs after the x empties the box, for a caller that wants the
 *   cursor back in it.
 * - Anything else an input takes (`onKeyDown`, `data-testid`, `autoFocus`)
 *   passes straight through.
 */
export default function SearchInput({
  value,
  onChange,
  tier = 'sidebar',
  clearLabel,
  onClear,
  ref,
  placeholder,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'className'> & {
  value: string;
  onChange: (value: string) => void;
  tier?: keyof typeof TIER_CLASS;
  /** Name of the x button. Leave it out for a box with no x. */
  clearLabel?: string;
  onClear?: () => void;
  ref?: Ref<HTMLInputElement>;
}) {
  return (
    <div className="relative">
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-hs-text-faint"
        aria-hidden
      />
      <input
        ref={ref}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={clearLabel ? `${TIER_CLASS[tier]} pr-8` : TIER_CLASS[tier]}
        {...rest}
      />
      {clearLabel && value && (
        <button
          type="button"
          onClick={() => {
            onChange('');
            onClear?.();
          }}
          aria-label={clearLabel}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-hs-text-faint hover:text-hs-text-body"
        >
          <X className="w-3.5 h-3.5" aria-hidden />
        </button>
      )}
    </div>
  );
}
