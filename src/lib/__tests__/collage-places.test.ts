import { describe, expect, it } from 'vitest';
import {
  COLLAGE_SPOT_SIZE,
  arrangedSpots,
  collagePictureUrl,
  collagePlan,
  collageScale,
  isArrangedCollage,
  openingCollagePictureUrls,
  placedPrint,
  planHasSlot,
  scatteredSpots,
  withSpotChanged,
  withSpotMoved,
} from '../collage-places';
import { advanceCollageWall, collageSettings, collageStep, collageStepMs } from '../photo-collage';

const box = { w: 1920, h: 1080 };
const keys = (n: number) => Array.from({ length: n }, (_, i) => `image /p/${String(i).padStart(3, '0')}.jpg`);
const urlOf = (key: string) => `/api/backgrounds/serve?file=${encodeURIComponent(key)}.jpg`;
const picture = (slot: number) => ({ slot, seed: slot * 17 + 3, z: slot + 1 });

describe('scatteredSpots', () => {
  it('gives one place per picture, each on the screen and within the sizes a place may have', () => {
    for (const count of [4, 9, 12, 24]) {
      const spots = scatteredSpots(count, box, { frame: 'polaroid', tilt: 12 });
      expect(spots).toHaveLength(count);
      for (const spot of spots) {
        expect(spot.x).toBeGreaterThan(0);
        expect(spot.x).toBeLessThan(1);
        expect(spot.y).toBeGreaterThan(0);
        expect(spot.y).toBeLessThan(1);
        expect(spot.size).toBeGreaterThanOrEqual(COLLAGE_SPOT_SIZE.min);
        expect(spot.size).toBeLessThanOrEqual(COLLAGE_SPOT_SIZE.max);
        expect(Math.abs(spot.tilt)).toBeLessThanOrEqual(12);
      }
    }
  });

  it('is the same scatter every time for the same seed, and another for another', () => {
    const settings = { frame: 'polaroid' as const, tilt: 12 };
    expect(scatteredSpots(12, box, settings)).toEqual(scatteredSpots(12, box, settings));
    expect(scatteredSpots(12, box, settings, 41)).not.toEqual(scatteredSpots(12, box, settings, 42));
  });
});

describe('arrangedSpots', () => {
  const mine = [
    { x: 0.2, y: 0.3, size: 0.4, tilt: -10, shape: 'wide' as const, z: 2 },
    { x: 0.7, y: 0.6, size: 0.25, tilt: 5, z: 1 },
  ];

  it('keeps the stored places and scatters in the ones that are missing, on top', () => {
    const spots = arrangedSpots({ collageSpots: mine, collageCount: 4 }, 4, box);
    expect(spots).toHaveLength(4);
    expect(spots[0]).toEqual({ x: 0.2, y: 0.3, size: 0.4, tilt: -10, shape: 'wide', z: 2 });
    expect(spots[1]).toMatchObject({ x: 0.7, y: 0.6, size: 0.25, tilt: 5, shape: 'photo', z: 1 });
    expect(spots[2].z).toBeGreaterThan(2);
    expect(spots[3].z).toBeGreaterThan(spots[2].z!);
  });

  it('leaves out places past the count without losing the ones before', () => {
    const twelve = scatteredSpots(12, box, { frame: 'polaroid', tilt: 12 }, 5);
    expect(arrangedSpots({ collageSpots: twelve }, 6, box)).toEqual(twelve.slice(0, 6));
  });

  it('reads a hand-edited place as something a print can be', () => {
    const odd = [{ x: 9, y: -3, size: 40, tilt: 300, shape: 'round', z: 'top' }] as never;
    const [spot] = arrangedSpots({ collageSpots: odd }, 1, box);
    expect(spot).toMatchObject({ x: 1, y: 0, size: COLLAGE_SPOT_SIZE.max, tilt: 45, shape: 'photo' });
    expect(arrangedSpots({ collageSpots: 'none' as never }, 3, box)).toHaveLength(3);
  });
});

describe('changing places', () => {
  const spots = scatteredSpots(4, box, { frame: 'polaroid', tilt: 12 });

  it('changes one place and holds it to what a place may be', () => {
    const next = withSpotChanged(spots, 1, { x: 1.7, tilt: -80, shape: 'tall' });
    expect(next[1]).toMatchObject({ x: 1, tilt: -45, shape: 'tall', y: spots[1].y });
    expect([next[0], next[2], next[3]]).toEqual([spots[0], spots[2], spots[3]]);
  });

  it('brings a place to the front or sends it to the back, keeping the rest in order', () => {
    const front = withSpotMoved(spots, 0, 'front');
    expect(front.map((spot) => spot.z)).toEqual([4, 1, 2, 3]);
    const back = withSpotMoved(front, 0, 'back');
    expect(back.map((spot) => spot.z)).toEqual([1, 2, 3, 4]);
  });
});

