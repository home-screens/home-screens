import { describe, it, expect } from 'vitest';
import type { DisplayNode, DisplayRule, GlobalSettings, Profile, Screen, ScreenConfiguration } from '@/types/config';
import { filterConfigForDisplay } from '../display-filter';
import { backToOneWall, canGoBackToOneWall, isOneWallHome, mainDisplayHasOwnSettings } from '../one-wall-home';

const display = (id: string) => ({ id, name: id, screens: [] }) as unknown as DisplayNode;

describe('isOneWallHome', () => {
  it('is a home with no displays of its own', () => {
    expect(isOneWallHome(undefined)).toBe(true);
    expect(isOneWallHome(null)).toBe(true);
    expect(isOneWallHome([])).toBe(true);
  });

  it('is not a home whose list keeps only the main display after another was deleted', () => {
    expect(isOneWallHome([display('main')])).toBe(false);
  });

  it('is not a home with several displays', () => {
    expect(isOneWallHome([display('main'), display('kitchen')])).toBe(false);
  });
});

describe('going back to one wall', () => {
  const screen = (id: string) => ({ id, name: id, modules: [] }) as unknown as Screen;
  const base = (displays: DisplayNode[] | undefined, settings: Record<string, unknown> = {}): ScreenConfiguration => ({
    version: 1,
    settings: { displayWidth: 1920, displayHeight: 1080, rotationIntervalMs: 30000, ...settings } as unknown as GlobalSettings,
    screens: [screen('old')],
    ...(displays ? { displays } : {}),
  });
  const main = (extra: Partial<DisplayNode> = {}): DisplayNode => ({
    id: 'main',
    name: 'Main display',
    screens: [screen('a'), screen('b')],
    ...extra,
  });

  it('is offered only when the main display is the only one', () => {
    expect(canGoBackToOneWall(undefined)).toBe(false);
    expect(canGoBackToOneWall([])).toBe(false);
    expect(canGoBackToOneWall([main()])).toBe(true);
    expect(canGoBackToOneWall([main(), display('kitchen')])).toBe(false);
    expect(canGoBackToOneWall([display('kitchen')])).toBe(false);
  });

  it('makes the main display\'s screens, profiles and rules the home\'s and drops the list', () => {
    const profiles = [{ id: 'p', name: 'Morning', screenIds: ['a'] }] as unknown as Profile[];
    const rules = [{ id: 'r' }] as unknown as DisplayRule[];
    const next = backToOneWall(base([main({ profiles, rules, activeProfile: 'p' })], { activeProfile: 'gone' }));
    expect(next.displays).toBeUndefined();
    expect('displays' in next).toBe(false);
    expect(next.screens.map((s) => s.id)).toEqual(['a', 'b']);
    expect(next.profiles).toBe(profiles);
    expect(next.rules).toBe(rules);
    expect(next.settings.activeProfile).toBe('p');
    expect(isOneWallHome(next.displays)).toBe(true);
  });

  it('runs on what the main display ran on: its own settings over the shared ones', () => {
    const config = base([main({
      displayWidth: 1080,
      displayHeight: 1920,
      displayTransform: '90',
      settings: { rotationIntervalMs: 5000 },
    })], { timezone: 'America/Chicago' });
    const was = filterConfigForDisplay(config, 'main')!;
    const next = backToOneWall(config);
    expect(next.settings.rotationIntervalMs).toBe(5000);
    expect(next.settings.displayWidth).toBe(was.settings.displayWidth);
    expect(next.settings.displayHeight).toBe(was.settings.displayHeight);
    expect(next.settings.displayTransform).toBe('90');
    expect(next.settings.timezone).toBe('America/Chicago');
  });

  it('keeps a home without profiles or rules free of empty ones it did not have', () => {
    const next = backToOneWall(base([main()]));
    expect('rules' in next).toBe(false);
    expect('activeProfile' in next.settings).toBe(false);
  });

  it('takes the touch line-up from the main display, set or not', () => {
    const matrix = [1, 0, 0, 0, 1, 0];
    expect(backToOneWall(base([main({ touchMatrix: matrix })])).settings.touchMatrix).toEqual(matrix);
    const cleared = backToOneWall(base([main()], { touchMatrix: matrix }));
    expect('touchMatrix' in cleared.settings).toBe(false);
  });

  it('carries the main display\'s choice for new cards and touch', () => {
    expect(backToOneWall(base([main({ newCardsTouchOff: true })])).settings.newCardsTouchOff).toBe(true);
    expect(backToOneWall(base([main()], { newCardsTouchOff: true })).settings.newCardsTouchOff).toBe(true);
  });

  it('leaves a home with another display, or with none, as it is', () => {
    const two = base([main(), display('kitchen')]);
    expect(backToOneWall(two)).toBe(two);
    const none = base(undefined);
    expect(backToOneWall(none)).toBe(none);
  });

  it('says whether the main display has a setting of its own that differs', () => {
    expect(mainDisplayHasOwnSettings(base([main()]))).toBe(false);
    expect(mainDisplayHasOwnSettings(base([main({ settings: { rotationIntervalMs: 30000 } })]))).toBe(false);
    expect(mainDisplayHasOwnSettings(base([main({ settings: { rotationIntervalMs: 5000 } })]))).toBe(true);
    // Size and rotation always come along, so they are not news.
    expect(mainDisplayHasOwnSettings(base([main({ settings: { displayWidth: 800 } })]))).toBe(false);
  });
});
