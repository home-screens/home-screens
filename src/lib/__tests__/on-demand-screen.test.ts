import { describe, it, expect } from 'vitest';
import {
  DEFAULT_GO_BACK_AFTER_MS,
  MAX_GO_BACK_AFTER_MS,
  goBackAfterFromMinutes,
  goBackAfterMinutesText,
  hasWayOutWithoutBack,
  openedScreenBackPlace,
  openersOf,
  resolveGoBackAfterMs,
  openerNames,
  screenHasOpener,
  showsOnlyWhenOpened,
} from '@/lib/on-demand-screen';
import type { Screen } from '@/types/config';

const screen = (id: string, extra: Partial<Screen> = {}): Screen => ({ id, name: id, backgroundImage: '', modules: [], ...extra });
const mod = (id: string, openButtonScreen?: string): Screen['modules'][number] => ({
  id, type: 'text', position: { x: 0, y: 0 }, size: { w: 100, h: 100 }, zIndex: 1, config: {}, style: {} as Screen['modules'][number]['style'],
  ...(openButtonScreen ? { openButtonScreen } : {}),
});

describe('on-demand screens', () => {
  it('shows only when opened is the rotation choice alone', () => {
    expect(showsOnlyWhenOpened(screen('a'))).toBe(false);
    expect(showsOnlyWhenOpened(screen('a', { rotation: 'turn' }))).toBe(false);
    expect(showsOnlyWhenOpened(screen('a', { rotation: 'opened' }))).toBe(true);
  });

  it('resolves the quiet time with a default, a floor and a zero', () => {
    expect(resolveGoBackAfterMs(screen('a'))).toBe(DEFAULT_GO_BACK_AFTER_MS);
    expect(resolveGoBackAfterMs(screen('a', { goBackAfterMs: 0 }))).toBe(0);
    expect(resolveGoBackAfterMs(screen('a', { goBackAfterMs: 90_000 }))).toBe(90_000);
    expect(resolveGoBackAfterMs(screen('a', { goBackAfterMs: -5 }))).toBe(DEFAULT_GO_BACK_AFTER_MS);
    expect(resolveGoBackAfterMs(screen('a', { goBackAfterMs: Number.NaN }))).toBe(DEFAULT_GO_BACK_AFTER_MS);
  });

  it('turns typed minutes into whole or half minutes within a day, and says what it changed from and to', () => {
    expect(goBackAfterFromMinutes('2')).toEqual({ ms: 120_000, changed: null, from: 2, to: 2 });
    expect(goBackAfterFromMinutes('1.5')).toEqual({ ms: 90_000, changed: null, from: 1.5, to: 1.5 });
    expect(goBackAfterFromMinutes('0')).toEqual({ ms: 0, changed: null, from: 0, to: 0 });
    expect(goBackAfterFromMinutes('1.2')).toEqual({ ms: 60_000, changed: 'rounded', from: 1.2, to: 1 });
    expect(goBackAfterFromMinutes('2.3')).toMatchObject({ ms: 150_000, changed: 'rounded', to: 2.5 });
    expect(goBackAfterFromMinutes('-3')).toEqual({ ms: 0, changed: 'rounded', from: -3, to: 0 });
    expect(goBackAfterFromMinutes('99999')).toEqual({ ms: MAX_GO_BACK_AFTER_MS, changed: 'clamped', from: 99999, to: 1440 });
    expect(goBackAfterFromMinutes('1440')).toMatchObject({ ms: MAX_GO_BACK_AFTER_MS, changed: null });
    expect(goBackAfterFromMinutes('')).toBeNull();
    expect(goBackAfterFromMinutes('abc')).toBeNull();
  });

  it('reads a decimal comma as a decimal point', () => {
    expect(goBackAfterFromMinutes('1,5')).toMatchObject({ ms: 90_000, changed: null });
  });

  it('shows the saved value as the field holds it', () => {
    expect(goBackAfterMinutesText(120_000)).toBe('2');
    expect(goBackAfterMinutesText(90_000)).toBe('1.5');
    expect(goBackAfterMinutesText(0)).toBe('0');
  });

  it('knows whether anything can open a screen: a button, a dock tile, or a rule', () => {
    const kitchen = screen('kitchen', { modules: [mod('meals', 'recipes')] });
    const dock = { ...mod('dock'), type: 'display-control' as const, config: { dockButtons: [{ screenId: 'night' }] } };
    const evening = screen('evening', { modules: [dock] });
    const all = [kitchen, evening, screen('recipes'), screen('night'), screen('alerts'), screen('lonely')];
    const rules = [{ action: { kind: 'showScreen', screenId: 'alerts' } }, { action: { kind: 'wake' } }];
    expect(screenHasOpener(all, rules, 'recipes')).toBe(true);
    expect(screenHasOpener(all, rules, 'night')).toBe(true);
    expect(screenHasOpener(all, rules, 'alerts')).toBe(true);
    expect(screenHasOpener(all, rules, 'lonely')).toBe(false);
    expect(screenHasOpener(all, undefined, 'alerts')).toBe(false);
    // A module with Tap on the Wall off draws no button, so it opens nothing.
    const untappable = { ...mod('meals2', 'lonely'), config: { interactive: false } };
    expect(screenHasOpener([screen('k2', { modules: [untappable] }), screen('lonely')], undefined, 'lonely')).toBe(false);
  });

  it('names the openers for a sentence, counting two of the same once', () => {
    const t = (key: string, v?: Record<string, string | number>) => (key.endsWith('Count') ? `${v?.name} (${v?.count})` : `${v?.module} on ${v?.screen}`);
    const kitchen = screen('kitchen', { name: 'Kitchen', modules: [mod('a', 'recipes'), mod('b', 'recipes')] });
    const evening = screen('evening', { name: 'Evening', modules: [mod('c', 'recipes')] });
    expect(openerNames([kitchen, evening], 'recipes', () => 'Text', t)).toEqual(['Text on Kitchen (2)', 'Text on Evening']);
  });

  it('finds the modules whose button opens a screen', () => {
    const kitchen = screen('kitchen', { modules: [mod('clock'), mod('meals', 'recipes')] });
    const evening = screen('evening', { modules: [mod('cal', 'recipes'), mod('other', 'kitchen')] });
    const found = openersOf([kitchen, evening, screen('recipes')], 'recipes');
    expect(found.map((o) => [o.screen.id, o.module.id])).toEqual([['kitchen', 'meals'], ['evening', 'cal']]);
    expect(openersOf([kitchen, evening], 'nowhere')).toEqual([]);
  });
});

