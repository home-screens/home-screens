/**
 * The Full-Screen Photo's collage: which pictures are up, where each one
 * sits, and when they change. Pure rules; `PhotoCollageView` draws them.
 *
 * Everything random here is worked out from a number (the step the clock is
 * on), never from `Math.random()`, so a wall that reloads mid-hour draws the
 * collage it had instead of dealing a new one early, and the editor's canvas
 * and the wall agree.
 */

import type { CollageBackground, CollageChange, CollageSpacing, FullscreenPhotoConfig, PictureFrame } from '@/types/config';
import { pictureFrame, printShape } from './picture-frame';
import { wallClockMinutes } from './timezone';

export const COLLAGE_COUNT = { min: 4, max: 24, fallback: 12 } as const;
export const COLLAGE_TILT = { min: 0, max: 30, fallback: 12 } as const;

/** The intervals the editor offers, shortest first. */
export const COLLAGE_EVERY_MS = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  60 * 60_000,
  3 * 60 * 60_000,
  12 * 60 * 60_000,
  24 * 60 * 60_000,
] as const;
/**
 * How long a whole new collage takes to come in: its pictures arrive one
 * after another over this long, never more than `COLLAGE_DEAL_GAP_MS` apart,
 * so the collage is dealt out and a Pi 4 is not handed up to 24 new pictures
 * to draw in one frame.
 */
const COLLAGE_DEAL_MS = 1_000;
const COLLAGE_DEAL_GAP_MS = 40;

/**
 * How long before a change the wall starts fetching the pictures it will
 * bring, so they are in hand and decoded when the clock says go and the
 * change is a fade, not a wait.
 */
export const COLLAGE_AHEAD_MS = 20_000;

const COLLAGE_EVERY_FALLBACK_MS = 15 * 60_000;

/** One picture is never swapped sooner than this after the last, however short the interval and large the collage. */
const SHORTEST_SWAP_MS = 4_000;

const COLLAGE_BACKGROUNDS: readonly CollageBackground[] = ['theme', 'cork', 'cork-fine', 'cork-chunky'];

/** The corkboard photographs (ambientCG, CC0), which repeat without a seam, and the size one repeat is drawn at on the canvas. */
export const COLLAGE_BOARDS: Record<Exclude<CollageBackground, 'theme'>, { src: string; tile: number; under: string }> = {
  cork: { src: '/collage/cork-warm.webp', tile: 760, under: '#b98a55' },
  'cork-fine': { src: '/collage/cork-fine.webp', tile: 760, under: '#b08a68' },
  'cork-chunky': { src: '/collage/cork-chunky.webp', tile: 900, under: '#c99755' },
};

export interface CollageSettings {
  count: number;
  frame: PictureFrame;
  tilt: number;
  everyMs: number;
  change: CollageChange;
  spacing: CollageSpacing;
  background: CollageBackground;
}

const within = (value: unknown, range: { min: number; max: number; fallback: number }): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(range.min, Math.min(range.max, Math.round(value))) : range.fallback;

/** A module's collage settings with every absent or out-of-range value read as its default. */
export function collageSettings(config: Partial<FullscreenPhotoConfig>): CollageSettings {
  const background = COLLAGE_BACKGROUNDS.includes(config.collageBackground as CollageBackground)
    ? (config.collageBackground as CollageBackground)
    : 'theme';
  const everyMs = typeof config.collageEveryMs === 'number' && config.collageEveryMs >= COLLAGE_EVERY_MS[0]
    ? config.collageEveryMs
    : COLLAGE_EVERY_FALLBACK_MS;
  return {
    count: within(config.collageCount, COLLAGE_COUNT),
    // Unset is a Polaroid here (a card's unset frame is none): the collage's own default.
    frame: config.collageFrame === undefined ? 'polaroid' : pictureFrame(config.collageFrame),
    tilt: within(config.collageTilt, COLLAGE_TILT),
    everyMs,
    change: config.collageChange === 'one' ? 'one' : 'all',
    // A board is there to be seen, so the pictures leave room for it unless told otherwise.
    spacing: config.collageSpacing === 'piled' || config.collageSpacing === 'spread'
      ? config.collageSpacing
      : background === 'theme' ? 'piled' : 'spread',
    background,
  };
}

