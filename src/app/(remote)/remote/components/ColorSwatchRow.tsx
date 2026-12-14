'use client';

import { MEMBER_COLORS } from '@/components/modules/chore-chart/types';
import { useTranslate } from '@/i18n';
import { HIT_TARGET, swatchStyle } from './remote-styles';

/**
 * The row of colour dots a list picks its colour from. `labelledBy` is the id
 * of the heading above it. Each dot sits in a 44 px button, so a small finger
 * lands on the colour it meant.
 */
export default function ColorSwatchRow({ value, onChange, labelledBy }: { value: string; onChange: (color: string) => void; labelledBy: string }) {
  const t = useTranslate('remote');
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', margin: '0 -7px' }} role="group" aria-labelledby={labelledBy}>
      {MEMBER_COLORS.map((c, i) => (
        <button
          key={c}
          type="button"
          aria-label={t('lists.colourSwatch', { number: i + 1 })}
          aria-pressed={value === c}
          onClick={() => onChange(c)}
          style={{ ...HIT_TARGET, width: 44, justifyContent: 'center' }}
        >
          <span aria-hidden="true" style={swatchStyle(c, value === c)} />
        </button>
      ))}
    </div>
  );
}
