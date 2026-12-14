import { describe, it, expect } from 'vitest';
import type { CountdownEvent } from '@/types/config';
import {
  DEFAULT_PICTURE_DAYS_BEFORE,
  carryHolidayPicture,
  fillsAllYear,
  pictureCanFillScreen,
  pictureChosen,
  pictureRemoved,
  pictureWindowDays,
  placedPicture,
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

  it('Repeat yearly never moves a picture, in either direction', () => {
    for (const backgroundFullscreen of [undefined, true, false]) {
      const event: CountdownEvent = { ...base, backgroundImage: ART, ...(backgroundFullscreen === undefined ? {} : { backgroundFullscreen }) };
      const on = withYearly(event, true);
      expect(on).toEqual({ ...event, recurring: 'yearly' });
      // On and off again is the event it started as.
      expect(withYearly(on, false)).toEqual(event);
    }
    expect(withYearly({ ...base, recurring: 'yearly' }, false)).toEqual(base);
    expect('recurring' in withYearly({ ...base, recurring: 'yearly' }, false)).toBe(false);
  });

  it('a yearly picture fills the screen all year only with the switch on and no window', () => {
    const yearly: CountdownEvent = { ...base, recurring: 'yearly', backgroundImage: ART };
    expect(fillsAllYear(yearly)).toBe(true);
    expect(fillsAllYear({ ...yearly, backgroundFullscreen: true })).toBe(true);
    expect(fillsAllYear({ ...yearly, backgroundFullscreen: false })).toBe(false);
    expect(fillsAllYear({ ...yearly, backgroundFullscreenFromDays: 14 })).toBe(false);
    // A stored 0 is no window on the wall.
    expect(fillsAllYear({ ...yearly, backgroundFullscreenFromDays: 0 })).toBe(true);
    expect(fillsAllYear({ ...base, backgroundImage: ART })).toBe(false);
    expect(fillsAllYear({ ...base, recurring: 'yearly' })).toBe(false);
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

  it('a countdown on every screen cannot fill the screen with its picture; any other one can', () => {
    expect(pictureCanFillScreen({})).toBe(true);
    expect(pictureCanFillScreen({ showOnEveryScreen: true })).toBe(false);
    // A hidden background copy is never drawn on every screen.
    expect(pictureCanFillScreen({ showOnEveryScreen: true, backgroundProvider: true })).toBe(true);
    expect(pictureCanFillScreen({ backgroundProvider: true })).toBe(true);
  });

  it('a picture that cannot fill the screen is placed behind the countdown, and the saved event is left alone', () => {
    const fills: CountdownEvent = { ...base, backgroundImage: ART, backgroundFullscreenFromDays: 14 };
    const behind = placedPicture(fills, false);
    expect(behind).toEqual({ ...fills, backgroundFullscreen: false });
    expect(fills.backgroundFullscreen).toBeUndefined();
    expect(placedPicture(fills, true)).toBe(fills);
    const card: CountdownEvent = { ...base, backgroundImage: ART, backgroundFullscreen: false };
    expect(placedPicture(card, false)).toBe(card);
    // What follows from the placement follows it too.
    expect(fillsAllYear(placedPicture({ ...fills, recurring: 'yearly', backgroundFullscreenFromDays: undefined }, false))).toBe(false);
    expect(slidersMatter(placedPicture({ ...base, backgroundImage: ART }, false))).toBe(true);
  });
});
