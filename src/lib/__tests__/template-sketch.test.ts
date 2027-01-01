import { describe, expect, it } from 'vitest';
import { makeTestModule, makeTestScreen } from '@/test-utils';
import { sketchOf } from '../template-sketch';

const metadata = {
  name: 'Kitchen',
  exportedAt: '2026-01-01T00:00:00.000Z',
  configVersion: 1,
  sourceDisplay: { width: 1920, height: 1080 },
  screenCount: 1,
  moduleCount: 2,
};

describe('sketchOf', () => {
  it('draws each module of the first screen where it sits, in the size the template was made at', () => {
    const sketch = sketchOf({
      metadata,
      screens: [makeTestScreen('one', [
        makeTestModule('clock', { position: { x: 40, y: 60 }, size: { w: 500, h: 200 } }),
        makeTestModule('weather', { position: { x: 600, y: 0 }, size: { w: 1320, h: 1080 } }),
      ])],
    });
    expect(sketch).toEqual({
      width: 1920,
      height: 1080,
      boxes: [
        { type: 'clock', x: 40, y: 60, w: 500, h: 200 },
        { type: 'weather', x: 600, y: 0, w: 1320, h: 1080 },
      ],
    });
  });

  it('pictures a layout of several screens by its first', () => {
    const sketch = sketchOf({
      metadata,
      screens: [makeTestScreen('one', [makeTestModule('clock')]), makeTestScreen('two', [makeTestModule('calendar'), makeTestModule('weather')])],
    });
    expect(sketch.boxes.map((b) => b.type)).toEqual(['clock']);
  });

  it('is an empty picture of the right shape for a layout with no screens', () => {
    expect(sketchOf({ metadata, screens: [] })).toEqual({ width: 1920, height: 1080, boxes: [] });
  });
});
