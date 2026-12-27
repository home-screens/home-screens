import { describe, expect, it } from 'vitest';
import {
  advanceCollageWall,
  collageCells,
  collageLook,
  collagePictureShape,
  collagePrint,
  collageSettings,
  collageStep,
  collageStepMs,
  collageArrivalDelayMs,
  upcomingCollagePictures,
  dealCollage,
  msToNextCollageStep,
  nextCollagePhoto,
  replaceCollagePicture,
} from '../photo-collage';
import { photoMode, photoModePatch } from '../fullscreen-photo-mode';

const keys = (n: number) => Array.from({ length: n }, (_, i) => `image /p/${String(i).padStart(3, '0')}.jpg`);

describe('photoMode', () => {
  it('reads the three modes, with a chosen photo winning over a collage', () => {
    expect(photoMode({})).toBe('slideshow');
    expect(photoMode({ file: '' })).toBe('single');
    expect(photoMode({ collage: true })).toBe('collage');
    expect(photoMode({ collage: true, file: '/a.jpg' })).toBe('single');
    expect(photoMode({ collage: 'yes' })).toBe('slideshow');
  });

  it('writes a patch that lands in the mode asked for', () => {
    for (const mode of ['slideshow', 'single', 'collage'] as const) {
      expect(photoMode(photoModePatch(mode))).toBe(mode);
    }
  });
});

describe('collageSettings', () => {
  it('fills in the defaults', () => {
    expect(collageSettings({})).toEqual({ count: 12, frame: 'polaroid', tilt: 12, everyMs: 900_000, change: 'all', spacing: 'piled', background: 'theme' });
  });

  it('spreads the pictures out on a board unless told otherwise', () => {
    expect(collageSettings({ collageBackground: 'cork' }).spacing).toBe('spread');
    expect(collageSettings({ collageBackground: 'cork', collageSpacing: 'piled' }).spacing).toBe('piled');
  });

  it('holds hand-edited values to what the editor offers', () => {
    const read = collageSettings({ collageCount: 400, collageTilt: -5, collageEveryMs: 5, collageFrame: 'gold' as never, collageBackground: 'wood' as never });
    expect(read).toMatchObject({ count: 24, tilt: 0, everyMs: 900_000, frame: 'none', background: 'theme' });
  });
});

describe('the clock', () => {
  it('turns an hourly collage over on the hour, in the household\'s zone', () => {
    const hour = 3_600_000;
    const before = new Date('2026-12-26T17:59:59.000Z');
    const after = new Date('2026-12-26T18:00:00.000Z');
    expect(collageStep(after, 'America/Chicago', hour)).toBe(collageStep(before, 'America/Chicago', hour) + 1);
    expect(msToNextCollageStep(before, 'America/Chicago', hour)).toBe(1000);
  });

  it('turns a daily collage over at the household\'s midnight, not UTC\'s', () => {
    const day = 86_400_000;
    // 05:59 and 06:01 UTC are either side of midnight in Chicago in winter.
    const lateEvening = collageStep(new Date('2026-12-26T05:59:00.000Z'), 'America/Chicago', day);
    const pastMidnight = collageStep(new Date('2026-12-26T06:01:00.000Z'), 'America/Chicago', day);
    expect(pastMidnight).toBe(lateEvening + 1);
    // UTC midnight changes nothing there.
    expect(collageStep(new Date('2026-12-26T00:01:00.000Z'), 'America/Chicago', day)).toBe(collageStep(new Date('2026-12-25T23:59:00.000Z'), 'America/Chicago', day));
  });

  it('gives one-at-a-time its share of the interval, never faster than a few seconds', () => {
    expect(collageStepMs({ everyMs: 3_600_000, change: 'all' }, 12)).toBe(3_600_000);
    expect(collageStepMs({ everyMs: 3_600_000, change: 'one' }, 12)).toBe(300_000);
    expect(collageStepMs({ everyMs: 60_000, change: 'one' }, 24)).toBe(4_000);
  });
});

describe('dealCollage', () => {
  it('deals the same pictures for the same deal, whatever order the list came in', () => {
    const list = keys(40);
    const a = dealCollage(list, 12, 7).map((i) => list[i]);
    const reversed = list.slice().reverse();
    const b = dealCollage(reversed, 12, 7).map((i) => reversed[i]);
    expect(a).toEqual(b);
    expect(new Set(a).size).toBe(12);
  });

  it('shows every picture before any comes round again', () => {
    const list = keys(36);
    const seen = new Set<number>();
    for (let deal = 0; deal < 3; deal++) dealCollage(list, 12, deal).forEach((i) => seen.add(i));
    expect(seen.size).toBe(36);
  });

  it('shows what there is when there are fewer pictures than asked for', () => {
    expect(dealCollage(keys(5), 12, 3).slice().sort()).toEqual([0, 1, 2, 3, 4]);
    expect(dealCollage([], 12, 3)).toEqual([]);
  });
});