// ── Random, from a number ────────────────────

/** A small seeded generator (mulberry32): the same seed always gives the same run of numbers in [0, 1). */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One seed from several numbers, so "slot 3 of deal 41" and "slot 41 of deal 3" differ. */
function mixSeed(...parts: number[]): number {
  let hash = 0x811c9dc5;
  for (const part of parts) {
    hash ^= part | 0;
    hash = Math.imul(hash, 0x01000193);
    hash ^= hash >>> 13;
  }
  return hash >>> 0;
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ── When it changes ──────────────────────────

/** How long one step lasts: the whole interval, or its share of it when one picture changes at a time. */
export function collageStepMs(settings: Pick<CollageSettings, 'everyMs' | 'change'>, shown: number): number {
  if (settings.change === 'all' || shown <= 1) return settings.everyMs;
  return Math.max(SHORTEST_SWAP_MS, Math.floor(settings.everyMs / shown));
}

/** The household clock's reading as milliseconds, so a day is always 24 hours of them. */
function wallMs(now: Date, timezone: string | undefined): number {
  return wallClockMinutes(now, timezone) * 60_000 + (now.getTime() % 60_000);
}

/** The step the household's clock is on: steps turn over on the hour, at midnight, on the minute. */
export function collageStep(now: Date, timezone: string | undefined, stepMs: number): number {
  return Math.floor(wallMs(now, timezone) / stepMs);
}

/** How long until the next step begins. */
export function msToNextCollageStep(now: Date, timezone: string | undefined, stepMs: number): number {
  const at = wallMs(now, timezone);
  return (Math.floor(at / stepMs) + 1) * stepMs - at;
}

// ── Which pictures ───────────────────────────

/**
 * The pictures a whole deal puts up: `count` of them (or all, when there are
 * fewer), by index into `keys`. The keys are sorted first, so the same
 * pictures in a different order (a cloud album the hub re-dealt) give the
 * same collage.
 */
export function dealCollage(keys: readonly string[], count: number, deal: number): number[] {
  const order = keys.map((key, index) => ({ key, index })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  // The picture set is shuffled once and dealt out a collage at a time, so
  // every picture gets its turn before any comes round again.
  const shown = Math.min(count, order.length);
  if (shown === 0) return [];
  const perRound = Math.max(1, Math.floor(order.length / shown));
  const round = Math.floor(deal / perRound);
  const pile = shuffled(order, seededRandom(mixSeed(round, order.length)));
  const start = (((deal % perRound) + perRound) % perRound) * shown;
  return pile.slice(start, start + shown).map((entry) => entry.index);
}

/**
 * The picture that takes one slot's place: one that is not up, picked by the
 * step. Null when every picture is already up.
 */
export function nextCollagePhoto(keys: readonly string[], onWall: ReadonlySet<string>, step: number): number | null {
  const spare = keys
    .map((key, index) => ({ key, index }))
    .filter((entry) => !onWall.has(entry.key))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (spare.length === 0) return null;
  return spare[Math.floor(seededRandom(mixSeed(step, spare.length))() * spare.length)].index;
}

/**
 * How long a picture waits before it comes in. One of a whole deal waits its
 * turn by slot, so the collage is dealt out like cards; one that replaces a
 * single picture comes in at once.
 */
export function collageArrivalDelayMs(picture: CollagePicture, shown: number): number {
  if (!picture.id.startsWith(WHOLE_DEAL_ID)) return 0;
  const gap = Math.min(COLLAGE_DEAL_GAP_MS, COLLAGE_DEAL_MS / Math.max(1, shown));
  return Math.round(picture.slot * gap);
}

// ── Where each one sits ──────────────────────

export interface CollageCell {
  /** The middle of this picture's share of the wall. */
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/**
 * The wall cut into one share per picture: rows of near-equal cells, as
 * close to a picture's shape as the count allows. A row that would be short
 * is spread across the full width instead of left ragged.
 */
export function collageCells(box: { w: number; h: number }, count: number): CollageCell[] {
  if (count <= 0 || box.w <= 0 || box.h <= 0) return [];
  const columns = Math.max(1, Math.min(count, Math.round(Math.sqrt((count * box.w) / box.h))));
  const rows = Math.ceil(count / columns);
  const h = box.h / rows;
  const cells: CollageCell[] = [];
  let left = count;
  for (let row = 0; row < rows; row++) {
    const inRow = Math.ceil(left / (rows - row));
    const w = box.w / inRow;
    for (let column = 0; column < inRow; column++) {
      cells.push({ cx: (column + 0.5) * w, cy: (row + 0.5) * h, w, h });
    }
    left -= inRow;
  }
  return cells;
}

export interface CollageLook {
  /** How far off its cell's middle the picture sits, as a share of the cell (-0.15 to 0.15). */
  dx: number;
  dy: number;
  /** Degrees turned, within the collage's tilt. */
  angle: number;
  /** How much bigger than its share of the wall the print is. */
  grow: number;
  /** Where it sits in the pile (0 to 1); higher is on top. */
  lift: number;
}

/** One picture's nudge, turn and size, from its own seed: the same seed is the same look. */
export function collageLook(seed: number, tilt: number): CollageLook {
  const random = seededRandom(seed);
  return {
    dx: (random() - 0.5) * 0.3,
    dy: (random() - 0.5) * 0.3,
    angle: Math.round((random() * 2 - 1) * tilt * 10) / 10,
    grow: 1.08 + random() * 0.22,
    lift: random(),
  };
}

/** A picture's shape held to what a print can be: nothing narrower than 3:4 or wider than 4:3. */
export function collagePictureShape(naturalWidth: number, naturalHeight: number): number {
  if (!(naturalWidth > 0) || !(naturalHeight > 0)) return 1;
  return Math.min(4 / 3, Math.max(3 / 4, naturalWidth / naturalHeight));
}

/** How much smaller a spread-out print is than a piled one. */
const SPREAD_SCALE = 0.76;
/** The least of a print that stays on the wall, as a share of its width and height from its middle. */
const KEEP_ON_WALL = 0.38;

export interface CollagePrint {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The print's box on the wall, before it is turned: about a third bigger
 * than its share of the wall when piled (enough to overlap its neighbours,
 * not enough to bury them), nudged off its cell's middle, and kept mostly on
 * the wall.
 */
export function collagePrint(
  cell: CollageCell,
  look: CollageLook,
  pictureShape: number,
  settings: Pick<CollageSettings, 'frame' | 'spacing'>,
  box: { w: number; h: number },
): CollagePrint {
  const shape = printShape(settings.frame, pictureShape);
  const width = Math.sqrt(cell.w * cell.h * shape) * look.grow * (settings.spacing === 'spread' ? SPREAD_SCALE : 1);
  const height = width / shape;
  const hold = (at: number, size: number, room: number) =>
    room < size * KEEP_ON_WALL * 2 ? room / 2 : Math.min(room - size * KEEP_ON_WALL, Math.max(size * KEEP_ON_WALL, at));
  const cx = hold(cell.cx + look.dx * cell.w, width, box.w);
  const cy = hold(cell.cy + look.dy * cell.h, height, box.h);
  return { left: Math.round(cx - width / 2), top: Math.round(cy - height / 2), width: Math.round(width), height: Math.round(height) };
}

// ── The wall as it stands ────────────────────

/** How the id of a picture that came with a whole deal starts; a single replacement's starts with `s`. */
const WHOLE_DEAL_ID = 'd';

/** One print on the wall: which picture, and the seed its place and turn are worked out from. */
export interface CollagePicture {
  /** Unique to this showing of the picture, so a print that comes back later is a new print. */
  id: string;
  slot: number;
  /** The picture's key in the list it was dealt from. */
  key: string;
  seed: number;
  /** Its place in the pile; higher is on top. */
  z: number;
}

export interface CollageWall {
  /** What the wall was dealt for; a different value is a whole new collage. */
  deal: string;
  step: number;
  pictures: CollagePicture[];
  nextZ: number;
}

export interface CollageMoment {
  /** How many pictures are up at once (never more than there are). */
  shown: number;
  change: CollageChange;
  /** The step the clock is on (see `collageStep`). */
  step: number;
  /** Whole collages skipped forward or back by hand (the wall's next and back). */
  skipped: number;
}

function swapPicture(wall: CollageWall, slot: number, keys: readonly string[], step: number): CollageWall {
  const onWall = new Set(wall.pictures.map((picture) => picture.key));
  const index = nextCollagePhoto(keys, onWall, mixSeed(step, slot));
  if (index === null) return wall;
  const fresh: CollagePicture = { id: `s${step}-${slot}-${wall.nextZ}`, slot, key: keys[index], seed: mixSeed(step, slot, 7), z: wall.nextZ };
  return { ...wall, nextZ: wall.nextZ + 1, pictures: wall.pictures.map((picture) => (picture.slot === slot ? fresh : picture)) };
}

/**
 * The wall for this moment, from the wall before it. A new deal (the clock
 * moved on with "the whole collage", somebody pressed next, the count
 * changed) replaces every picture; with "one picture at a time" each step
 * swaps the next slot for a picture that is not up. With no wall before it
 * (the page just loaded) the result is worked out from the clock alone, so a
 * reload draws the collage it had.
 */
export function advanceCollageWall(was: CollageWall | null, keys: readonly string[], moment: CollageMoment): CollageWall {
  const { shown, change, step, skipped } = moment;
  if (shown <= 0 || keys.length === 0) return { deal: 'empty', step, pictures: [], nextZ: 1 };
  const whole = change === 'all';
  const dealNumber = (whole ? step : Math.floor(step / shown)) + skipped;
  // One at a time never deals a whole collage for the clock, only for a hand or a new count.
  const deal = `${change}:${shown}:${keys.length}:${whole ? dealNumber : skipped}`;

  let wall = was;
  let from = step;
  if (!wall || wall.deal !== deal) {
    const looks = dealCollage(keys, shown, dealNumber).map((index, slot) => ({ index, slot, seed: mixSeed(dealNumber, slot) }));
    // The pile's order is each print's own draw, so it does not follow the grid.
    const pile = looks.slice().sort((a, b) => collageLook(a.seed, 0).lift - collageLook(b.seed, 0).lift);
    wall = {
      deal,
      step,
      nextZ: shown + 1,
      pictures: looks.map(({ index, slot, seed }) => ({
        id: `${WHOLE_DEAL_ID}${deal}-${slot}`,
        slot,
        key: keys[index],
        seed,
        z: pile.findIndex((entry) => entry.slot === slot) + 1,
      })),
    };
    // A fresh page partway through a round has already had this round's swaps.
    from = was ? step : step - (((step % shown) + shown) % shown);
  } else {
    from = wall.step;
  }
  if (!whole) {
    // Never more swaps than there are pictures: a wall asleep for a day wakes to one round, not hundreds.
    for (let at = Math.max(from + 1, step - shown + 1); at <= step; at++) {
      wall = swapPicture(wall, ((at % shown) + shown) % shown, keys, at);
    }
  }
  return wall.step === step ? wall : { ...wall, step };
}

/** The wall with one picture (one that would not load) replaced by another that is not up, or taken down when there is none. */
export function replaceCollagePicture(wall: CollageWall, id: string, keys: readonly string[]): CollageWall {
  const gone = wall.pictures.find((picture) => picture.id === id);
  if (!gone) return wall;
  const swapped = swapPicture(wall, gone.slot, keys, wall.nextZ + wall.step);
  return swapped === wall ? { ...wall, pictures: wall.pictures.filter((picture) => picture.id !== id) } : swapped;
}

/**
 * The pictures the next step of the clock will put up that are not up now,
 * for the wall to fetch ahead of the change. None while nothing would change.
 */
export function upcomingCollagePictures(wall: CollageWall | null, keys: readonly string[], moment: CollageMoment): CollagePicture[] {
  if (!wall) return [];
  const next = advanceCollageWall(wall, keys, { ...moment, step: moment.step + 1 });
  if (next === wall) return [];
  const up = new Set(wall.pictures.map((picture) => picture.id));
  return next.pictures.filter((picture) => !up.has(picture.id));
}
