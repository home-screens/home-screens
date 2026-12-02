import { describe, expect, it } from 'vitest';
import { findSafeMixes, mixSafe, parseComputedColor, resolveColor, toRgbaString, type MixContext, type Rgba } from '../color-mix-safe';
import { parseCssColorToRgb } from '../hex-color';

const ctx = (vars: Record<string, string> = {}, currentColor: Rgba = [255, 255, 255, 1]): MixContext => ({
  variable: (name) => vars[name] ?? '',
  currentColor,
  parse: (color) => {
    if (color === 'white') return [255, 255, 255, 1];
    if (color === 'black') return [0, 0, 0, 1];
    const rgb = parseCssColorToRgb(color);
    return rgb ? [rgb[0], rgb[1], rgb[2], 1] : null;
  },
});
const solve = (text: string, c = ctx()) => {
  const out = resolveColor(text, c);
  return out && toRgbaString(out);
};

describe('mixSafe', () => {
  it('leaves a value with no mix alone', () => {
    expect(mixSafe('1px solid red')).toBe('1px solid red');
  });

  it('keeps the mix as the fallback of a variable, so a current browser paints the same', () => {
    const out = mixSafe('color-mix(in srgb, var(--a) 12%, transparent)');
    expect(out).toMatch(/^var\(--hsm-[0-9a-z]+, color-mix\(in srgb, var\(--a\) 12%, transparent\)\)$/);
  });

  it('wraps each mix inside a longer value and gives different mixes different names', () => {
    const out = mixSafe('0 0 0 2px var(--x), 0 0 0 8px color-mix(in srgb, var(--x) 22%, transparent), inset 0 0 0 1px color-mix(in srgb, red 5%, blue)');
    const found = findSafeMixes(out);
    expect(found.map((f) => f.expr)).toEqual(['color-mix(in srgb, var(--x) 22%, transparent)', 'color-mix(in srgb, red 5%, blue)']);
    expect(found[0].name).not.toBe(found[1].name);
    expect(out.startsWith('0 0 0 2px var(--x), 0 0 0 8px var(--hsm-')).toBe(true);
  });

  it('wraps a nested mix once, around the outer one', () => {
    const out = mixSafe('color-mix(in srgb, color-mix(in srgb, #ff0000 50%, #0000ff) 40%, transparent)');
    expect(out.match(/--hsm-/g)).toHaveLength(1);
  });

  it('does not wrap twice', () => {
    const once = mixSafe('color-mix(in srgb, var(--a) 12%, transparent)');
    expect(mixSafe(once)).toBe(once);
    expect(mixSafe(`1px solid ${once}`)).toBe(`1px solid ${once}`);
  });
});

describe('resolveColor', () => {
  it('fades a colour mixed with transparent', () => {
    expect(solve('color-mix(in srgb, #ffffff 8%, transparent)')).toBe('rgba(255, 255, 255, 0.08)');
  });

  it('blends two solid colours by their shares', () => {
    expect(solve('color-mix(in srgb, #ff0000 25%, #0000ff)')).toBe('rgba(64, 0, 191, 1)');
    expect(solve('color-mix(in srgb, #ff0000, #0000ff)')).toBe('rgba(128, 0, 128, 1)');
    expect(solve('color-mix(in srgb, 25% #ff0000, #0000ff)')).toBe('rgba(64, 0, 191, 1)');
  });

  it('reads variables, their fallbacks and the text colour', () => {
    expect(solve('color-mix(in srgb, var(--module-ink, currentcolor) 10%, transparent)', ctx({}, [10, 20, 30, 1]))).toBe('rgba(10, 20, 30, 0.1)');
    expect(solve('color-mix(in srgb, var(--module-ink, currentcolor) 10%, transparent)', ctx({ '--module-ink': ' #000000' }))).toBe('rgba(0, 0, 0, 0.1)');
    expect(solve('color-mix(in srgb, var(--accent) 50%, var(--surface))', ctx({ '--accent': '#ffffff', '--surface': 'rgb(0, 0, 0)' }))).toBe('rgba(128, 128, 128, 1)');
  });

  it('follows a variable that is itself a mix', () => {
    const vars = { '--bonus': 'var(--hsm-abc, color-mix(in srgb, var(--accent) 50%, #000))', '--accent': '#ffffff' };
    expect(solve('color-mix(in srgb, var(--bonus) 50%, transparent)', ctx(vars))).toBe('rgba(128, 128, 128, 0.5)');
  });

  it('gives up when a part is unknown', () => {
    expect(solve('color-mix(in srgb, var(--missing) 50%, transparent)')).toBeNull();
    expect(solve('color-mix(in srgb, not-a-colour 50%, transparent)')).toBeNull();
  });

  it('fades the whole mix when the shares add up to less than 100', () => {
    expect(solve('color-mix(in srgb, #ffffff 20%, #ffffff 20%)')).toBe('rgba(255, 255, 255, 0.4)');
  });
});

describe('parseComputedColor', () => {
  it('reads what a browser reports', () => {
    expect(parseComputedColor('rgb(1, 2, 3)')).toEqual([1, 2, 3, 1]);
    expect(parseComputedColor('rgba(1, 2, 3, 0.5)')).toEqual([1, 2, 3, 0.5]);
    expect(parseComputedColor('color(srgb 1 0 0)')).toBeNull();
  });
});
