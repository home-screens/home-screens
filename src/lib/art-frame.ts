import { ART_FRAME_COLORS, ART_MAT_COLORS, ART_WALL_COLORS, artLayout, lightnessOf, matFillsScreen, mutedTone, type ArtHanging, type ArtLayout, type Box } from '@/lib/art-presentation';

/**
 * Paints a painting hung on a wall: with or without a frame and a mat, on a
 * coloured wall, a blurred copy of itself or near-black, or in a mat that
 * fills the screen. The hub does this once per picture and the wall shows the
 * result like any other background, so a Pi's browser never has to lay
 * shadows and textures over each other.
 *
 * The look: a cut bevel where the mat meets the painting, a soft shadow in
 * the opening, paper grain on the mat, a faint canvas weave over the painting,
 * and the shadow of whatever hangs there falling down the wall. A bare
 * painting as large as fits has none of it: it lies flat on what is behind it.
 */

/** A hanging the hub has to paint; one that fills the screen is the painting itself. */
export type PaintedHanging = ArtHanging & { size: 'room' | 'large' };

export interface ComposedArt {
  data: Buffer;
  contentType: string;
  layout: ArtLayout;
}

type Canvas = { w: number; h: number };

const rect = ({ x, y, w, h }: Box, attrs: string) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${attrs}/>`;
const grow = ({ x, y, w, h }: Box, by: number): Box => ({ x: x - by, y: y - by, w: w + 2 * by, h: h + 2 * by });

/** A soft dark edge just inside `box`, as a shadow cast into it: `blur` wide, shifted by `dx`, `dy`. */
function insetShadow(id: string, box: Box, blur: number, opacity: number, dx = 0, dy = 0): string {
  const band = blur * 2;
  return `<clipPath id="${id}c">${rect(box, '')}</clipPath><filter id="${id}f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${blur / 2}"/></filter>`
    + `<g clip-path="url(#${id}c)">${rect({ x: box.x - band / 2 + dx, y: box.y - band / 2 + dy, w: box.w + band, h: box.h + band }, `fill="none" stroke="#000" stroke-opacity="${opacity}" stroke-width="${band}" filter="url(#${id}f)"`)}</g>`;
}

/** A shadow thrown by `box` onto what is behind it. */
function dropShadow(id: string, box: Box, blur: number, opacity: number, dy: number): string {
  return `<filter id="${id}" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="${blur / 2}"/></filter>${rect({ ...box, y: box.y + dy }, `fill="#000" fill-opacity="${opacity}" filter="url(#${id})"`)}`;
}

/** The mat's cut edge around the opening: the white core catches the light at the bottom and right, and is in shade at the top. */
function bevel(opening: Box, width: number): string {
  if (width <= 0) return '';
  const o = grow(opening, width);
  const [ox, oy, ox2, oy2] = [o.x, o.y, o.x + o.w, o.y + o.h];
  const [ix, iy, ix2, iy2] = [opening.x, opening.y, opening.x + opening.w, opening.y + opening.h];
  const side = (points: number[], fill: string) => `<polygon points="${points.join(' ')}" fill="${fill}"/>`;
  return side([ox, oy, ox2, oy, ix2, iy, ix, iy], '#cfc8b8')
    + side([ox2, oy, ox2, oy2, ix2, iy2, ix2, iy], '#f6f3ec')
    + side([ox, oy2, ox2, oy2, ix2, iy2, ix, iy2], '#fffdf8')
    + side([ox, oy, ix, iy, ix, iy2, ox, oy2], '#e6e0d2')
    + rect(o, 'fill="none" stroke="#000" stroke-opacity="0.07" stroke-width="1"');
}

/** Everything around the painting. `wall` is null over a blurred copy, which is painted underneath; `lit` lights the wall from above. */
function wallSvg(canvas: Canvas, layout: ArtLayout, colors: { wall: string | null; lit: boolean; mat: string | null; frame: string | null }): string {
  const u = layout.unit;
  const all: Box = { x: 0, y: 0, w: canvas.w, h: canvas.h };
  const parts: string[] = colors.wall ? [rect(all, `fill="${colors.wall}"`)] : [];
  if (layout.frame && colors.wall && colors.lit) {
    // Light falls from above the picture: the wall is a little brighter there and falls away to the corners.
    const light = lightnessOf(colors.wall) > 0.5;
    // Two washes, one of light and one of shade, so the wall darkens to its corners without greying in between.
    const spot = `gradientUnits="userSpaceOnUse" cx="0" cy="0" r="1" gradientTransform="translate(${canvas.w / 2} ${canvas.h * 0.36}) scale(${canvas.w * 1.2} ${canvas.h * 0.7})"`;
    const dark = light ? '#3c2d14' : '#000';
    parts.push(`<radialGradient id="lit" ${spot}><stop offset="0" stop-color="#fff" stop-opacity="${light ? 0.22 : 0.07}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`
      + `<radialGradient id="shade" ${spot}><stop offset="0" stop-color="${dark}" stop-opacity="0"/><stop offset="1" stop-color="${dark}" stop-opacity="${light ? 0.16 : 0.28}"/></radialGradient>`,
    rect(all, 'fill="url(#lit)"'), rect(all, 'fill="url(#shade)"'));
  }
  if (layout.frame) {
    parts.push(dropShadow('s1', layout.frame, 90 * u, 0.25, 50 * u), dropShadow('s2', layout.frame, 46 * u, 0.45, 22 * u), dropShadow('s3', layout.frame, 4 * u, 0.5, 2 * u));
  }
  if (layout.frame && colors.frame) {
    parts.push(rect(layout.frame, `fill="${colors.frame}"`));
    parts.push(rect({ ...layout.frame, h: 1 }, 'fill="#fff" fill-opacity="0.14"'), rect({ ...layout.frame, y: layout.frame.y + layout.frame.h - 1, h: 1 }, 'fill="#000" fill-opacity="0.4"'));
    const inside = grow(layout.frame, -layout.moulding);
    if (colors.mat) parts.push(rect(inside, `fill="${colors.mat}"`));
    // The moulding stands proud of what it holds and shades its top edge.
    parts.push(insetShadow('m', inside, 7 * u, 0.4, 0, 3 * u));
  }
  parts.push(bevel(layout.opening, layout.bevel));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.w}" height="${canvas.h}" viewBox="0 0 ${canvas.w} ${canvas.h}">${parts.join('')}</svg>`;
}

