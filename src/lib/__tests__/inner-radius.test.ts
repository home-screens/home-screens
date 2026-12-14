import { describe, it, expect } from 'vitest';
import { innerRadius } from '../inner-radius';

describe('innerRadius', () => {
  it('is the outer rounding less the border, the same all round', () => {
    expect(innerRadius(80, 20)).toBe('60px');
    expect(innerRadius(12, 0)).toBe('12px');
  });

  it('never goes below zero', () => {
    expect(innerRadius(4, 12)).toBe('0px');
    expect(innerRadius(0, 3)).toBe('0px');
  });

  it('rounds a corner less across where only one side has a border', () => {
    // Left corners: 2px across (8 less the 6px bar), 8px down; right corners stay 8px.
    expect(innerRadius(8, { left: 6 })).toBe('2px 8px 8px 2px / 8px 8px 8px 8px');
    expect(innerRadius(8, { top: 2, bottom: 2 })).toBe('8px 8px 8px 8px / 6px 6px 6px 6px');
  });

  it('reads a missing or broken size as no rounding rather than writing a bad value', () => {
    expect(innerRadius(Number.NaN, 2)).toBe('0px');
    expect(innerRadius(10, { left: Number.NaN })).toBe('0px 10px 10px 0px / 10px 10px 10px 10px');
  });
});
