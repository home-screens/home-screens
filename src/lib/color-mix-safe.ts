/**
 * `color-mix()` in an inline style, written so a browser without it can
 * still be given the colour.
 *
 * A smart TV's own browser is as old as the TV. Before Chromium 111 an
 * inline `background: color-mix(...)` is dropped whole, and a stylesheet
 * fallback cannot help a value React writes straight onto the element. So
 * every inline mix on the wall goes through `mixSafe`, which rewrites
 *
 *   color-mix(in srgb, var(--fmp-accent) 12%, transparent)
 *
 * into
 *
 *   var(--hsm-1x2y3z, color-mix(in srgb, var(--fmp-accent) 12%, transparent))
 *
 * A current browser finds `--hsm-1x2y3z` unset and uses the mix, so it
 * paints exactly what it painted before. An old browser keeps the
 * declaration (anything holding a `var()` is kept until it is used), and
 * `ColorMixFallback` on the wall reads the mix back out of the style
 * attribute, works the colour out against that element's own variables, and
 * sets `--hsm-1x2y3z` on it.
 *
 * The same string comes out on the server and in every browser, so nothing
 * here asks what the browser can do while rendering.
 */

const PREFIX = '--hsm-';
const OPEN = 'color-mix(';

/** Index just past the `)` that closes the `(` at `open`, or -1. */
function closeOf(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

/** A short stable name for one mix. Two different mixes on one element must not share it. */
function keyOf(expr: string): string {
  let h = 5381;
  for (let i = 0; i < expr.length; i++) h = ((h * 33) ^ expr.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const wrapped = new Map<string, string>();

/**
 * Wrap every `color-mix()` in a style value. Takes the whole value, so a
 * border, a shadow list or a gradient goes in as written. A value with no
 * mix in it comes back untouched, and so does one already wrapped.
 */
export function mixSafe(value: string): string {
  if (!value.includes(OPEN)) return value;
  const known = wrapped.get(value);
  if (known !== undefined) return known;
  let out = '';
  let at = 0;
  for (;;) {
    const start = value.indexOf(OPEN, at);
    if (start < 0) break;
    const end = closeOf(value, start + OPEN.length - 1);
    if (end < 0) break;
    const expr = value.slice(start, end);
    const already = /var\(--hsm-[0-9a-z]+,\s*$/.test(value.slice(0, start));
    out += value.slice(at, start) + (already ? expr : `var(${PREFIX}${keyOf(expr)}, ${expr})`);
    at = end;
  }
  out += value.slice(at);
  if (wrapped.size > 2000) wrapped.clear();
  wrapped.set(value, out);
  return out;
}

/** Every wrapped mix in a style attribute: the variable to set and the mix it stands for. */
export function findSafeMixes(styleText: string): { name: string; expr: string }[] {
  const found: { name: string; expr: string }[] = [];
  const re = /var\((--hsm-[0-9a-z]+),\s*/g;
  for (let m = re.exec(styleText); m; m = re.exec(styleText)) {
    const start = m.index + m[0].length;
    if (!styleText.startsWith(OPEN, start)) continue;
    const end = closeOf(styleText, start + OPEN.length - 1);
    if (end < 0) continue;
    found.push({ name: m[1], expr: styleText.slice(start, end) });
    re.lastIndex = end;
  }
  return found;
}

/** Red, green, blue (0 to 255) and alpha (0 to 1). */
export type Rgba = [number, number, number, number];

export interface MixContext {
  /** The element's value for a custom property, or '' when it has none. */
  variable: (name: string) => string;
  /** The element's own text colour, for `currentcolor`. */
  currentColor: Rgba;
  /** A plain colour (hex, rgb(), hsl(), a name) as channels, or null. */
  parse: (color: string) => Rgba | null;
}

/** Split on commas that are not inside brackets. */
function splitArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts.map((p) => p.trim());
}

/** One side of a mix: its colour text and its share, when one is written. */
function colorAndShare(arg: string): { color: string; share: number | null } {
  const before = arg.match(/^(-?[\d.]+)%\s+(.+)$/);
  if (before) return { color: before[2].trim(), share: Number(before[1]) };
  const after = arg.match(/^(.+?)\s+(-?[\d.]+)%$/);
  if (after) return { color: after[1].trim(), share: Number(after[2]) };
  return { color: arg, share: null };
}

/**
 * Work a colour expression out to channels: a plain colour, `currentcolor`,
 * a `var()` (through to its fallback), or a `color-mix()` of any of those.
 * Null when some part cannot be resolved; the caller then leaves the element
 * as it is. Every colour space is mixed as srgb, which is what nearly every
 * mix on the wall asks for and close enough for the rest.
 */
export function resolveColor(text: string, ctx: MixContext, depth = 0): Rgba | null {
  const value = text.trim();
  if (!value || depth > 8) return null;
  if (/^currentcolor$/i.test(value)) return ctx.currentColor;
  if (value === 'transparent') return [0, 0, 0, 0];

  if (value.startsWith('var(') && closeOf(value, 3) === value.length) {
    const inner = value.slice(4, -1);
    const comma = inner.indexOf(',');
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const own = ctx.variable(name).trim();
    if (own) {
      const resolved = resolveColor(own, ctx, depth + 1);
      if (resolved) return resolved;
    }
    return comma < 0 ? null : resolveColor(inner.slice(comma + 1), ctx, depth + 1);
  }

  if (value.startsWith(OPEN) && closeOf(value, OPEN.length - 1) === value.length) {
    const args = splitArgs(value.slice(OPEN.length, -1));
    if (args.length !== 3) return null;
    const a = colorAndShare(args[1]);
    const b = colorAndShare(args[2]);
    const ca = resolveColor(a.color, ctx, depth + 1);
    const cb = resolveColor(b.color, ctx, depth + 1);
    if (!ca || !cb) return null;
    let pa = a.share;
    let pb = b.share;
    if (pa === null && pb === null) pa = pb = 50;
    else if (pa === null) pa = 100 - (pb as number);
    else if (pb === null) pb = 100 - pa;
    const sum = pa + (pb as number);
    if (sum <= 0) return null;
    const wa = pa / sum;
    const wb = (pb as number) / sum;
    const fade = Math.min(1, sum / 100);
    // Mixed with alpha multiplied in, as the browser does, so a colour mixed
    // with `transparent` keeps its own hue and only fades.
    const alpha = ca[3] * wa + cb[3] * wb;
    if (alpha <= 0) return [0, 0, 0, 0];
    const channel = (i: 0 | 1 | 2) => (ca[i] * ca[3] * wa + cb[i] * cb[3] * wb) / alpha;
    return [channel(0), channel(1), channel(2), alpha * fade];
  }

  return ctx.parse(value);
}

/** Channels as an `rgba()` every browser reads. */
export function toRgbaString(c: Rgba): string {
  return `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${Number(c[3].toFixed(3))})`;
}

/** `rgb(1, 2, 3)` or `rgba(1, 2, 3, 0.5)`, as a browser reports a computed colour. */
export function parseComputedColor(text: string): Rgba | null {
  const m = text.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (!m) return null;
  const alpha = m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), alpha];
}
