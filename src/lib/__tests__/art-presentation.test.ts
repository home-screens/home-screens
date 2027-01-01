import { describe, it, expect } from 'vitest';
import type { ArtFrame, ArtMat } from '@/types/config';
import { artHanging, artLayout, artMats, cornerLabel, isArtCaption, labelClearOfDots, lightnessOf, mutedTone, type ArtLabelPlace } from '../art-presentation';
import { PAGINATION_CLEAR_PX } from '../constants';
import { paginationDotsWidth } from '../pagination-dots';

const TALL = { w: 1080, h: 1920 };
const WIDE = { w: 1920, h: 1080 };
/** Monet's The Magpie, the painting the mockup was drawn with. */
const MAGPIE = 960 / 651;
const hung = (mat: ArtMat, frame: ArtFrame = 'black') => ({ size: 'room', frame, mat } as const);
const large = (mat: ArtMat, frame: ArtFrame = 'black') => ({ size: 'large', frame, mat } as const);

describe('artLayout', () => {
  it('hangs a framed painting as large as a tall screen allows, in the exact middle, with the label on the mat', () => {
    // The measurements the tall frame was designed to.
    const layout = artLayout(hung('cream'), MAGPIE, TALL);
    expect(layout.opening).toEqual({ x: 154, y: 698, w: 772, h: 524 });
    // 74 of mat and 16 of moulding on every side, 64 of wall beside the frame.
    expect(layout.frame).toEqual({ x: 64, y: 608, w: 952, h: 704 });
    expect(layout.frame!.y + layout.frame!.h / 2).toBe(TALL.h / 2);
    // Lettering sits in the strip of mat under the painting, clear of the moulding at the sides.
    expect(layout.label).toEqual({ style: 'printed', x: 100, y: 1222, w: 880, tone: 'dark', unit: 1, band: 74 });
  });

  it('does the same on a wide screen, where the screen\'s height is the limit', () => {
    // The measurements the wide frame was designed to.
    const layout = artLayout(hung('cream'), 4000 / 2472, WIDE);
    expect(layout.opening).toEqual({ x: 326, y: 148, w: 1269, h: 784 });
    // 58 of wall above and below the frame.
    expect(layout.frame).toEqual({ x: 236, y: 58, w: 1449, h: 964 });
    expect(layout.label).toEqual({ style: 'printed', x: 272, y: 932, w: 1377, tone: 'dark', unit: 1, band: 74 });
    expect(artLayout(hung('charcoal'), 4000 / 2472, WIDE).label).toMatchObject({ tone: 'light' });
  });

  it('keeps the frame in the middle with wall around it, whatever the screen and the painting\'s shape', () => {
    for (const canvas of [TALL, WIDE, { w: 1080, h: 1080 }]) {
      for (const aspect of [0.5, 0.6, 960 / 1239, 1, 1.2, MAGPIE, 1.7, 2.06, 2.6]) {
        const { frame, opening } = artLayout(hung('cream'), aspect, canvas);
        const label = artLayout(hung('cream'), aspect, canvas).label!;
        expect(Math.abs(frame!.x + frame!.w / 2 - canvas.w / 2)).toBeLessThanOrEqual(1);
        expect(Math.abs(frame!.y + frame!.h / 2 - canvas.h / 2)).toBeLessThanOrEqual(1);
        expect(frame!.x).toBeGreaterThanOrEqual(64);
        expect(frame!.y).toBeGreaterThanOrEqual(58);
        expect(opening.w / opening.h).toBeCloseTo(aspect, 1);
        // The mat is the same on every side.
        expect([opening.x - frame!.x, opening.y - frame!.y, frame!.y + frame!.h - (opening.y + opening.h)]).toEqual([90, 90, 90]);
        // The lettering is on the mat: under the painting, above the moulding, between the frame's sides.
        expect(label.y).toBe(opening.y + opening.h);
        expect(label.y + label.band!).toBe(frame!.y + frame!.h - 16);
        expect(label.x).toBeGreaterThan(frame!.x + 16);
        expect(label.x + label.w).toBeLessThan(frame!.x + frame!.w - 16);
      }
    }
  });

  it('gives a frame with no mat a card on the wall under it where there is wall to spare, and no label where there is none', () => {
    const layout = artLayout(hung('none'), MAGPIE, TALL);
    // The frame sits straight on the painting.
    expect(layout).toMatchObject({ mat: 0, bevel: 0, opening: { x: 80, y: 648, w: 920, h: 624 }, frame: { x: 64, y: 632, w: 952, h: 656 } });
    // The card's right edge sits under the frame's, 70 below it.
    expect(layout.label).toEqual({ style: 'placard', x: 686, y: 1358, w: 330, tone: 'dark', unit: 1 });
    // A tall painting still leaves room for the card on a tall screen, with a margin under it.
    const tall = artLayout(hung('none'), 960 / 1239, TALL);
    expect(tall.label).toMatchObject({ style: 'placard', y: tall.frame!.y + tall.frame!.h + 70 });
    expect(tall.label!.y + 170 + 64).toBeLessThanOrEqual(TALL.h);
    // A very tall one fills the height, and so does nearly any painting on a wide screen.
    expect(artLayout(hung('none'), 0.6, TALL).label).toBeNull();
    const wide = artLayout(hung('none'), 4000 / 2472, WIDE);
    expect(wide.label).toBeNull();
    expect(wide.opening).toMatchObject({ w: 1508, h: 932 });
  });

  it('gives a mat that fills the screen a wider painting and larger lettering under it', () => {
    const layout = artLayout(hung('charcoal', 'none'), MAGPIE, TALL);
    expect(layout.opening).toEqual({ x: 92, y: 560, w: 896, h: 608 });
    expect(layout.frame).toBeUndefined();
    expect(layout.label).toMatchObject({ style: 'printed', tone: 'light', x: 92, y: 1222, w: 896 });
    expect(layout.label!.band).toBeUndefined();
    expect(artLayout(hung('cream', 'none'), MAGPIE, TALL).label).toMatchObject({ style: 'printed', tone: 'dark' });
    expect(artLayout(hung('painting', 'none'), MAGPIE, TALL).label).toMatchObject({ style: 'printed', tone: 'dark' });
    expect(artLayout(hung('charcoal', 'none'), MAGPIE, TALL).label).toMatchObject({ style: 'printed', tone: 'light' });
    const wide = artLayout(hung('cream', 'none'), MAGPIE, WIDE);
    expect(Math.abs(wide.opening.x + wide.opening.w / 2 - WIDE.w / 2)).toBeLessThanOrEqual(1);
  });

  it('scales everything with the screen', () => {
    const big = artLayout(hung('cream'), MAGPIE, { w: 2160, h: 3840 });
    expect(big.unit).toBe(2);
    expect(big.opening).toEqual({ x: 308, y: 1397, w: 1544, h: 1047 });
    expect(big.label).toMatchObject({ w: 1760, band: 148 });
  });

  it('makes a painting as large as fits at `large`, with a sliver of wall around a frame and nothing cropped', () => {
    for (const canvas of [TALL, WIDE, { w: 1080, h: 1080 }]) {
      for (const aspect of [0.5, 0.8, 1, MAGPIE, 2.6]) {
        for (const [mat, frame] of [['cream', 'black'], ['none', 'oak'], ['cream', 'none'], ['none', 'none']] as const) {
          const { opening, frame: outer, mat: matWidth, moulding } = artLayout(large(mat, frame), aspect, canvas);
          const wall = frame === 'none' ? 0 : 12;
          const gaps = [opening.x, opening.y].map((gap) => gap - matWidth - moulding);
          // The tighter direction is filled up to the wall that is kept, and the other never goes past it.
          expect(Math.abs(Math.min(...gaps) - wall)).toBeLessThanOrEqual(1);
          expect(Math.abs(opening.x + opening.w / 2 - canvas.w / 2)).toBeLessThanOrEqual(1);
          expect(Math.abs(opening.w / opening.h / aspect - 1)).toBeLessThan(0.01);
          expect(!!outer).toBe(frame !== 'none');
          expect(opening.w).toBeGreaterThan(artLayout(hung(mat, frame), aspect, canvas).opening.w);
        }
      }
    }
  });

  it('keeps the label inside the screen at `large`: on the mat, on the wall under a frame, or in the corner', () => {
    expect(artLayout(large('cream'), MAGPIE, TALL).label).toMatchObject({ style: 'printed', band: 74 });
    expect(artLayout(large('cream'), MAGPIE, TALL).label!.align).toBeUndefined();
    // The mat that fills the screen prints it in the same strip, since there is no more mat than that.
    expect(artLayout(large('charcoal', 'none'), MAGPIE, TALL).label).toMatchObject({ style: 'printed', band: 74, tone: 'light' });
    const card = artLayout(large('none', 'oak'), MAGPIE, TALL).label!;
    expect(card).toMatchObject({ style: 'placard', x: 1080 - 64 - 330 });
    expect(artLayout(large('none', 'oak'), MAGPIE, WIDE).label).toBeNull();
    expect(artLayout(large('none', 'none'), MAGPIE, TALL).label).toEqual(cornerLabel(TALL));
  });

  describe('labelClearOfDots', () => {
    const dots = (screens: number, scale = 1) => ({ width: paginationDotsWidth(screens) * scale, clear: PAGINATION_CLEAR_PX * scale });
    const caption = (place: ArtLabelPlace, title = 'The Magpie') => ({ title, artist: 'Claude Monet', year: 1868, museum: 'Orsay', place });
    const onMat = (frame: 'black' | 'none', canvas = WIDE) => artLayout(large('cream', frame), MAGPIE, canvas);

    it('keeps the lettering left of however many dots there are, in line with the painting', () => {
      for (const frame of ['black', 'none'] as const) {
        for (const screens of [2, 4, 6, 10, 14]) {
          const { opening, label } = onMat(frame);
          const place = labelClearOfDots(caption(label!), WIDE, dots(screens))!;
          expect(place).toMatchObject({ align: 'left', x: opening.x });
          expect(place.x + place.w).toBeLessThan((WIDE.w - paginationDotsWidth(screens)) / 2);
        }
      }
    });

    it('allows for dots a small touch wall keeps at full size', () => {
      const small = { w: 1024, h: 600 };
      const place = labelClearOfDots(caption(onMat('black', small).label!), small, dots(4))!;
      expect(place.x + place.w).toBeLessThan((small.w - paginationDotsWidth(4)) / 2);
    });

    it('leaves the lettering in the middle with no dots, or well above them', () => {
      const label = onMat('black').label!;
      expect(labelClearOfDots(caption(label), WIDE, { width: 0, clear: 0 })).toBe(label);
      const above = artLayout(hung('cream', 'black'), MAGPIE, WIDE).label!;
      expect(labelClearOfDots(caption(above), WIDE, dots(10))).toBe(above);
      const sheet = artLayout(hung('cream', 'none'), MAGPIE, WIDE).label!;
      expect(labelClearOfDots(caption(sheet), WIDE, dots(10))).toBe(sheet);
      const card = cornerLabel(WIDE);
      expect(labelClearOfDots(caption(card), WIDE, dots(10))).toBe(card);
    });

    it('has no label where the words would be cut short', () => {
      const upright = artLayout(large('cream'), 0.77, WIDE).label!;
      expect(labelClearOfDots(caption(upright, 'Irises'), WIDE, dots(3))).not.toBeNull();
      expect(labelClearOfDots(caption(upright, 'Arles: View from the Wheat Fields'), WIDE, dots(3))).toBeNull();
      expect(labelClearOfDots(caption(onMat('black').label!, 'The Thames from the Terrace of Somerset House, Looking toward Westminster'), WIDE, dots(3))).toBeNull();
    });
  });

  it('hangs a bare painting on the wall at `room`, with its shadow and a card under it', () => {
    const bare = artLayout(hung('none', 'none'), MAGPIE, TALL);
    expect(bare).toMatchObject({ moulding: 0, mat: 0, bevel: 0, frame: bare.opening, label: { style: 'placard' } });
    expect(bare.opening.x).toBe(64);
  });
});

