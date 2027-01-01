import type { ArtFrame, ArtLabel, ArtMat, ArtSize, ArtWall, PhotoSource } from '@/types/config';

/**
 * How a painting is hung: the colours the editor's swatches show and the hub
 * paints with, and where everything sits on a screen. Pure, so the hub that
 * composes the picture, the wall that draws the label over it and the editor
 * all read the same numbers.
 *
 * Sizes are in "units": one unit is a pixel on a 1080 pixel wide wall, and
 * everything scales with the shorter side of the screen.
 */

export const ART_WALL_COLORS: Readonly<Record<Exclude<ArtWall, 'painting' | 'blur'>, string>> = {
  'charcoal': '#2a2b2e',
  'warm-white': '#d9d3c6',
  'sage': '#3c4a43',
  'dark': '#0b0b0d',
};
export const ART_MAT_COLORS: Readonly<Record<Exclude<ArtMat, 'painting' | 'none'>, string>> = {
  cream: '#ece6d8',
  white: '#f6f4ef',
  charcoal: '#2b2b2e',
};
export const ART_FRAME_COLORS: Readonly<Record<Exclude<ArtFrame, 'none'>, string>> = {
  black: '#1b1b1d',
  oak: '#6b4a2b',
  gold: '#c9b27a',
  white: '#f2f0ea',
};

/** How a painting is hung, with every choice made: what `artHanging` reads out of a source. */
export interface ArtHanging {
  size: ArtSize;
  frame: ArtFrame;
  mat: ArtMat;
  wall: ArtWall;
  /** A faint canvas weave over the painting. */
  texture: boolean;
}

/**
 * The mats a painting can have. Only a mat that fills the screen takes its
 * colour from the painting, and a mat fills the screen when there is no frame.
 */
export const artMats = (frame: ArtFrame): readonly ArtMat[] => (frame === 'none' ? ['cream', 'white', 'charcoal', 'painting', 'none'] : ['cream', 'white', 'charcoal', 'none']);

/** The one reading of a source's hanging: what an unset choice means, and which choices do not go together. */
export function artHanging(source: Pick<Extract<PhotoSource, { kind: 'art' }>, 'size' | 'frame' | 'mat' | 'wall' | 'texture'>): ArtHanging {
  const frame = source.frame ?? 'black';
  const mat = source.mat && artMats(frame).includes(source.mat) ? source.mat : 'cream';
  return { size: source.size ?? 'room', frame, mat, wall: source.wall ?? 'charcoal', texture: source.texture !== false && (frame !== 'none' || mat !== 'none') };
}

/** Whether the mat is all there is around the painting, so nothing shows behind it. */
export const matFillsScreen = ({ frame, mat }: Pick<ArtHanging, 'frame' | 'mat'>): boolean => frame === 'none' && mat !== 'none';

/** How long a `brief` museum label stays before it fades. */
export const ART_LABEL_SECONDS = 15;

type Rgb = readonly [number, number, number];
const CREAM: Rgb = [237, 231, 218];

