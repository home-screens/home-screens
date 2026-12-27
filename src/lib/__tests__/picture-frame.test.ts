import { describe, expect, it } from 'vitest';
import { cardTilt, fitTiltedPrint, framePaper, isPrint, pictureFrame, printShape } from '../picture-frame';

describe('pictureFrame and cardTilt', () => {
  it('reads anything that is not a frame as none', () => {
    expect(pictureFrame(undefined)).toBe('none');
    expect(pictureFrame('gold')).toBe('none');
    expect(pictureFrame('polaroid')).toBe('polaroid');
    expect(pictureFrame('border')).toBe('border');
  });

  it('holds a tilt to 45 degrees either way and reads junk as straight', () => {
    expect(cardTilt(90)).toBe(45);
    expect(cardTilt(-200)).toBe(-45);
    expect(cardTilt(6.6)).toBe(7);
    expect(cardTilt('7')).toBe(0);
    expect(cardTilt(NaN)).toBe(0);
  });

  it('draws the plain card only for no frame and no tilt', () => {
    expect(isPrint('none', 0)).toBe(false);
    expect(isPrint('none', 3)).toBe(true);
    expect(isPrint('border', 0)).toBe(true);
  });
});

describe('framePaper', () => {
  it('gives a Polaroid a wide foot and a border the same edge all round', () => {
    const polaroid = framePaper('polaroid', 400, 480);
    expect(polaroid.foot).toBeGreaterThan(polaroid.edge * 3);
    const border = framePaper('border', 400, 480);
    expect(border.foot).toBe(border.edge);
    expect(framePaper('none', 400, 480)).toEqual({ edge: 0, foot: 0 });
  });
});

describe('printShape', () => {
  it('makes the window in a Polaroid the shape of its picture', () => {
    for (const picture of [3 / 4, 1, 4 / 3]) {
      const width = 400;
      const height = width / printShape('polaroid', picture);
      const paper = framePaper('polaroid', width, height);
      const window = (width - paper.edge * 2) / (height - paper.edge - paper.foot);
      expect(window).toBeCloseTo(picture, 1);
    }
  });

  it('leaves an unframed print the shape of its picture', () => {
    expect(printShape('none', 1.5)).toBe(1.5);
    expect(printShape('border', 1.5)).toBe(1.5);
  });
});

describe('fitTiltedPrint', () => {
  const corners = (print: { left: number; top: number; width: number; height: number }, tilt: number) => {
    const cx = print.left + print.width / 2;
    const cy = print.top + print.height / 2;
    const a = (tilt * Math.PI) / 180;
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
      const x = (sx * print.width) / 2;
      const y = (sy * print.height) / 2;
      return { x: cx + x * Math.cos(a) - y * Math.sin(a), y: cy + x * Math.sin(a) + y * Math.cos(a) };
    });
  };

  it('fills the box when straight', () => {
    expect(fitTiltedPrint({ w: 500, h: 400 }, 0, 0)).toEqual({ left: 0, top: 0, width: 500, height: 400 });
  });

  it.each([-45, -12, 7, 30, 45])('keeps every corner of a print turned %i degrees inside the box, less its shadow room', (tilt) => {
    const box = { w: 540, h: 360 };
    const room = 12;
    const print = fitTiltedPrint(box, tilt, room);
    for (const corner of corners(print, tilt)) {
      expect(corner.x).toBeGreaterThanOrEqual(room - 0.01);
      expect(corner.x).toBeLessThanOrEqual(box.w - room + 0.01);
      expect(corner.y).toBeGreaterThanOrEqual(room - 0.01);
      expect(corner.y).toBeLessThanOrEqual(box.h - room + 0.01);
    }
    // And is as big as it can be: one pair of corners touches.
    const xs = corners(print, tilt).map((c) => c.x);
    const ys = corners(print, tilt).map((c) => c.y);
    const slack = Math.min(Math.min(...xs) - room, Math.min(...ys) - room);
    expect(slack).toBeLessThan(0.5);
  });

  it('keeps the box\'s shape', () => {
    const print = fitTiltedPrint({ w: 600, h: 300 }, 20, 0);
    expect(print.width / print.height).toBeCloseTo(2, 5);
  });

  it('answers an empty print for a box with no room', () => {
    expect(fitTiltedPrint({ w: 10, h: 10 }, 10, 20).width).toBe(0);
  });
});
