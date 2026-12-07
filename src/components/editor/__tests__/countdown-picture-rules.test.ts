import { describe, it, expect } from 'vitest';
import type { CountdownEvent } from '@/types/config';
import {
  DEFAULT_PICTURE_DAYS_BEFORE,
  carryHolidayPicture,
  pictureChosen,
  pictureRemoved,
  pictureWindowDays,
  slidersMatter,
  withYearly,
} from '../countdown-picture-rules';

const ART = '/starter-day-art/birthday.svg';
const base: CountdownEvent = { id: 'e1', name: 'Trip', date: '2099-06-01' };

describe('countdown picture rules', () => {
  it('a first picture on a yearly event starts behind the countdown, on a one-off event it fills the screen', () => {
    expect(pictureChosen({ ...base, recurring: 'yearly' }, ART)).toEqual({ backgroundImage: ART, backgroundFullscreen: false });
    expect(pictureChosen(base, ART)).toEqual({ backgroundImage: ART });
  });

  it('replacing a picture leaves the placement alone', () => {
    expect(pictureChosen({ ...base, recurring: 'yearly', backgroundImage: '/a.svg' }, ART)).toEqual({ backgroundImage: ART });
    expect(pictureChosen({ ...base, backgroundImage: '/a.svg', backgroundFullscreen: false }, ART)).toEqual({ backgroundImage: ART });
  });

  it('removing the picture clears every picture field', () => {
    expect(pictureRemoved()).toEqual({
      backgroundImage: undefined,
      backgroundFullscreen: undefined,
      backgroundFullscreenFromDays: undefined,
      backgroundDim: undefined,
      backgroundScale: undefined,
      backgroundPositionX: undefined,
      backgroundPositionY: undefined,
    });
  });

  it('turning Repeat yearly on moves a picture that still fills the screen behind the countdown', () => {
    expect(withYearly({ ...base, backgroundImage: ART }, true)).toEqual({
      ...base,
      backgroundImage: ART,
      recurring: 'yearly',
      backgroundFullscreen: false,
    });
    // An explicit choice stays.
    expect(withYearly({ ...base, backgroundImage: ART, backgroundFullscreen: true }, true).backgroundFullscreen).toBe(true);
    expect(withYearly({ ...base, backgroundImage: ART, backgroundFullscreen: false }, true).backgroundFullscreen).toBe(false);
    expect(withYearly(base, true)).toEqual({ ...base, recurring: 'yearly' });
  });

  it('turning Repeat yearly off returns a picture to the screen only when it sat at the yearly default', () => {
    const off = withYearly({ ...base, backgroundImage: ART, recurring: 'yearly', backgroundFullscreen: false }, false);
    expect(off.recurring).toBeUndefined();
    expect(off.backgroundFullscreen).toBeUndefined();
    const kept = withYearly({ ...base, backgroundImage: ART, recurring: 'yearly', backgroundFullscreen: true }, false);
    expect(kept.backgroundFullscreen).toBe(true);
    expect(withYearly({ ...base, recurring: 'yearly' }, false)).toEqual(base);
  });

  it('a re-picked holiday keeps the picture settings of the holiday of the same name', () => {
    const previous: CountdownEvent = {
      ...base,
      name: 'Christmas',
      source: 'holiday',
      recurring: 'yearly',
      date: '2020-12-25',
      backgroundImage: ART,
      backgroundFullscreen: false,
      backgroundFullscreenFromDays: 14,
      backgroundDim: 0.7,
      backgroundScale: 40,
      backgroundPositionX: 0,
      backgroundPositionY: 100,
    };
    const fresh: CountdownEvent = { ...base, name: 'Christmas', source: 'holiday', recurring: 'yearly', date: '2026-12-25' };
    expect(carryHolidayPicture(fresh, previous)).toEqual({
      ...fresh,
      backgroundImage: ART,
      backgroundFullscreen: false,
      backgroundFullscreenFromDays: 14,
      backgroundDim: 0.7,
      backgroundScale: 40,
      backgroundPositionX: 0,
      backgroundPositionY: 100,
    });
  });

  it('a holiday without a picture, or never picked before, gets none', () => {
    const fresh: CountdownEvent = { ...base, name: 'Christmas', source: 'holiday', recurring: 'yearly', date: '2026-12-25' };
    expect(carryHolidayPicture(fresh, undefined)).toBe(fresh);
    expect(carryHolidayPicture(fresh, { ...fresh, date: '2020-12-25' })).toBe(fresh);
  });

  it('a window counts only as whole days of at least one, the way the wall reads it', () => {
    expect(pictureWindowDays({ ...base, backgroundFullscreenFromDays: 14 })).toBe(14);
    expect(pictureWindowDays({ ...base, backgroundFullscreenFromDays: 14.9 })).toBe(14);
    for (const bad of [0, -3, 0.5, Number.NaN]) {
      expect(pictureWindowDays({ ...base, backgroundFullscreenFromDays: bad })).toBeUndefined();
    }
    expect(pictureWindowDays(base)).toBeUndefined();
  });

  it('the sliders matter when the picture can sit behind the countdown', () => {
    expect(slidersMatter({ ...base, backgroundImage: ART })).toBe(false);
    expect(slidersMatter({ ...base, backgroundImage: ART, backgroundFullscreen: false })).toBe(true);
    expect(slidersMatter({ ...base, backgroundImage: ART, backgroundFullscreenFromDays: DEFAULT_PICTURE_DAYS_BEFORE })).toBe(true);
    // A stored 0 is no window on the wall, so the panel must not offer sliders that cannot matter.
    expect(slidersMatter({ ...base, backgroundImage: ART, backgroundFullscreenFromDays: 0 })).toBe(false);
  });
});
