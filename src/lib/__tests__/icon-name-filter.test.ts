import { describe, it, expect } from 'vitest';
import type { TranslateFn } from '@/i18n';
import { filterIconNames } from '../icon-name-filter';

const LABELS: Record<string, string> = {
  'chore-chart.iconLabels.bed': 'Make the bed',
  'chore-chart.iconLabels.dog': 'Walk the dog',
  'chore-chart.iconLabels.cat': 'Feed the cat',
};
const t = ((key: string) => LABELS[key] ?? key) as TranslateFn;

describe('filterIconNames', () => {
  it('drops a name with no icon behind it before anything is typed', () => {
    expect(filterIconNames(['bed', 'no-such-icon', 'dog'], '', t)).toEqual(['bed', 'dog']);
  });

  it('drops a name with no icon behind it even when the search matches it', () => {
    expect(filterIconNames(['bed', 'no-such-icon'], 'such', t)).toEqual([]);
  });

  it('matches the name or its label, whatever the case', () => {
    expect(filterIconNames(['bed', 'dog', 'cat'], 'DOG', t)).toEqual(['dog']);
    expect(filterIconNames(['bed', 'dog', 'cat'], 'feed', t)).toEqual(['cat']);
  });
});