describe('artHanging', () => {
  it('fills in what was not chosen, and lets go of a mat or a weave that has nothing to sit on', () => {
    expect(artHanging({})).toEqual({ size: 'room', frame: 'black', mat: 'cream', wall: 'charcoal', texture: true });
    expect(artHanging({ frame: 'oak', mat: 'painting' }).mat).toBe('cream');
    expect(artHanging({ frame: 'none', mat: 'painting' }).mat).toBe('painting');
    expect(artHanging({ frame: 'none', mat: 'none' }).texture).toBe(false);
    expect(artMats('gold')).not.toContain('painting');
  });
});

describe('colours and captions', () => {
  it('takes a soft, light colour from a painting, however dark it is', () => {
    expect(mutedTone([171, 167, 146])).toBe('#c9c4b2');
    expect(lightnessOf(mutedTone([20, 20, 30]))).toBeGreaterThanOrEqual(0.6);
  });

  it('places a corner card inside the screen and tells a caption from something else', () => {
    const corner = cornerLabel(TALL);
    expect(corner.x + corner.w).toBeLessThan(TALL.w);
    expect(corner.y).toBeLessThan(TALL.h);
    expect(isArtCaption({ id: 'Q1', file: 'a.jpg', title: 'A', label: 'brief', place: corner })).toBe(true);
    expect(isArtCaption({ id: 'Q1', title: 'A', label: 'sometimes', place: corner })).toBe(false);
    expect(isArtCaption(null)).toBe(false);
  });
});
