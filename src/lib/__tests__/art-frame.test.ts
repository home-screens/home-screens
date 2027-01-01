import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { composeArtWall } from '../art-frame';
import { rgbOf } from '../art-presentation';

const CANVAS = { w: 540, h: 960 };
const painting = (color = '#2060c0') => sharp({ create: { width: 320, height: 200, channels: 3, background: color } }).jpeg().toBuffer();
const pixel = async (data: Buffer, x: number, y: number) => {
  const { data: raw } = await sharp(data).extract({ left: Math.round(x), top: Math.round(y), width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  return [raw[0], raw[1], raw[2]];
};
const near = (got: number[], want: readonly number[], by = 26) => got.every((c, i) => Math.abs(c - want[i]) <= by);

describe('composeArtWall', () => {
  it('paints a framed painting on its wall at the screen\'s size: wall, frame, mat and painting where the layout says', async () => {
    const out = (await composeArtWall(await painting(), { size: 'room', wall: 'warm-white', mat: 'cream', frame: 'black', texture: true }, CANVAS))!;
    const meta = await sharp(out.data).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([540, 960, 'jpeg']);
    const { opening, frame, moulding } = out.layout;
    expect(near(await pixel(out.data, 6, 950), rgbOf('#d9d3c6'), 40)).toBe(true);
    expect(near(await pixel(out.data, frame!.x + moulding / 2, frame!.y + frame!.h / 2), rgbOf('#1b1b1d'))).toBe(true);
    expect(near(await pixel(out.data, frame!.x + moulding + 12, frame!.y + frame!.h / 2), rgbOf('#ece6d8'))).toBe(true);
    expect(near(await pixel(out.data, opening.x + opening.w / 2, opening.y + opening.h / 2), rgbOf('#2060c0'))).toBe(true);
  });

  it('fills the screen with the mat, and takes its colour from the painting when asked', async () => {
    const cream = (await composeArtWall(await painting(), { size: 'room', wall: 'charcoal', mat: 'cream', frame: 'none', texture: false }, CANVAS))!;
    expect(cream.layout.frame).toBeUndefined();
    expect(near(await pixel(cream.data, 8, 8), rgbOf('#ece6d8'))).toBe(true);

    const toned = (await composeArtWall(await painting('#803020'), { size: 'room', wall: 'charcoal', mat: 'painting', frame: 'none', texture: false }, CANVAS))!;
    const [r, g, b] = await pixel(toned.data, 8, 8);
    // A warm, light colour: redder than it is blue, and nowhere near the painting's own darkness.
    expect(r).toBeGreaterThan(b + 10);
    expect(r + g + b).toBeGreaterThan(450);
  });

  it('paints to the layout it is handed, so the label the wall was told about lines up', async () => {
    const first = (await composeArtWall(await painting(), { size: 'room', wall: 'charcoal', mat: 'none', frame: 'gold', texture: true }, CANVAS))!;
    const again = (await composeArtWall(await painting(), { size: 'room', wall: 'charcoal', mat: 'none', frame: 'gold', texture: true }, CANVAS, first.layout))!;
    expect(again.layout).toBe(first.layout);
    expect(near(await pixel(again.data, first.layout.frame!.x + 3, first.layout.frame!.y + 40), rgbOf('#c9b27a'))).toBe(true);
  });

  it('lays a bare painting as large as fits flat on near-black or a darkened blur of itself', async () => {
    const bare = { size: 'large', mat: 'none', frame: 'none', texture: false } as const;
    const dark = (await composeArtWall(await painting(), { ...bare, wall: 'dark' }, CANVAS))!;
    expect(dark.layout.opening).toMatchObject({ x: 0, w: 540 });
    expect(near(await pixel(dark.data, 270, 20), rgbOf('#0b0b0d'), 6)).toBe(true);
    expect(near(await pixel(dark.data, 2, 480), rgbOf('#2060c0'), 8)).toBe(true);
    const blurred = (await composeArtWall(await painting(), { ...bare, wall: 'blur' }, CANVAS))!;
    // The same blue, much darker, but not the near-black.
    const [r, , b] = await pixel(blurred.data, 270, 20);
    expect(b).toBeGreaterThan(r + 40);
    expect(b).toBeLessThan(150);
    expect(near(await pixel(blurred.data, 270, 480), rgbOf('#2060c0'), 8)).toBe(true);
  });

  it('puts a frame over the blur too, with a shadow but no wall light', async () => {
    const out = (await composeArtWall(await painting(), { size: 'large', wall: 'blur', mat: 'none', frame: 'gold', texture: true }, CANVAS))!;
    const { frame } = out.layout;
    expect(near(await pixel(out.data, frame!.x + 4, frame!.y + 60), rgbOf('#c9b27a'))).toBe(true);
    const [r, , b] = await pixel(out.data, 270, 20);
    expect(b).toBeGreaterThan(r + 40);
  });
});