describe('nextCollagePhoto', () => {
  it('picks a picture that is not up, or none when all are', () => {
    const list = keys(4);
    const picked = nextCollagePhoto(list, new Set([list[0], list[1]]), 9);
    expect([2, 3]).toContain(picked);
    expect(nextCollagePhoto(list, new Set(list), 9)).toBeNull();
  });
});

describe('collageCells', () => {
  it.each([
    [{ w: 1080, h: 1920 }, 12],
    [{ w: 1920, h: 1080 }, 12],
    [{ w: 1080, h: 1920 }, 5],
    [{ w: 1920, h: 1080 }, 23],
    [{ w: 600, h: 600 }, 1],
  ])('cuts %o into %i shares that cover it', (box, count) => {
    const cells = collageCells(box, count);
    expect(cells).toHaveLength(count);
    const area = cells.reduce((sum, cell) => sum + cell.w * cell.h, 0);
    expect(area).toBeCloseTo(box.w * box.h, 0);
    for (const cell of cells) {
      expect(cell.cx).toBeGreaterThan(0);
      expect(cell.cx).toBeLessThan(box.w);
      expect(cell.cy).toBeLessThan(box.h);
    }
  });
});

describe('collageLook and collagePrint', () => {
  it('is the same look for the same seed and stays within the tilt', () => {
    expect(collageLook(42, 12)).toEqual(collageLook(42, 12));
    for (let seed = 0; seed < 200; seed++) expect(Math.abs(collageLook(seed, 12).angle)).toBeLessThanOrEqual(12);
    expect(collageLook(42, 0).angle).toBe(0);
  });

  it('keeps every print mostly on the wall', () => {
    const box = { w: 1080, h: 1920 };
    const cells = collageCells(box, 12);
    for (let seed = 0; seed < 100; seed++) {
      const cell = cells[seed % cells.length];
      const print = collagePrint(cell, collageLook(seed, 20), 4 / 3, { frame: 'polaroid', spacing: 'piled' }, box);
      const cx = print.left + print.width / 2;
      const cy = print.top + print.height / 2;
      expect(cx).toBeGreaterThan(0);
      expect(cx).toBeLessThan(box.w);
      expect(cy).toBeGreaterThan(0);
      expect(cy).toBeLessThan(box.h);
    }
  });

  it('draws spread-out prints smaller than piled ones', () => {
    const box = { w: 1080, h: 1920 };
    const [cell] = collageCells(box, 12);
    const look = collageLook(1, 10);
    const piled = collagePrint(cell, look, 1, { frame: 'polaroid', spacing: 'piled' }, box);
    const spread = collagePrint(cell, look, 1, { frame: 'polaroid', spacing: 'spread' }, box);
    expect(spread.width).toBeLessThan(piled.width);
    expect(piled.width * piled.height).toBeGreaterThan(cell.w * cell.h);
    expect(spread.width * spread.height).toBeLessThan(cell.w * cell.h);
  });

  it('holds a picture to a print\'s shape', () => {
    expect(collagePictureShape(4000, 1000)).toBeCloseTo(4 / 3);
    expect(collagePictureShape(1000, 4000)).toBeCloseTo(3 / 4);
    expect(collagePictureShape(0, 0)).toBe(1);
  });
});

describe('advanceCollageWall', () => {
  const list = keys(40);
  const at = (step: number, change: 'all' | 'one' = 'all', skipped = 0) => ({ shown: 12, change, step, skipped });

  it('draws the same wall from the clock alone, so a reload keeps its collage', () => {
    const a = advanceCollageWall(null, list, at(500));
    const b = advanceCollageWall(null, list, at(500));
    expect(a).toEqual(b);
    expect(a.pictures).toHaveLength(12);
    expect(new Set(a.pictures.map((p) => p.key)).size).toBe(12);
  });

  it('keeps the wall when nothing moved, even if the list was re-read in another order', () => {
    const wall = advanceCollageWall(null, list, at(500));
    expect(advanceCollageWall(wall, list.slice().reverse(), at(500))).toBe(wall);
  });

  it('deals a whole new collage when the clock moves on', () => {
    const wall = advanceCollageWall(null, list, at(500));
    const next = advanceCollageWall(wall, list, at(501));
    const before = new Set(wall.pictures.map((p) => p.id));
    expect(next.pictures.every((p) => !before.has(p.id))).toBe(true);
  });

  it('swaps one picture a step with one at a time, newest on top', () => {
    const wall = advanceCollageWall(null, list, at(600, 'one'));
    const next = advanceCollageWall(wall, list, at(601, 'one'));
    const before = new Map(wall.pictures.map((p) => [p.slot, p.id]));
    const changed = next.pictures.filter((p) => before.get(p.slot) !== p.id);
    expect(changed).toHaveLength(1);
    expect(changed[0].slot).toBe(601 % 12);
    expect(changed[0].z).toBeGreaterThan(Math.max(...wall.pictures.map((p) => p.z)));
    expect(new Set(next.pictures.map((p) => p.key)).size).toBe(12);
  });

  it('catches up at most one round after a long sleep', () => {
    const wall = advanceCollageWall(null, list, at(600, 'one'));
    const next = advanceCollageWall(wall, list, at(600 + 5000, 'one'));
    expect(next.pictures).toHaveLength(12);
    expect(next.nextZ - wall.nextZ).toBeLessThanOrEqual(12);
  });

  it('deals a new collage for next, and the old one again for back', () => {
    const wall = advanceCollageWall(null, list, at(500));
    const next = advanceCollageWall(wall, list, at(500, 'all', 1));
    expect(next.pictures.map((p) => p.key)).not.toEqual(wall.pictures.map((p) => p.key));
    const back = advanceCollageWall(next, list, at(500, 'all', 0));
    expect(back.pictures.map((p) => p.key)).toEqual(wall.pictures.map((p) => p.key));
  });

  it('shows every picture and changes nothing when there are no more than fit', () => {
    const few = keys(5);
    const wall = advanceCollageWall(null, few, { shown: 5, change: 'one', step: 10, skipped: 0 });
    expect(wall.pictures).toHaveLength(5);
    const later = advanceCollageWall(wall, few, { shown: 5, change: 'one', step: 11, skipped: 0 });
    expect(later.pictures.map((p) => p.id)).toEqual(wall.pictures.map((p) => p.id));
  });

  it('is empty with no pictures', () => {
    expect(advanceCollageWall(null, [], at(1)).pictures).toEqual([]);
  });
});

