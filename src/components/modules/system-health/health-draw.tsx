'use client';

import { useId } from 'react';
import type { HealthTone } from '@/lib/system-health';

/**
 * The drawing pieces every System Health view shares: the tone colours, the
 * gradient scales, the arc gauge and the trend line. Plain SVG, no filters,
 * masks or conic gradients, so a Chromium 85 TV draws them like a Pi does and
 * a Pi 4 paints them once without a blur pass.
 *
 * Tracks and grid lines are `currentColor` at low opacity, so a card set to
 * dark text on a light background keeps its structure.
 */

export const TONE_COLOR: Record<HealthTone, string> = {
  cool: '#60a5fa',
  ok: '#34d399',
  warm: '#fbbf24',
  hot: '#f87171',
  quiet: '#9ca3af',
};

/** A gradient along a gauge: [position 0..1, colour]. */
export type GradientStops = ReadonlyArray<readonly [number, string]>;

/** Temperature, over the 30 to 90 °C scale: blue, teal, green, amber at 70, orange, red at 80 and up. */
export const TEMP_STOPS: GradientStops = [
  [0, '#60a5fa'], [0.3, '#2dd4bf'], [0.5, '#34d399'], [0.62, '#a3e635'],
  [0.69, '#fbbf24'], [0.8, '#fb923c'], [1, '#f87171'],
];
/** How busy: green until three quarters, then amber and red. */
export const BUSY_STOPS: GradientStops = [[0, '#34d399'], [0.6, '#a3e635'], [0.8, '#fbbf24'], [1, '#f87171']];
/** Memory and storage used: sky to green, amber past 85%, red when full. */
export const FILL_STOPS: GradientStops = [[0, '#38bdf8'], [0.6, '#34d399'], [0.85, '#fbbf24'], [1, '#f87171']];

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

