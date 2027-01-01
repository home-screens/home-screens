'use client';

import LabeledField from '@/components/ui/LabeledField';
import { radioGroupKeyDown, radioTabIndex } from '@/components/ui/radio-group-keys';

export interface ArtSwatch<T extends string> {
  value: T;
  label: string;
  /** A CSS background: a colour, or a gradient for "from the painting". */
  paint: string;
  /** Drawn as an empty, dashed square ("None"). */
  empty?: boolean;
}

/** Colour squares to choose one from: the frame, the mat or what is behind a painting. */
export default function ArtSwatches<T extends string>({ label, options, value, onChange, testId, columns = 5, hint }: {
  label: string;
  options: ReadonlyArray<ArtSwatch<T>>;
  value: T;
  onChange: (value: T) => void;
  testId: string;
  /** Squares per row: five just fit the panel; four leave the names more room. */
  columns?: 4 | 5;
  hint?: string;
}) {
  const values = options.map((option) => option.value);
  return (
    <LabeledField label={label} as="div" hint={hint}>
      <div className={`grid gap-y-2 ${columns === 4 ? 'grid-cols-4' : 'grid-cols-5'}`} role="radiogroup" aria-label={label} data-testid={testId} onKeyDown={radioGroupKeyDown(values, value, onChange)}>
        {options.map((option) => {
          const chosen = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={chosen}
              tabIndex={radioTabIndex(values, value, option.value)}
              data-value={option.value}
              onClick={() => onChange(option.value)}
              className="flex min-w-0 flex-col items-center gap-1 text-center text-[10px] leading-tight text-hs-text-muted hover:text-hs-text-body"
            >
              <span
                className={`block h-[34px] w-[34px] rounded-md border ${option.empty ? 'border-dashed' : ''} border-hs-border-strong ${chosen ? 'outline outline-2 outline-offset-2 outline-hs-accent' : ''}`}
                style={{ background: option.paint }}
              />
              <span className={chosen ? 'text-hs-text-body' : undefined}>{option.label}</span>
            </button>
          );
        })}
      </div>
    </LabeledField>
  );
}
