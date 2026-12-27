/**
 * The paper around a picture and the tilt it sits at: the one set of rules
 * the Image card, the Photo Slideshow card and the Full-Screen Photo's
 * collage all draw a print by, so a Polaroid looks the same wherever it is.
 */

import type { PictureFrame } from '@/types/config';

/** The off-white of photo paper. Never the theme's: paper is paper on every wall. */
export const FRAME_PAPER = '#fbfaf6';
/** The ink a caption is written in. */
export const FRAME_CAPTION_INK = '#2b2b33';

/** How far a card's picture may be turned either way, in degrees. */
export const MAX_CARD_TILT = 45;

/** A stored frame, or none for anything else (an absent key, a hand-edited value). */
export function pictureFrame(value: unknown): PictureFrame {
  return value === 'border' || value === 'polaroid' ? value : 'none';
}

/** A stored tilt held to what the slider offers; anything that is not a number is straight. */
export function cardTilt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-MAX_CARD_TILT, Math.min(MAX_CARD_TILT, Math.round(value)));
}

/** Whether a card's picture is drawn as a print (framed or turned) and not as the plain card. */
export function isPrint(frame: PictureFrame, tilt: number): boolean {
  return frame !== 'none' || tilt !== 0;
}

export interface FramePaper {
  /** Paper on the left, right and top of the picture, in pixels. */
  edge: number;
  /** Paper under the picture: the Polaroid's wide foot, where a caption goes. */
  foot: number;
}

/** How much paper a frame puts around the picture, for a print this wide and tall. */
export function framePaper(frame: PictureFrame, width: number, height: number): FramePaper {
  if (frame === 'polaroid') return { edge: Math.round(width * 0.045), foot: Math.round(height * 0.17) };
  if (frame === 'border') {
    const edge = Math.round(width * 0.022);
    return { edge, foot: edge };
  }
  return { edge: 0, foot: 0 };
}

/**
 * How much narrower a print is than the picture in it, for a frame: a
 * Polaroid's foot makes the whole print taller than its photo. Width over
 * height of the print, given width over height of the picture.
 */
export function printShape(frame: PictureFrame, pictureShape: number): number {
  if (frame !== 'polaroid') return pictureShape;
  // picture = (w - 2e) x (h - e - f), with e = 0.045 w and f = 0.17 h.
  return pictureShape * (0.83 / 0.91) / (1 + (0.045 / 0.91) * pictureShape);
}

export interface PrintBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The largest print that fits whole inside a card's box when turned. The
 * wall and the editor both cut a module off at its box, so a tilted print is
 * made smaller, never clipped. `room` is kept clear on every side for the
 * print's shadow.
 */
export function fitTiltedPrint(box: { w: number; h: number }, tilt: number, room: number): PrintBox {
  const w = Math.max(0, box.w - room * 2);
  const h = Math.max(0, box.h - room * 2);
  const angle = (Math.abs(tilt) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const scale = w > 0 && h > 0 ? Math.min(1, w / (w * cos + h * sin), h / (w * sin + h * cos)) : 0;
  const width = w * scale;
  const height = h * scale;
  return { left: (box.w - width) / 2, top: (box.h - height) / 2, width, height };
}

/** The room a card keeps for its print's shadow: none for the plain picture. */
export function printShadowRoom(box: { w: number; h: number }): number {
  return Math.round(Math.min(box.w, box.h) * 0.035);
}

/** The shadow under a print, sized to it. */
export function printShadow(width: number): string {
  const lift = Math.max(2, Math.round(width * 0.03));
  return `0 1px 3px rgba(0,0,0,0.35), 0 ${Math.round(lift / 2)}px ${lift}px rgba(0,0,0,0.4)`;
}
