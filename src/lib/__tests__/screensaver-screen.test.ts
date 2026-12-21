import { describe, expect, it } from 'vitest';
import { dimBrightnessMax, isScreensaverScreen, screensaverModeShown, screensaverScreen } from '../screensaver-screen';

const screens = [
  { id: 'home', name: 'Home' },
  { id: 'art', name: 'Art', enabled: false },
  { id: 'recipes', name: 'Recipes', rotation: 'opened' as const },
];

describe('a screen as the screensaver', () => {
  it('is the named screen, whichever way that screen is set to show', () => {
    expect(screensaverScreen({ mode: 'screen', screenId: 'home' }, screens)?.id).toBe('home');
    expect(screensaverScreen({ mode: 'screen', screenId: 'recipes' }, screens)?.id).toBe('recipes');
  });

  it('looks past the off switch, so a switched-off screen shows as the screensaver and nowhere else', () => {
    expect(screensaverScreen({ mode: 'screen', screenId: 'art' }, screens)?.id).toBe('art');
    expect(screensaverModeShown({ mode: 'screen', screenId: 'art' }, screens)).toBe('screen');
  });

  it('is nothing for the clock, for blank, and when no choice was saved', () => {
    expect(screensaverScreen(undefined, screens)).toBeNull();
    expect(screensaverScreen({ mode: 'clock' }, screens)).toBeNull();
    expect(screensaverScreen({ mode: 'blank' }, screens)).toBeNull();
    // A screen id left behind by an earlier choice is not read.
    expect(screensaverScreen({ mode: 'clock', screenId: 'home' }, screens)).toBeNull();
  });

  it('falls back to the clock when the screen is not on this display', () => {
    expect(screensaverScreen({ mode: 'screen', screenId: 'deleted' }, screens)).toBeNull();
    expect(screensaverScreen({ mode: 'screen' }, screens)).toBeNull();
    expect(screensaverModeShown({ mode: 'screen', screenId: 'deleted' }, screens)).toBe('clock');
    expect(screensaverModeShown({ mode: 'screen' }, screens)).toBe('clock');
  });

  it('shows the saved choice otherwise, the clock when there is none', () => {
    expect(screensaverModeShown(undefined, screens)).toBe('clock');
    expect(screensaverModeShown({ mode: 'blank' }, screens)).toBe('blank');
    expect(screensaverModeShown({ mode: 'clock' }, screens)).toBe('clock');
  });

  it('knows which screen is the screensaver, for the mark on its tab', () => {
    expect(isScreensaverScreen({ mode: 'screen', screenId: 'art' }, 'art')).toBe(true);
    expect(isScreensaverScreen({ mode: 'screen', screenId: 'art' }, 'home')).toBe(false);
    expect(isScreensaverScreen({ mode: 'clock', screenId: 'art' }, 'art')).toBe(false);
    expect(isScreensaverScreen(undefined, 'art')).toBe(false);
  });

  it('lets a picture screen stay at full brightness, and keeps the clock dimmed', () => {
    expect(dimBrightnessMax('screen')).toBe(100);
    expect(dimBrightnessMax('clock')).toBe(80);
    expect(dimBrightnessMax('blank')).toBe(80);
  });
});