describe('replaceCollagePicture', () => {
  it('puts another picture in a failed one\'s slot, or takes it down when none is left', () => {
    const list = keys(13);
    const wall = advanceCollageWall(null, list, { shown: 12, change: 'all', step: 3, skipped: 0 });
    const failed = wall.pictures[4];
    const usable = list.filter((key) => key !== failed.key);
    const fixed = replaceCollagePicture(wall, failed.id, usable);
    expect(fixed.pictures).toHaveLength(12);
    expect(fixed.pictures.find((p) => p.slot === failed.slot)?.key).not.toBe(failed.key);

    const second = fixed.pictures[0];
    const none = replaceCollagePicture(fixed, second.id, fixed.pictures.filter((p) => p.id !== second.id).map((p) => p.key));
    expect(none.pictures).toHaveLength(11);
  });
});

describe('collageArrivalDelayMs', () => {
  const picture = (id: string, slot: number) => ({ id, slot, key: 'k', seed: 1, z: 1 });

  it('deals a whole collage out one picture after another', () => {
    const wall = advanceCollageWall(null, keys(40), { shown: 12, change: 'all', step: 3, skipped: 0 });
    const delays = wall.pictures.map((p) => collageArrivalDelayMs(p, 12));
    expect(delays[0]).toBe(0);
    expect(new Set(delays).size).toBe(12);
    expect(Math.max(...delays)).toBeLessThanOrEqual(1_000);
  });

  it('keeps a big collage inside two seconds', () => {
    expect(collageArrivalDelayMs(picture('d5-23', 23), 24)).toBeLessThan(1_000);
    expect(collageArrivalDelayMs(picture('d5-11', 11), 12)).toBe(440);
  });

  it('brings a single replacement in at once', () => {
    expect(collageArrivalDelayMs(picture('s9-7-40', 7), 12)).toBe(0);
  });
});

describe('upcomingCollagePictures', () => {
  it('names exactly the pictures the next step of a whole collage puts up', () => {
    const moment = { shown: 12, change: 'all' as const, step: 3, skipped: 0 };
    const wall = advanceCollageWall(null, keys(40), moment);
    const upcoming = upcomingCollagePictures(wall, keys(40), moment);
    const next = advanceCollageWall(wall, keys(40), { ...moment, step: 4 });
    expect(upcoming.map((p) => p.id)).toEqual(next.pictures.map((p) => p.id));
    expect(upcoming).toHaveLength(12);
  });

  it('names the one picture the next step swaps in, one at a time', () => {
    const moment = { shown: 8, change: 'one' as const, step: 20, skipped: 0 };
    const wall = advanceCollageWall(null, keys(40), moment);
    const upcoming = upcomingCollagePictures(wall, keys(40), moment);
    const next = advanceCollageWall(wall, keys(40), { ...moment, step: 21 });
    expect(upcoming).toHaveLength(1);
    expect(next.pictures.some((p) => p.id === upcoming[0].id)).toBe(true);
    expect(wall.pictures.some((p) => p.key === upcoming[0].key)).toBe(false);
  });

  it('has nothing to fetch before there is a wall, or when every picture is already up', () => {
    expect(upcomingCollagePictures(null, keys(40), { shown: 12, change: 'all', step: 3, skipped: 0 })).toEqual([]);
    const moment = { shown: 5, change: 'one' as const, step: 2, skipped: 0 };
    const wall = advanceCollageWall(null, keys(5), moment);
    expect(upcomingCollagePictures(wall, keys(5), moment)).toEqual([]);
  });
});