/** The colour at `t` (0..1) along `stops`, as an `rgb()` string. */
export function colorAt(stops: GradientStops, t: number): string {
  const x = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i];
    const [p1, c1] = stops[i + 1];
    if (x <= p1) {
      const k = p1 === p0 ? 0 : (x - p0) / (p1 - p0);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * k)).join(',')})`;
    }
  }
  const last = hexToRgb(stops[stops.length - 1][1]);
  return `rgb(${last.join(',')})`;
}

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const [x0, y0] = polar(cx, cy, r, a0);
  const [x1, y1] = polar(cx, cy, r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const SEGMENTS = 90;
/** The halo under a gauge's value, widest first: [width as a multiple of the arc's stroke, opacity]. */
const HALO_LAYERS: ReadonlyArray<readonly [number, number]> = [[3.2, 0.05], [2.4, 0.08], [1.7, 0.12]];

/**
 * An open ring filled along a colour scale up to `fraction`, with a knob at
 * the end. Drawn as short segments so the colour runs along the arc on every
 * browser. `ticks` mark band edges (0..1) outside the ring.
 */
export function ArcGauge({
  size,
  fraction,
  stops,
  sweep = 270,
  stroke,
  ticks = [],
  faded = false,
}: {
  size: number;
  fraction: number;
  stops: GradientStops;
  sweep?: number;
  stroke?: number;
  ticks?: readonly number[];
  /** No value: only the faint track. */
  faded?: boolean;
}) {
  const sw = stroke ?? Math.max(4, size * 0.055);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - sw / 2 - Math.max(4, size * 0.03);
  const start = -sweep / 2;
  const frac = Math.max(0, Math.min(1, fraction));
  const track: Array<{ d: string; color: string }> = [];
  const value: Array<{ d: string; color: string }> = [];
  const end = start + sweep * frac;
  for (let i = 0; i < SEGMENTS; i++) {
    const a0 = start + (sweep * i) / SEGMENTS;
    // A hair of overlap so no seam shows between segments.
    const a1 = Math.min(start + (sweep * (i + 1)) / SEGMENTS + 0.6, start + sweep);
    const color = colorAt(stops, i / SEGMENTS);
    track.push({ d: arcPath(cx, cy, r, a0, a1), color });
    if (!faded && a0 < end) value.push({ d: arcPath(cx, cy, r, a0, Math.min(a1, end)), color });
  }
  const [sx, sy] = polar(cx, cy, r, start);
  const [tx, ty] = polar(cx, cy, r, start + sweep);
  const [ex, ey] = polar(cx, cy, r, start + sweep * frac);
  const startColor = colorAt(stops, 0);
  const endColor = colorAt(stops, frac);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block', overflow: 'visible' }} aria-hidden="true">
      <g opacity={faded ? 0.08 : 0.14}>
        {track.map((seg, i) => <path key={i} d={seg.d} stroke={seg.color} strokeWidth={sw} fill="none" />)}
        <circle cx={sx} cy={sy} r={sw / 2} fill={startColor} />
        <circle cx={tx} cy={ty} r={sw / 2} fill={colorAt(stops, 1)} />
      </g>
      {ticks.map((t) => {
        const a = start + sweep * t;
        const [x0, y0] = polar(cx, cy, r + sw / 2 + sw * 0.25, a);
        const [x1, y1] = polar(cx, cy, r + sw / 2 + sw * 0.65, a);
        return <line key={t} x1={x0} y1={y0} x2={x1} y2={y1} stroke="currentColor" strokeOpacity={0.35} strokeWidth={Math.max(1, sw * 0.12)} strokeLinecap="round" />;
      })}
      {!faded && (
        <>
          {/* A soft halo under the value instead of a blur filter: the same arc three
              times, each wider and fainter, so it fades out rather than ending in an edge. */}
          {HALO_LAYERS.map(([width, opacity]) => (
            <g key={width} opacity={opacity} strokeLinecap="round">
              {value.map((seg, i) => <path key={i} d={seg.d} stroke={seg.color} strokeWidth={sw * width} fill="none" />)}
            </g>
          ))}
          <g>{value.map((seg, i) => <path key={i} d={seg.d} stroke={seg.color} strokeWidth={sw} fill="none" />)}</g>
          <circle cx={sx} cy={sy} r={sw / 2} fill={startColor} />
          <circle cx={ex} cy={ey} r={sw / 2 + Math.max(1.5, sw * 0.2)} fill={endColor} stroke="white" strokeOpacity={0.95} strokeWidth={Math.max(2, sw * 0.22)} />
        </>
      )}
    </svg>
  );
}

/** Catmull-Rom through the points, as cubic Béziers. */
export function smoothPath(pts: ReadonlyArray<readonly [number, number]>): string {
  if (pts.length === 0) return '';
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d;
}

/**
 * A small filled trend line ending in a dot. Needs two points; with fewer it
 * draws nothing, and the caller says the line is still filling.
 */
export function Sparkline({
  values,
  width,
  height,
  color,
  min,
  max,
}: {
  values: readonly number[];
  width: number;
  height: number;
  color: string;
  min?: number;
  max?: number;
}) {
  const gradientId = `hs-spark-${useId().replace(/:/g, '')}`;
  if (values.length < 2 || width <= 0) return null;
  const pad = Math.max(3, height * 0.1);
  let lo = min ?? Math.min(...values);
  let hi = max ?? Math.max(...values);
  if (hi - lo < 1) { hi += 0.5; lo -= 0.5; }
  const pts = values.map((v, i) => [
    pad + ((width - 2 * pad) * i) / (values.length - 1),
    pad + (height - 2 * pad) * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)),
  ] as const);
  const line = smoothPath(pts);
  const last = pts[pts.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} style={{ display: 'block' }} aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity={0.32} />
          <stop offset="1" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line}L${last[0]} ${height}L${pts[0][0]} ${height}Z`} fill={`url(#${gradientId})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r={6} fill={color} opacity={0.25} />
      <circle cx={last[0]} cy={last[1]} r={3.2} fill={color} />
    </svg>
  );
}