describe('collagePlan', () => {
  it('is the collage\'s own scatter unless the pictures were arranged by hand', () => {
    expect(isArrangedCollage({})).toBe(false);
    expect(collagePlan({ collage: true }, box, 12).kind).toBe('scattered');
    expect(collagePlan({ collage: true, collageLayout: 'arranged' }, box, 12).kind).toBe('arranged');
  });

  it('has a place for each picture shown and none past them', () => {
    const plan = collagePlan({ collageLayout: 'arranged', collageCount: 12 }, box, 5);
    expect(planHasSlot(plan, 4)).toBe(true);
    expect(planHasSlot(plan, 5)).toBe(false);
    expect(placedPrint(plan, picture(5), 1)).toBeNull();
    expect(collagePictureUrl(plan, 5, urlOf('a'))).toBeUndefined();
  });

  it('gives a short album the first places of the full arrangement, not a new one', () => {
    const config = { collageLayout: 'arranged' as const, collageCount: 12 };
    const full = collagePlan(config, box, 12);
    const short = collagePlan(config, box, 5);
    expect(placedPrint(short, picture(3), 1)).toEqual(placedPrint(full, picture(3), 1));
  });
});

describe('placedPrint, arranged', () => {
  const spot = { x: 0.5, y: 0.5, size: 0.4, tilt: -20, z: 7 };
  const plan = (extra: object = {}, spotExtra: object = {}) =>
    collagePlan({ collageLayout: 'arranged', collageCount: 4, collageFrame: 'none', collageSpots: [{ ...spot, ...spotExtra }], ...extra }, box, 4);

  it('puts the print\'s middle on its place, turned and piled as the place says', () => {
    const print = placedPrint(plan(), picture(0), 1)!;
    expect(print.left + print.width / 2).toBeCloseTo(960, 0);
    expect(print.top + print.height / 2).toBeCloseTo(540, 0);
    expect(print.angle).toBe(-20);
    expect(print.z).toBe(7);
  });

  it('makes the longer side the place\'s size, whichever way the picture lies', () => {
    const long = 0.4 * 1080;
    const wide = placedPrint(plan(), picture(0), 4 / 3)!;
    const tall = placedPrint(plan(), picture(0), 3 / 4)!;
    expect(wide.width).toBe(Math.round(long));
    expect(tall.height).toBe(Math.round(long));
    expect(wide.height).toBeLessThan(wide.width);
    expect(tall.width).toBeLessThan(tall.height);
  });

  it('follows the photo unless the place has a shape of its own', () => {
    const follows = placedPrint(plan(), picture(0), 3 / 4)!;
    expect(follows.height).toBeGreaterThan(follows.width);
    const fixed = placedPrint(plan({}, { shape: 'wide' }), picture(0), 3 / 4)!;
    expect(fixed.width).toBeGreaterThan(fixed.height);
    const square = placedPrint(plan({}, { shape: 'square' }), picture(0), 3 / 4)!;
    expect(square.width).toBe(square.height);
  });

  it('makes every picture bigger or smaller together', () => {
    expect(collageScale({})).toBe(1);
    expect(collageScale({ collageScale: 900 })).toBe(1.7);
    const normal = placedPrint(plan(), picture(0), 1)!;
    const bigger = placedPrint(plan({ collageScale: 150 }), picture(0), 1)!;
    expect(bigger.width).toBe(Math.round(normal.width * 1.5));
  });
});

describe('placedPrint, scattered', () => {
  it('is the collage\'s own print for the picture\'s seed', () => {
    const plan = collagePlan({ collage: true, collageCount: 12 }, box, 12);
    const print = placedPrint(plan, picture(3), 1)!;
    expect(print).toEqual(placedPrint(plan, picture(3), 1));
    expect(print.z).toBe(4);
    expect(print.width).toBeGreaterThan(0);
  });
});

describe('openingCollagePictureUrls', () => {
  const at = new Date('2026-12-26T18:30:10Z');

  it('asks for exactly what the collage asks for when it is put up at that moment', () => {
    for (const config of [{ collage: true, collageCount: 12 }, { collage: true, collageCount: 12, collageLayout: 'arranged' as const }]) {
      const urls = openingCollagePictureUrls(config, keys(40), urlOf, box, at, 'America/Chicago');
      const wall = advanceCollageWall(null, keys(40), { shown: 12, change: 'all', step: collageStep(at, 'America/Chicago', collageStepMs(collageSettings(config), 12)), skipped: 0 });
      const plan = collagePlan(config, box, 12);
      expect(urls).toEqual(wall.pictures.map((p) => collagePictureUrl(plan, p.slot, urlOf(p.key))));
      expect(urls).toHaveLength(12);
      expect(urls[0]).toMatch(/&w=\d+&h=\d+$/);
    }
  });

  it('asks for no more pictures than the list has, and none for an empty one', () => {
    expect(openingCollagePictureUrls({ collage: true, collageCount: 12 }, keys(3), urlOf, box, at, undefined)).toHaveLength(3);
    expect(openingCollagePictureUrls({ collage: true }, [], urlOf, box, at, undefined)).toEqual([]);
  });
});
