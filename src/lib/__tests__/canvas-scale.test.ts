import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_CANVAS_SCALE_MODE,
  ZOOM_CHECK_FACTOR,
  canvasScaleModeFromCheck,
  canvasScaleStyle,
} from '../canvas-scale';

const WALL = { w: 1080, h: 1920 };

describe('canvasScaleStyle', () => {
  it('is zoom and nothing else in zoom mode, as the wall always had', () => {
    expect(canvasScaleStyle(0.7114583, 'zoom', WALL)).toEqual({ zoom: 0.7114583 });
    expect(canvasScaleStyle(1, 'zoom', WALL)).toEqual({ zoom: 1 });
  });

  it('keeps the unmeasured first frame at zoom 0 in zoom mode', () => {
    expect(canvasScaleStyle(0, 'zoom', WALL)).toEqual({ zoom: 0 });
  });

  it('scales from the top left corner in transform mode, with no zoom', () => {
    const style = canvasScaleStyle(0.5, 'transform', WALL);
    expect(style.transform).toBe('scale(0.5)');
    expect(style.transformOrigin).toBe('0 0');
    expect(style).not.toHaveProperty('zoom');
  });

  it('takes up the drawn size in transform mode, smaller or larger than authored', () => {
    const small = canvasScaleStyle(0.5, 'transform', WALL);
    expect(WALL.w + (small.marginRight as number)).toBe(540);
    expect(WALL.h + (small.marginBottom as number)).toBe(960);
    const large = canvasScaleStyle(2, 'transform', WALL);
    expect(WALL.w + (large.marginRight as number)).toBe(2160);
    expect(WALL.h + (large.marginBottom as number)).toBe(3840);
    const same = canvasScaleStyle(1, 'transform', WALL);
    expect(same.marginRight).toBe(0);
    expect(same.marginBottom).toBe(0);
  });

  it('draws nothing and takes no room before the window is measured in transform mode', () => {
    const style = canvasScaleStyle(0, 'transform', WALL);
    expect(style.transform).toBe('scale(0)');
    expect(WALL.w + (style.marginRight as number)).toBe(0);
    expect(WALL.h + (style.marginBottom as number)).toBe(0);
  });

  it('writes only properties an old wall browser knows', () => {
    for (const mode of ['zoom', 'transform'] as const) {
      const keys = Object.keys(canvasScaleStyle(0.5, mode, WALL));
      expect(keys).not.toContain('inset');
      expect(keys).not.toContain('scale');
      expect(keys).not.toContain('marginInline');
      expect(keys).not.toContain('marginBlock');
    }
  });
});

describe('canvasScaleModeFromCheck', () => {
  it('says zoom when the child is as wide as its box (Chromium, Firefox)', () => {
    expect(canvasScaleModeFromCheck(100, 100)).toBe('zoom');
  });

  it('says zoom for a browser without container units, where the child fills the box', () => {
    // Chromium 85 drops `width: 100cqw`, so the child is a plain block.
    expect(canvasScaleModeFromCheck(100, 100)).toBe('zoom');
  });

  it('says transform when the zoom was applied to the child a second time', () => {
    expect(canvasScaleModeFromCheck(100, 100 * ZOOM_CHECK_FACTOR)).toBe('transform');
  });

  it('forgives a pixel of rounding either way', () => {
    expect(canvasScaleModeFromCheck(100, 99)).toBe('zoom');
    expect(canvasScaleModeFromCheck(100, 51)).toBe('transform');
  });

  it('says zoom whenever the check could not be read', () => {
    expect(DEFAULT_CANVAS_SCALE_MODE).toBe('zoom');
    expect(canvasScaleModeFromCheck(0, 0)).toBe('zoom');
    expect(canvasScaleModeFromCheck(100, 0)).toBe('zoom');
    expect(canvasScaleModeFromCheck(0, 50)).toBe('zoom');
    expect(canvasScaleModeFromCheck(Number.NaN, 50)).toBe('zoom');
    expect(canvasScaleModeFromCheck(100, Number.NaN)).toBe('zoom');
  });
});

describe('the wall scales its canvas in one place', () => {
  const displayDir = join(process.cwd(), 'src/components/display');

  it('has both canvas layers take their scale from canvasScaleStyle', () => {
    for (const file of ['ScreenRenderer.tsx', 'PinnedModuleLayer.tsx']) {
      const source = readFileSync(join(displayDir, file), 'utf8');
      expect(source, file).toMatch(/\.\.\.canvasScaleStyle\(scale, scaleMode, /);
      expect(source, file).toContain('useCanvasScaleMode()');
    }
  });

  it('has no display component write a zoom of its own', () => {
    const own = readdirSync(displayDir)
      .filter((name) => /\.tsx?$/.test(name))
      .filter((name) => /^\s*zoom\s*:/m.test(readFileSync(join(displayDir, name), 'utf8')));
    expect(own).toEqual([]);
  });
});