const hexOf = ([r, g, b]: Rgb) => `#${[r, g, b].map((c) => Math.round(Math.min(Math.max(c, 0), 255)).toString(16).padStart(2, '0')).join('')}`;
export function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** 0 (black) to 1 (white), as the eye weighs the channels. */
export const lightnessOf = (hex: string) => { const [r, g, b] = rgbOf(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };

/** "From the painting": the painting's average colour, pulled almost half way to cream so it sits back behind the picture. */
export function mutedTone(average: Rgb): string {
  let tone = [0, 1, 2].map((i) => average[i] * 0.55 + CREAM[i] * 0.45);
  // A dark painting would give a murky mid-grey: lift it until dark lettering reads on it.
  for (let step = 0; step < 6 && lightnessOf(hexOf(tone as unknown as Rgb)) < 0.6; step++) tone = tone.map((c, i) => c * 0.8 + CREAM[i] * 0.2);
  return hexOf(tone as unknown as Rgb);
}

/** Lettering printed on a mat: light on charcoal, dark on everything else (a colour taken from the painting is always a light one). */
const matLettering = (mat: ArtMat): 'dark' | 'light' => (mat === 'charcoal' ? 'light' : 'dark');

export interface Box { x: number; y: number; w: number; h: number }

export interface ArtLayout {
  /** Pixels per unit on this screen. */
  unit: number;
  /** Where the painting itself shows. */
  opening: Box;
  /** The outer edge of what hangs on the wall and throws a shadow on it: the frame, or the painting itself when it hangs bare. */
  frame?: Box;
  /** Thickness of the frame's moulding, the mat between frame and painting, and the mat's cut edge. */
  moulding: number;
  mat: number;
  bevel: number;
  /** Where the museum label goes, or `null` when the hanging has no place for one (no mat, and no wall to spare under it). */
  label: ArtLabelPlace | null;
}

export interface ArtLabelPlace {
  /** `placard` is a small card on the wall; `printed` is lettering straight on the mat, centred under the painting. */
  style: 'placard' | 'printed';
  x: number;
  y: number;
  w: number;
  /** Lettering colour for `printed`: dark on a light mat, light on a dark one. */
  tone: 'dark' | 'light';
  unit: number;
  /**
   * `printed` inside a frame: the depth of mat under the painting, which the
   * lettering sits in the middle of. It is two short lines, set smaller than
   * on a mat that fills the screen, and `y` is the painting's bottom edge.
   */
  band?: number;
  /** The lettering starts at the left instead of sitting in the middle, where the screen dots are. */
  align?: 'left';
}

const PLACARD_W = 330;

/** The card in the bottom corner, for a painting that fills the screen or sits on a blur. */
export function cornerLabel(canvas: { w: number; h: number }): ArtLabelPlace {
  const unit = Math.min(canvas.w, canvas.h) / 1080;
  return { style: 'placard', x: canvas.w - (PLACARD_W + 64) * unit, y: canvas.h - 250 * unit, w: PLACARD_W * unit, tone: 'dark', unit };
}

/**
 * Bumped whenever a hung painting would be painted differently for the same
 * choices (a new layout, a new shadow). It is part of the saved picture's
 * name, so a wall is never handed a copy painted the old way.
 */
export const ART_HANGING_VERSION = 6;

/** A card on the wall under a painting: the room it takes with a title that wraps once, and the gap between it and the frame. */
const PLACARD_H = 170;
const PLACARD_GAP = 70;
/** The least wall left beside a painting at `room`, and above and below it. */
const EDGE = 64;
const WALL = 58;
/** The sliver of wall kept around a frame at `large`, so its shadow has somewhere to fall. */
const SLIVER = 12;
const MOULDING = 16;
const MAT = 74;
/** How far lettering on the mat inside a frame keeps from the mat's outer edge. */
const BAND_INSET = 20;
/** The depth lettering takes on a mat that fills the screen, where it has no strip of its own. */
const LETTERING_H = 115;
/** The space between the lettering and the screen dots, and the width of an average letter of each line on a strip of mat. */
const DOTS_GAP = 24;
const TITLE_LETTER = 11.5;
const BYLINE_LETTER = 7.5;

/** The largest `aspect` box inside `maxW` by `maxH`. */
function fitted(aspect: number, maxW: number, maxH: number): { w: number; h: number } {
  const w = Math.min(maxW, maxH * aspect);
  return { w, h: w / aspect };
}

/**
 * Where a painting of `aspect` (width over height) hangs on `canvas`.
 *
 * It sits in the exact middle, whichever way the screen is turned, as large
 * as the wall left around it allows: a margin at `room`, a sliver around a
 * frame at `large`, nothing around anything else. Its label is two short lines
 * printed on the mat under the painting, and the mat is even all round: a
 * strip cut deeper to hold a bigger label is a blank band whenever the label
 * is not up (`labelClearOfDots` is how it shares the strip with the screen
 * dots). With no mat there is nowhere to print, so the label is a card on
 * the wall under the right edge when there is wall for one (a tall screen
 * usually has it, a wide one does not), and otherwise the layout has no label.
 * A bare painting at `large` has its card in the corner of the screen.
 *
 * A mat that fills the screen at `room` keeps the painting a little above the
 * middle, with larger lettering under it.
 */
export function artLayout(hanging: Pick<ArtHanging, 'frame' | 'mat'> & { size: Exclude<ArtSize, 'fill'> }, aspect: number, canvas: { w: number; h: number }): ArtLayout {
  const unit = Math.min(canvas.w, canvas.h) / 1080;
  const tone = matLettering(hanging.mat);
  const large = hanging.size === 'large';
  const sheet = matFillsScreen(hanging);

  if (sheet && !large) {
    const wide = canvas.w > canvas.h;
    const side = 92 * unit;
    const topMin = 150 * unit;
    const reserve = (wide ? 250 : 330) * unit;
    const { w, h } = fitted(aspect, canvas.w - 2 * side, canvas.h - topMin - reserve);
    const y = Math.max(topMin, h < canvas.h * 0.6 ? Math.min(0.45 * canvas.h - h / 2, canvas.h - reserve - h) : (canvas.h - reserve - h) / 2);
    const opening = { x: Math.round((canvas.w - w) / 2), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    return {
      unit, opening, moulding: 0, mat: 0, bevel: Math.round(7 * unit),
      label: { style: 'printed', x: opening.x, y: opening.y + opening.h + Math.round(54 * unit), w: opening.w, tone, unit },
    };
  }

  const framed = hanging.frame !== 'none';
  const moulding = framed ? Math.round(MOULDING * unit) : 0;
  const mat = hanging.mat !== 'none' ? Math.round(MAT * unit) : 0;
  const edge = moulding + mat;
  const [sideWall, endWall] = large ? (framed ? [SLIVER, SLIVER] : [0, 0]) : [EDGE, WALL];
  const size = fitted(aspect, canvas.w - 2 * (sideWall * unit + edge), canvas.h - 2 * (endWall * unit + edge));
  const [w, h] = [Math.round(size.w), Math.round(size.h)];
  const opening = { x: Math.round((canvas.w - w) / 2), y: Math.round((canvas.h - h) / 2), w, h };
  const outer = { x: opening.x - edge, y: opening.y - edge, w: w + 2 * edge, h: h + 2 * edge };
  const base = { unit, opening, ...(framed || !large ? { frame: outer } : {}), moulding, mat, bevel: mat > 0 ? Math.round(6 * unit) : 0 };
  if (mat > 0) {
    const inset = moulding + Math.round(BAND_INSET * unit);
    return { ...base, label: { style: 'printed', x: outer.x + inset, y: opening.y + h, w: outer.w - 2 * inset, tone, unit, band: mat } };
  }
  if (!framed && large) return { ...base, label: cornerLabel(canvas) };
  const placardW = Math.round(PLACARD_W * unit);
  const below = outer.y + outer.h + Math.round(PLACARD_GAP * unit);
  const room = below + (PLACARD_H + EDGE) * unit <= canvas.h;
  // A frame that nearly touches the side of the screen would push the card there too.
  const x = Math.min(outer.x + outer.w, canvas.w - Math.round(EDGE * unit)) - placardW;
  return { ...base, label: room ? { style: 'placard', x, y: below, w: placardW, tone: 'dark', unit } : null };
}

/** What the wall needs to know about the painting behind a screen: who made it, and how to label it. */
export interface ArtCaption {
  /** Wikidata id. */
  id: string;
  /** File name on Wikimedia Commons, for "About this painting". */
  file: string;
  title: string;
  artist?: string;
  year?: number;
  museum?: string;
  label: ArtLabel;
  place: ArtLabelPlace;
  /** Grow and slide slowly (a painting that fills the screen). */
  drift?: boolean;
}

/** A picture's credit as the wall shows it; `art` rides along for a painting. */
export interface PictureCredit { name: string; source: string; art?: ArtCaption }

/**
 * Where the label goes on the wall it is drawn on. Only the wall knows its
 * screen dots: how many there are, whether they are on, and how large a touch
 * wall keeps them. Lettering on a mat that reaches down to them keeps to
 * their left, and when its words do not fit there whole the answer is `null`:
 * the small corner caption has them.
 */
export function labelClearOfDots(
  art: Pick<ArtCaption, 'title' | 'artist' | 'year' | 'museum' | 'place'>,
  canvas: { w: number; h: number },
  dots: { width: number; clear: number },
): ArtLabelPlace | null {
  const { place } = art;
  const { unit, band } = place;
  if (place.style !== 'printed' || dots.width <= 0) return place;
  if (canvas.h - (place.y + (band ?? LETTERING_H * unit)) >= dots.clear) return place;
  // In line with the painting's own left edge.
  const x = band === undefined ? place.x : place.x + band - Math.round(BAND_INSET * unit);
  const w = Math.floor((canvas.w - dots.width) / 2 - DOTS_GAP * unit - x);
  const byline = [art.artist, art.year, art.museum].filter(Boolean).join(' \u00b7 ');
  // On a mat that fills the screen the lettering is larger, and wraps.
  const needed = band === undefined ? art.title.length * TITLE_LETTER * 0.9 : Math.max(art.title.length * TITLE_LETTER, byline.length * BYLINE_LETTER);
  return w >= needed * unit ? { ...place, x, w, align: 'left' } : null;
}

export function isArtCaption(value: unknown): value is ArtCaption {
  const v = value as ArtCaption | null;
  return !!v && typeof v === 'object' && typeof v.id === 'string' && typeof v.title === 'string' && typeof v.file === 'string'
    && !!v.place && typeof v.place.x === 'number' && typeof v.place.y === 'number' && typeof v.place.w === 'number'
    && (v.label === 'brief' || v.label === 'always' || v.label === 'off');
}
