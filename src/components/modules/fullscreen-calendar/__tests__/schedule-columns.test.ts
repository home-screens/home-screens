import { describe, expect, it } from 'vitest';
import { scheduleColumnCount } from '../view-support';

const auto = (w: number, h: number) => scheduleColumnCount({ scheduleDaysToShow: 0, density: 'cozy' }, w, h);

describe('scheduleColumnCount', () => {
  it('fits the same days on a small wall as on a large one of the same shape', () => {
    expect(auto(1920, 1080)).toBe(7);
    expect(auto(1280, 720)).toBe(7);
    expect(auto(960, 540)).toBe(7);
    expect(auto(1080, 1920)).toBe(5);
  });

  it('keeps the number of days the family chose', () => {
    expect(scheduleColumnCount({ scheduleDaysToShow: 3, density: 'cozy' }, 960, 540)).toBe(3);
  });
});
