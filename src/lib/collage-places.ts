/**
 * Where each picture of a collage goes: scattered by the collage itself, or
 * in the places the household arranged by hand. The wall, the editor's
 * canvas and the pictures fetched ahead of a screen all ask here, so they
 * agree on where a print is, how big it is and which copy of its picture to
 * ask the hub for.
 */

import type { CollageSpot, CollageSpotShape, FullscreenPhotoConfig, PictureFrame } from '@/types/config';
import { displaySizedUrl, type PictureBox } from './media-paths';
import { MAX_CARD_TILT, printShape } from './picture-frame';
import {
  advanceCollageWall,
  collageCells,
  collageLook,
  collagePrint,
  collageSettings,
  collageStep,
  collageStepMs,
  type CollageCell,
  type CollagePicture,
  type CollagePrint,
  type CollageSettings,
} from './photo-collage';

export const COLLAGE_SPOT_SIZE = { min: 0.1, max: 0.6, fallback: 0.3 } as const;
/** How big every picture of an arranged collage is, as a percentage of its place's size. */
export const COLLAGE_SCALE = { min: 50, max: 170, fallback: 100 } as const;

const SPOT_SHAPES: readonly CollageSpotShape[] = ['photo', 'tall', 'wide', 'square'];
/** The picture shape a place trims its pictures to; `photo` has none. */
const FIXED_SHAPE: Record<Exclude<CollageSpotShape, 'photo'>, number> = { tall: 3 / 4, wide: 4 / 3, square: 1 };
/** The seed the places a collage starts from are scattered with, and the places added when the count goes up. */
const STARTING_SCATTER_SEED = 7;