describe('the way back of an opened screen', () => {
  const dock = (id: string, to: string[]): Screen['modules'][number] => ({
    ...mod(id), type: 'display-control', config: { dockButtons: to.map((screenId) => ({ screenId })) },
  });
  const stays = { rotation: 'opened' as const, goBackAfterMs: 0 };
  // The look the wall draws, or null for no button.
  const resolveBackLook = (s: Screen, everyScreen: Screen['modules']) => openedScreenBackPlace(s, everyScreen, { w: 1920, h: 1080 })?.look ?? null;

  it('is the wide bar unless the screen asks for something else', () => {
    expect(resolveBackLook(screen('a', stays), [])).toBe('banner');
    expect(resolveBackLook(screen('a', { ...stays, backButton: {} }), [])).toBe('banner');
    expect(resolveBackLook(screen('a', { ...stays, backButton: { look: 'banner' } }), [])).toBe('banner');
    expect(resolveBackLook(screen('a', { ...stays, backButton: { look: 'small' } }), [])).toBe('small');
  });

  it('draws no button only when something else leads away', () => {
    const none = { look: 'none' as const };
    // Stays until Back is tapped and nothing on it leads anywhere: the small button stands in.
    expect(resolveBackLook(screen('a', { ...stays, backButton: none }), [])).toBe('small');
    // A quiet time that runs out is a way out.
    expect(resolveBackLook(screen('a', { rotation: 'opened', backButton: none }), [])).toBeNull();
    expect(resolveBackLook(screen('a', { rotation: 'opened', goBackAfterMs: 30_000, backButton: none }), [])).toBeNull();
    // So is a dock shown on every screen, or a button on the screen itself.
    expect(resolveBackLook(screen('a', { ...stays, backButton: none }), [dock('d', ['home'])])).toBeNull();
    expect(resolveBackLook(screen('a', { ...stays, backButton: none, modules: [mod('m', 'home')] }), [])).toBeNull();
  });

  it('does not count a button that leads nowhere else', () => {
    const base = screen('a', stays);
    // A dock whose only button is this screen, and one with no buttons.
    expect(hasWayOutWithoutBack(base, [dock('d', ['a'])])).toBe(false);
    expect(hasWayOutWithoutBack(base, [dock('d', [])])).toBe(false);
    // A switched-off module, and one whose taps are off.
    expect(hasWayOutWithoutBack(base, [{ ...dock('d', ['home']), enabled: false }])).toBe(false);
    expect(hasWayOutWithoutBack({ ...base, modules: [{ ...mod('m', 'home'), config: { interactive: false } }] }, [])).toBe(false);
    expect(hasWayOutWithoutBack(base, [dock('d', ['a', 'home'])])).toBe(true);
  });

  it('places what it draws clear of the modules shown on every screen, in the corner asked for', () => {
    const frame = { w: 1920, h: 1080 };
    expect(openedScreenBackPlace(screen('a', stays), [], frame)).toMatchObject({ look: 'banner', left: 44, lift: 0 });
    expect(openedScreenBackPlace(screen('a', { ...stays, backButton: { look: 'small', corner: 'top-right' } }), [], frame))
      .toMatchObject({ look: 'small', left: 1804, top: 44 });
    // A dock in the bottom-left corner pushes the small button along the edge.
    const corner = { ...dock('d', ['home']), position: { x: 0, y: 940 }, size: { w: 200, h: 140 } };
    expect(openedScreenBackPlace(screen('a', { ...stays, backButton: { look: 'small' } }), [corner], frame)).toMatchObject({ left: 224, top: 964 });
    // No button: nothing to place.
    expect(openedScreenBackPlace(screen('a', { ...stays, backButton: { look: 'none' } }), [corner], frame)).toBeNull();
  });
});
