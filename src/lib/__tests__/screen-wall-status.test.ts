import { describe, it, expect } from 'vitest';
import { screenWallStatus } from '../screen-wall-status';
import type { Screen } from '@/types/config';

// 2026-12-09 is a Wednesday.
const WEDNESDAY_NOON = new Date(2026, 11, 9, 12, 0);
const SATURDAY_NOON = new Date(2026, 11, 12, 12, 0);

function screen(extra: Partial<Screen> = {}): Screen {
  return { id: 'a', name: 'A', modules: [], ...extra } as Screen;
}

const rotating = new Set(['a']);
const weekends = { daysOfWeek: [0, 6] } as Screen['schedule'];

describe('screenWallStatus', () => {
  it('is on for a screen with nothing holding it back', () => {
    expect(screenWallStatus(screen(), rotating, WEDNESDAY_NOON)).toBe('on');
  });

  it('is out of hours on a day its schedule leaves out, and on inside it', () => {
    expect(screenWallStatus(screen({ schedule: weekends }), rotating, WEDNESDAY_NOON)).toBe('outOfHours');
    expect(screenWallStatus(screen({ schedule: weekends }), rotating, SATURDAY_NOON)).toBe('on');
  });

  it('says the profile leaves it out before it looks at the schedule', () => {
    expect(screenWallStatus(screen({ schedule: weekends }), new Set(['b']), SATURDAY_NOON)).toBe('otherProfile');
  });

  it('does not judge conditions it cannot see the values for', () => {
    const visibility = { conditions: [{ type: 'state', sourceKey: 'x', operator: 'eq', value: 'y' }] } as unknown as Screen['visibility'];
    expect(screenWallStatus(screen({ visibility }), rotating, WEDNESDAY_NOON)).toBe('conditional');
    expect(screenWallStatus(screen({ visibility, schedule: weekends }), rotating, WEDNESDAY_NOON)).toBe('outOfHours');
  });

  it('puts switched off and shows-only-when-opened first', () => {
    expect(screenWallStatus(screen({ enabled: false }), rotating, WEDNESDAY_NOON)).toBe('off');
    expect(screenWallStatus(screen({ rotation: 'opened' }), new Set(), WEDNESDAY_NOON)).toBe('opened');
  });
});
