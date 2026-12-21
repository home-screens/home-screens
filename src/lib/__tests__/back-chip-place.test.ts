import { describe, expect, it } from 'vitest';
import { BACK_CHIP_HOME, backChipClearPx, backChipPlace } from '../back-chip-place';

const landscape = { w: 1920, h: 1080 };

describe('backChipPlace', () => {
  it('stays bottom left when nothing on every screen reaches its row', () => {
    expect(backChipPlace([], landscape)).toEqual(BACK_CHIP_HOME);
    // A clock in the top corner, and a dock that ends above the chip's row.
    expect(backChipPlace([{ x: 1500, y: 40, w: 380, h: 200 }, { x: 0, y: 700, w: 1920, h: 200 }], landscape)).toEqual(BACK_CHIP_HOME);
  });

  it('stops short of a dock that starts along its row', () => {
    // A dock from x 700 along the bottom: the chip ends 24 px before it.
    expect(backChipPlace([{ x: 700, y: 960, w: 1180, h: 100 }], landscape)).toEqual({ look: 'banner', left: 44, maxWidth: 632, lift: 0 });
  });

  it('moves along the row past a module in the corner, to the first gap wide enough', () => {
    expect(backChipPlace([{ x: 0, y: 940, w: 200, h: 140 }], landscape)).toEqual({ look: 'banner', left: 224, maxWidth: 900, lift: 0 });
    // A gap too narrow for the chip is passed over.
    expect(backChipPlace([{ x: 100, y: 960, w: 300, h: 100 }, { x: 600, y: 960, w: 400, h: 100 }], landscape))
      .toEqual({ look: 'banner', left: 1024, maxWidth: 852, lift: 0 });
  });

  it('rises above a dock that fills the row', () => {
    // A dock across the whole bottom from y 960: the chip's bottom goes 24 px above it.
    const place = backChipPlace([{ x: 0, y: 960, w: 1920, h: 120 }], landscape);
    expect(place).toEqual({ look: 'banner', left: 44, maxWidth: 900, lift: 1036 - 936 });
  });

  it('stays put rather than rise off the top of the frame', () => {
    expect(backChipPlace([{ x: 0, y: 0, w: 1920, h: 1080 }], landscape)).toEqual(BACK_CHIP_HOME);
  });

  describe('the small button', () => {
    const small = (corner?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right') => ({ look: 'small' as const, corner });

    it('sits in its corner, bottom left when none is named', () => {
      expect(backChipPlace([], landscape, small())).toEqual({ look: 'small', left: 44, top: 964, maxWidth: 72, lift: 0 });
      expect(backChipPlace([], landscape, small('bottom-right'))).toMatchObject({ left: 1804, top: 964 });
      expect(backChipPlace([], landscape, small('top-left'))).toMatchObject({ left: 44, top: 44 });
      expect(backChipPlace([], landscape, small('top-right'))).toMatchObject({ left: 1804, top: 44 });
    });

    it('moves along its edge past a module shown on every screen', () => {
      // A clock in the bottom-left corner: the button goes 24 px to its right.
      expect(backChipPlace([{ x: 0, y: 940, w: 200, h: 140 }], landscape, small())).toMatchObject({ left: 224, top: 964 });
      // The same on the right edge: it stops 24 px short of the module there.
      expect(backChipPlace([{ x: 1700, y: 940, w: 220, h: 140 }], landscape, small('bottom-right'))).toMatchObject({ left: 1700 - 24 - 72, top: 964 });
      // A module on the other edge is not in its way.
      expect(backChipPlace([{ x: 0, y: 940, w: 200, h: 140 }], landscape, small('top-left'))).toMatchObject({ left: 44, top: 44 });
    });

    it('keeps its corner when a module fills the whole edge', () => {
      expect(backChipPlace([{ x: 0, y: 960, w: 1920, h: 120 }], landscape, small('bottom-right'))).toMatchObject({ left: 1804, top: 964, lift: 0 });
    });
  });

  describe('backChipClearPx', () => {
    it('is the strip under the wide bar, raised with it, and nothing for the small button', () => {
      expect(backChipClearPx(BACK_CHIP_HOME)).toBe(160);
      expect(backChipClearPx({ look: 'banner', lift: 100 })).toBe(260);
      expect(backChipClearPx(backChipPlace([], landscape, { look: 'small' }))).toBe(0);
      expect(backChipClearPx(undefined)).toBe(0);
    });
  });
});