const between = (value: unknown, min: number, max: number, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

const thousandth = (value: number): number => Math.round(value * 1000) / 1000;

/** True when the household placed this collage's pictures by hand. */
export function isArrangedCollage(config: Partial<FullscreenPhotoConfig>): boolean {
  return config.collageLayout === 'arranged';
}

/** The size of every picture of an arranged collage, as a multiplier. */
export function collageScale(config: Partial<FullscreenPhotoConfig>): number {
  return Math.round(between(config.collageScale, COLLAGE_SCALE.min, COLLAGE_SCALE.max, COLLAGE_SCALE.fallback)) / 100;
}

/** A stored place with every absent or out-of-range value read as its default. */
function readSpot(value: Partial<CollageSpot> | undefined, fallback: CollageSpot): CollageSpot {
  if (!value || typeof value !== 'object') return fallback;
  const shape = SPOT_SHAPES.includes(value.shape as CollageSpotShape) ? (value.shape as CollageSpotShape) : 'photo';
  return {
    // A thousandth of the screen is finer than a pixel on any wall; a drag need not save more.
    x: thousandth(between(value.x, 0, 1, fallback.x)),
    y: thousandth(between(value.y, 0, 1, fallback.y)),
    size: thousandth(between(value.size, COLLAGE_SPOT_SIZE.min, COLLAGE_SPOT_SIZE.max, fallback.size)),
    tilt: Math.round(between(value.tilt, -MAX_CARD_TILT, MAX_CARD_TILT, fallback.tilt)),
    shape,
    z: Math.round(between(value.z, 1, 9999, fallback.z ?? 1)),
  };
}

/**
 * `count` places scattered the way the collage scatters its own pictures,
 * as places: what an arrangement starts from, and what a place nobody has
 * put anywhere yet is. The same count, box and seed always give the same
 * places.
 */
export function scatteredSpots(
  count: number,
  box: PictureBox,
  settings: Pick<CollageSettings, 'frame' | 'tilt'>,
  seed: number = STARTING_SCATTER_SEED,
): CollageSpot[] {
  const cells = collageCells(box, count);
  const short = Math.min(box.w, box.h);
  return cells.map((cell, slot) => {
    const look = collageLook(seed * 1000 + slot, settings.tilt);
    const print = collagePrint(cell, look, 1, { frame: settings.frame, spacing: 'spread' }, box);
    return {
      x: Math.round(((print.left + print.width / 2) / box.w) * 1000) / 1000,
      y: Math.round(((print.top + print.height / 2) / box.h) * 1000) / 1000,
      size: Math.round(between(Math.max(print.width, print.height) / short, COLLAGE_SPOT_SIZE.min, COLLAGE_SPOT_SIZE.max, COLLAGE_SPOT_SIZE.fallback) * 1000) / 1000,
      tilt: Math.round(look.angle),
      shape: 'photo' as const,
      z: slot + 1,
    };
  });
}

/**
 * The places of an arranged collage, exactly `count` of them: the stored
 * ones in order, any that are missing scattered in on top, any extra left
 * out. So the number of pictures can go up and down without the arrangement
 * being lost, and the wall and the editor read the same places whatever was
 * saved.
 */
export function arrangedSpots(config: Partial<FullscreenPhotoConfig>, count: number, box: PictureBox): CollageSpot[] {
  const stored = Array.isArray(config.collageSpots) ? config.collageSpots : [];
  const scattered = scatteredSpots(count, box, collageSettings(config));
  const top = stored.slice(0, count).reduce((most, spot) => Math.max(most, typeof spot?.z === 'number' && Number.isFinite(spot.z) ? spot.z : 0), 0);
  return scattered.map((fallback, slot) =>
    slot < stored.length ? readSpot(stored[slot], fallback) : { ...fallback, z: Math.max(top, stored.length) + 1 + (slot - stored.length) });
}

/** The places with one of them changed, as the editor saves them. */
export function withSpotChanged(spots: readonly CollageSpot[], slot: number, change: Partial<CollageSpot>): CollageSpot[] {
  return spots.map((spot, index) => (index === slot ? readSpot({ ...spot, ...change }, spot) : spot));
}

/** The places with one of them lifted over all the others, or put under them all. */
export function withSpotMoved(spots: readonly CollageSpot[], slot: number, to: 'front' | 'back'): CollageSpot[] {
  // The pile is numbered again from 1 each time, so it never drifts upward.
  const order = spots
    .map((spot, index) => ({ index, z: spot.z ?? index + 1 }))
    .filter((entry) => entry.index !== slot)
    .sort((a, b) => a.z - b.z || a.index - b.index)
    .map((entry) => entry.index);
  if (to === 'front') order.push(slot);
  else order.unshift(slot);
  return spots.map((spot, index) => ({ ...spot, z: order.indexOf(index) + 1 }));
}

/** How long the longer side of a place's print is, in the module's pixels. */
function spotLongSide(spot: CollageSpot, box: PictureBox, scale: number): number {
  return spot.size * scale * Math.min(box.w, box.h);
}

// ── One plan for the whole collage ───────────

/** Where every picture of a collage goes, worked out once for a box and a count. */
export type CollagePlan =
  | { kind: 'scattered'; cells: CollageCell[]; settings: CollageSettings; box: PictureBox }
  | { kind: 'arranged'; spots: CollageSpot[]; scale: number; frame: PictureFrame; box: PictureBox };

export function collagePlan(config: Partial<FullscreenPhotoConfig>, box: PictureBox, shown: number): CollagePlan {
  const settings = collageSettings(config);
  if (!isArrangedCollage(config)) return { kind: 'scattered', cells: collageCells(box, shown), settings, box };
  // The places are those of the full count: a short album fills the first of them and leaves the rest empty.
  return { kind: 'arranged', spots: arrangedSpots(config, settings.count, box).slice(0, shown), scale: collageScale(config), frame: settings.frame, box };
}

/** True when the plan has a place for this slot. */
export function planHasSlot(plan: CollagePlan, slot: number): boolean {
  return slot >= 0 && slot < (plan.kind === 'scattered' ? plan.cells.length : plan.spots.length);
}

/** The picture a print asks the hub for: a copy about the size of the print, not the camera's original. */
export function collagePictureUrl(plan: CollagePlan, slot: number, url: string | undefined): string | undefined {
  if (!planHasSlot(plan, slot)) return undefined;
  if (plan.kind === 'scattered') {
    const cell = plan.cells[slot];
    return displaySizedUrl(url, { w: cell.w * 1.4, h: cell.h * 1.4 });
  }
  const long = spotLongSide(plan.spots[slot], plan.box, plan.scale);
  return displaySizedUrl(url, { w: long, h: long });
}

export interface PlacedPrint extends CollagePrint {
  /** Degrees turned about its middle. */
  angle: number;
  z: number;
}

/**
 * One picture's print on the wall. `pictureShape` is the shape of the
 * picture itself (1 until it is known); a place with a shape of its own
 * ignores it.
 */
export function placedPrint(plan: CollagePlan, picture: Pick<CollagePicture, 'slot' | 'seed' | 'z'>, pictureShape: number): PlacedPrint | null {
  if (!planHasSlot(plan, picture.slot)) return null;
  if (plan.kind === 'scattered') {
    const look = collageLook(picture.seed, plan.settings.tilt);
    return { ...collagePrint(plan.cells[picture.slot], look, pictureShape, plan.settings, plan.box), angle: look.angle, z: picture.z };
  }
  const spot = plan.spots[picture.slot];
  const shape = printShape(plan.frame, spot.shape && spot.shape !== 'photo' ? FIXED_SHAPE[spot.shape] : pictureShape);
  const long = spotLongSide(spot, plan.box, plan.scale);
  const width = shape >= 1 ? long : long * shape;
  const height = width / shape;
  return {
    left: Math.round(spot.x * plan.box.w - width / 2),
    top: Math.round(spot.y * plan.box.h - height / 2),
    width: Math.round(width),
    height: Math.round(height),
    angle: spot.tilt,
    z: spot.z ?? picture.slot + 1,
  };
}

/**
 * The pictures a collage opens with at `at`, as the wall will ask for them,
 * so a screen about to come round can have them in hand and arrive whole.
 * `keys` name the list's pictures and `urlOf` gives a key's address.
 */
export function openingCollagePictureUrls(
  config: Partial<FullscreenPhotoConfig>,
  keys: readonly string[],
  urlOf: (key: string) => string | undefined,
  box: PictureBox,
  at: Date,
  timezone: string | undefined,
): string[] {
  const settings = collageSettings(config);
  const shown = Math.min(settings.count, keys.length);
  const step = collageStep(at, timezone, collageStepMs(settings, shown));
  const wall = advanceCollageWall(null, keys, { shown, change: settings.change, step, skipped: 0 });
  const plan = collagePlan(config, box, shown);
  return wall.pictures.flatMap((picture) => {
    const url = collagePictureUrl(plan, picture.slot, urlOf(picture.key));
    return url ? [url] : [];
  });
}