/** The shadow the mat (or the frame) casts into the opening, deepest along the top. */
function recessSvg(w: number, h: number, u: number): string {
  const box: Box = { x: 0, y: 0, w, h };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + insetShadow('a', box, 12 * u, 0.42, 0, 5 * u) + insetShadow('b', box, 3 * u, 0.5) + insetShadow('c', box, 9 * u, 0.14, 4 * u, 0) + insetShadow('d', box, 7 * u, 0.1, -3 * u, 0)
    + '</svg>';
}

/** A 4 pixel weave, light and dark threads over grey, laid over the painting in soft light. */
const WEAVE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#808080" fill-opacity="0.2"/><path d="M0 0h2v2H0zM2 2h2v2H2z" fill="#a8a8a8" fill-opacity="0.2"/><path d="M2 0h2v2H2zM0 2h2v2H0z" fill="#606060" fill-opacity="0.2"/></svg>');

type Raw = { width: number; height: number; channels: 1 | 2 | 3 | 4 };
const rawOf = ({ width, height, channels }: Raw): Raw => ({ width, height, channels });

/** Fine noise at a faint opacity, as big as the sheet of paper it goes on. */
async function paperGrain(width: number, height: number): Promise<{ input: Buffer; raw: Raw }> {
  const sharp = (await import('sharp')).default;
  const { data, info } = await sharp({ create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 22 } } })
    .ensureAlpha(0.16).raw().toBuffer({ resolveWithObject: true });
  return { input: data, raw: rawOf(info) };
}

const BLUR = 40;
const BLUR_BRIGHTNESS = 0.4;

/** `layout` is the one the caller already told the wall about, so the label lands where the picture expects it. */
export async function composeArtWall(image: Buffer, hanging: PaintedHanging, canvas: Canvas, layout?: ArtLayout): Promise<ComposedArt | null> {
  const sharp = (await import('sharp')).default;
  // Only the header is read here. Each use below decodes straight to the size
  // it needs; turning the whole painting upright first meant decoding and
  // saving it again at full size.
  const { width, height } = (await sharp(image).metadata()).autoOrient;
  if (!width || !height) return null;

  const fromPainting = async () => {
    const { data } = await sharp(image).rotate().resize(8, 8, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += 3) { sum[0] += data[i]; sum[1] += data[i + 1]; sum[2] += data[i + 2]; }
    return mutedTone([sum[0] / 64, sum[1] / 64, sum[2] / 64]);
  };
  const sheet = matFillsScreen(hanging);
  const mat = hanging.mat === 'none' ? null : hanging.mat === 'painting' ? await fromPainting() : ART_MAT_COLORS[hanging.mat];
  // A mat that fills the screen is the wall.
  const blurred = !sheet && hanging.wall === 'blur';
  const wall = sheet ? mat : hanging.wall === 'blur' ? null : hanging.wall === 'painting' ? await fromPainting() : ART_WALL_COLORS[hanging.wall];
  const placed = layout ?? artLayout(hanging, width / height, canvas);
  const { opening } = placed;
  const dressed = hanging.frame !== 'none' || mat !== null;

  // Layers are handed on as plain pixels: packing each as a PNG only to
  // unpack it a moment later was most of the work.
  const layers: Array<{ input: Buffer; raw: Raw; left: number; top: number; blend?: 'over' | 'soft-light' }> = [];
  if (mat) {
    // Paper grain on the mat: fine noise in soft light, too faint to see as dots.
    const paper = sheet || !placed.frame ? { x: 0, y: 0, w: canvas.w, h: canvas.h } : grow(placed.frame, -placed.moulding);
    layers.push({ ...(await paperGrain(Math.round(paper.w), Math.round(paper.h))), left: Math.round(paper.x), top: Math.round(paper.y), blend: 'soft-light' });
  }
  const overPainting = dressed ? [
    ...(hanging.texture ? [{ input: WEAVE, tile: true, blend: 'soft-light' as const }] : []),
    { input: Buffer.from(recessSvg(opening.w, opening.h, placed.unit)), left: 0, top: 0 },
  ] : [];
  const painting = await sharp(image).rotate().resize(opening.w, opening.h, { fit: 'cover' }).toColourspace('srgb').composite(overPainting)
    .raw().toBuffer({ resolveWithObject: true });
  layers.push({ input: painting.data, raw: rawOf(painting.info), left: opening.x, top: opening.y });

  const around = Buffer.from(wallSvg(canvas, placed, { wall, lit: hanging.wall !== 'dark', mat, frame: hanging.frame === 'none' ? null : ART_FRAME_COLORS[hanging.frame] }));
  const base = blurred
    ? sharp(image).rotate().resize({ width: canvas.w, height: canvas.h, fit: 'cover' }).blur(BLUR).modulate({ brightness: BLUR_BRIGHTNESS }).composite([{ input: around, left: 0, top: 0 }, ...layers])
    : sharp(around).composite(layers);
  return { data: await base.jpeg({ quality: 88 }).toBuffer(), contentType: 'image/jpeg', layout: placed };
}
