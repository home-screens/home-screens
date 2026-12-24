import { describe, it, expect } from 'vitest';
import { DEFAULT_MODULE_STYLE, type ModuleInstance, type ModuleStyle, type ModuleType, type Screen } from '@/types/config';
import { copyLook, takesLook } from '@/lib/module-style-copy';

/** One card's look on one other card, through the only door there is. */
function styled(source: ModuleInstance, target: ModuleInstance): ModuleInstance {
  return copyLook([screen('s', [source, target])], 's', source.id, 'screen').screens[0].modules[1];
}

function mod(id: string, type: ModuleType, style: Partial<ModuleStyle> = {}, config: Record<string, unknown> = {}): ModuleInstance {
  return {
    id,
    type,
    position: { x: 0, y: 0 },
    size: { w: 200, h: 200 },
    zIndex: 1,
    config,
    style: { ...DEFAULT_MODULE_STYLE, ...style },
  } as ModuleInstance;
}

function screen(id: string, modules: ModuleInstance[]): Screen {
  return { id, name: id, backgroundImage: '', modules };
}

const PAPER: Partial<ModuleStyle> = {
  fontFamily: 'lora',
  fontWeight: 600,
  textColor: '#1f2937',
  backgroundColor: 'rgba(255, 255, 255, 0.6)',
  borderColor: 'rgba(15, 23, 42, 0.12)',
  borderWidth: 2,
  borderRadius: 24,
  backdropBlur: 20,
  shadowSize: 4,
  opacity: 0.9,
};

describe('takesLook', () => {
  it('is true for an ordinary card and a plugin', () => {
    expect(takesLook(mod('a', 'clock'))).toBe(true);
    expect(takesLook(mod('p', 'plugin:anything'))).toBe(true);
  });

  it('is false for a full-screen view and a cardless module', () => {
    expect(takesLook(mod('f', 'fullscreen-calendar'))).toBe(false);
    expect(takesLook(mod('d', 'display-control'))).toBe(false);
  });

  it('is false for a card that paints its own surface', () => {
    expect(takesLook(mod('s', 'sticky-note'))).toBe(false);
    expect(takesLook(mod('n', 'notes', {}, { view: 'chalkboard' }))).toBe(false);
    expect(takesLook(mod('n', 'notes', {}, { view: 'board' }))).toBe(true);
  });
});

describe('what a look carries', () => {
  it('copies the look and leaves place, size, text size, spacing and title alone', () => {
    const target = mod('b', 'weather', { textScale: 180, fontSize: 31, padding: 4, title: 'Outside', titleFontSize: 20 });
    const result = styled(mod('a', 'clock', PAPER), target);
    expect(result.style).toEqual({ ...DEFAULT_MODULE_STYLE, ...PAPER, textScale: 180, fontSize: 31, padding: 4, title: 'Outside', titleFontSize: 20 });
    expect(result.position).toBe(target.position);
    expect(result.size).toBe(target.size);
  });

  it('takes away a thickness the source does not set', () => {
    const result = styled(mod('a', 'clock'), mod('b', 'weather', { fontWeight: 700 }));
    expect('fontWeight' in result.style).toBe(false);
  });

  it('returns the same card when it already has the look', () => {
    const target = mod('b', 'weather', PAPER);
    expect(styled(mod('a', 'clock', PAPER), target)).toBe(target);
  });
});

describe('copyLook', () => {
  const screens = [
    screen('home', [mod('clock', 'clock', PAPER), mod('weather', 'weather'), mod('note', 'sticky-note'), mod('same', 'date', PAPER)]),
    screen('family', [mod('chores', 'chore-chart'), mod('todo', 'todo')]),
    screen('big', [mod('cal', 'fullscreen-calendar')]),
  ];

  it('reaches only the other cards of the screen', () => {
    const result = copyLook(screens, 'home', 'clock', 'screen');
    expect(result).toMatchObject({ changed: 1, skipped: 1, screensChanged: 1 });
    expect(result.screens[0].modules[1].style.fontFamily).toBe('lora');
    expect(result.screens[0].modules[2]).toBe(screens[0].modules[2]);
    expect(result.screens[1]).toBe(screens[1]);
  });

  it('reaches every screen, counting what it changed and what it left', () => {
    const result = copyLook(screens, 'home', 'clock', 'every-screen');
    expect(result).toMatchObject({ changed: 3, skipped: 2, screensChanged: 2 });
    expect(result.screens[1].modules.every((m) => m.style.textColor === '#1f2937')).toBe(true);
    expect(result.screens[2]).toBe(screens[2]);
  });

  it('hands back the same screens when nothing would change', () => {
    const alone = [screen('home', [mod('clock', 'clock', PAPER), mod('same', 'date', PAPER)])];
    expect(copyLook(alone, 'home', 'clock', 'every-screen')).toEqual({ screens: alone, changed: 0, skipped: 0, screensChanged: 0 });
    expect(copyLook(alone, 'home', 'gone', 'screen').screens).toBe(alone);
  });

  it('hands on nothing from a card that paints its own surface', () => {
    const noted = [screen('home', [mod('note', 'sticky-note'), mod('weather', 'weather', PAPER)])];
    expect(copyLook(noted, 'home', 'note', 'every-screen')).toMatchObject({ screens: noted, changed: 0 });
  });
});
