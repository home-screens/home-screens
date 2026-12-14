import { describe, expect, it } from 'vitest';
import { BACK_CHIP_HOME, backChipPlace } from '../back-chip-place';

const landscape = { w: 1920, h: 1080 };

describe('backChipPlace', () => {
  it('stays bottom left when nothing on every screen reaches its row', () => {
    expect(backChipPlace([], landscape)).toEqual(BACK_CHIP_HOME);
    // A clock in the top corner, and a dock that ends above the chip's row.
    expect(backChipPlace([{ x: 1500, y: 40, w: 380, h: 200 }, { x: 0, y: 700, w: 1920, h: 200 }], landscape)).toEqual(BACK_CHIP_HOME);
  });

  it('stops short of a dock that starts along its row', () => {
    // A dock from x 700 along the bottom: the chip ends 24 px before it.
    expect(backChipPlace([{ x: 700, y: 960, w: 1180, h: 100 }], landscape)).toEqual({ left: 44, maxWidth: 632, lift: 0 });
  });

  it('moves along the row past a module in the corner, to the first gap wide enough', () => {
    expect(backChipPlace([{ x: 0, y: 940, w: 200, h: 140 }], landscape)).toEqual({ left: 224, maxWidth: 900, lift: 0 });
    // A gap too narrow for the chip is passed over.
    expect(backChipPlace([{ x: 100, y: 960, w: 300, h: 100 }, { x: 600, y: 960, w: 400, h: 100 }], landscape))
      .toEqual({ left: 1024, maxWidth: 852, lift: 0 });
  });

  it('rises above a dock that fills the row', () => {
    // A dock across the whole bottom from y 960: the chip's bottom goes 24 px above it.
    const place = backChipPlace([{ x: 0, y: 960, w: 1920, h: 120 }], landscape);
    expect(place).toEqual({ left: 44, maxWidth: 900, lift: 1036 - 936 });
  });

  it('stays put rather than rise off the top of the frame', () => {
    expect(backChipPlace([{ x: 0, y: 0, w: 1920, h: 1080 }], landscape)).toEqual(BACK_CHIP_HOME);
  });
});
