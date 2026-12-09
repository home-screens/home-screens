import { describe, it, expect } from 'vitest';
import { DAY_PRESETS, matchingDayPreset } from '../schedule-day-presets';
import en from '@/translations/en-US/editor.json';

describe('matchingDayPreset', () => {
  it('reads no days, or all seven, as every day', () => {
    expect(matchingDayPreset(undefined)).toBe('everyDay');
    expect(matchingDayPreset([6, 5, 4, 3, 2, 1, 0])).toBe('everyDay');
  });

  it('knows weekdays and weekends in any order', () => {
    expect(matchingDayPreset([5, 4, 3, 2, 1])).toBe('weekdays');
    expect(matchingDayPreset([6, 0])).toBe('weekends');
  });

  it('answers nothing for any other set', () => {
    expect(matchingDayPreset([1, 3, 5])).toBeNull();
    expect(matchingDayPreset([6])).toBeNull();
    expect(matchingDayPreset([0, 1, 2, 3, 4])).toBeNull();
  });

  it('has a word for every chip', () => {
    for (const preset of DAY_PRESETS) {
      expect(en.scheduleEditor.summary[preset.id]).toBeTruthy();
    }
  });
});
