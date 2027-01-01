import { describe, it, expect } from 'vitest';
import { paintingFits, sameShape } from '../art-fit';

const CANVAS = { w: 1080, h: 1920 };

describe('paintingFits', () => {
  it('applies the orientation and shape tolerance', () => {
    const wide = { width: 3000, height: 2000 };
    expect(paintingFits(wide, {}, CANVAS)).toBe(true);
    expect(paintingFits(wide, { orientation: 'portrait' }, CANVAS)).toBe(false);
    expect(paintingFits(wide, { orientation: 'landscape' }, CANVAS)).toBe(true);
    expect(paintingFits({ width: 1100, height: 1900 }, { aspectTolerance: 0.1 }, CANVAS)).toBe(true);
    expect(paintingFits(wide, { aspectTolerance: 0.5 }, CANVAS)).toBe(false);
    expect(paintingFits({ width: 0, height: 0 }, {}, CANVAS)).toBe(false);
  });
});

describe('sameShape', () => {
  it('lets a painting within three hundredths of the screen\'s shape pass for it', () => {
    expect(sameShape(1080, 1920, CANVAS)).toBe(true);
    expect(sameShape(1110, 1920, CANVAS)).toBe(true);
    expect(sameShape(1150, 1920, CANVAS)).toBe(false);
  });
});
