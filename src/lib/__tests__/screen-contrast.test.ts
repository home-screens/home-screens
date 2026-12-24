import { describe, it, expect } from 'vitest';
import { DEFAULT_MODULE_STYLE, type ModuleInstance, type ModuleStyle, type ModuleType } from '@/types/config';
import { STARTER_BACKGROUNDS } from '@/lib/starter-backgrounds';
import { greetingInk } from '@/lib/greeting-ink';
import { hardToReadOn, withReadableText } from '@/lib/screen-contrast';

const DARK_TEXT_LOOK = { textColor: '#1f2937', backgroundColor: 'rgba(255, 255, 255, 0.62)', borderColor: 'rgba(15, 23, 42, 0.12)' };

// Each module gets its own spot: one that lies on another is not judged against the wall.
let spot = 0;
function mod(id: string, type: ModuleType, style: Partial<ModuleStyle> = {}): ModuleInstance {
  spot += 1;
  return { id, type, position: { x: spot * 250, y: 0 }, size: { w: 200, h: 200 }, zIndex: 1, config: {}, style: { ...DEFAULT_MODULE_STYLE, ...style } } as ModuleInstance;
}
const wall = (id: string) => STARTER_BACKGROUNDS.find((bg) => bg.id === id)!.path;
const screen = (backgroundImage: string, modules: ModuleInstance[]) => ({ backgroundImage, modules });
const DEFAULTS = [mod('clock', 'clock'), mod('todo', 'todo')];

describe('hardToReadOn', () => {
  it('says nothing for a new module on any dark built-in wall', () => {
    for (const id of ['theme-charcoal', 'theme-midnight', 'theme-slate', 'theme-aurora', 'theme-obsidian', 'theme-horizon', 'midnight', 'forest', 'deep-blue', 'charcoal', 'plum', 'ocean', 'ember', 'ink', 'moss', 'pattern-dots', 'pattern-grid', 'pattern-diagonal']) {
      expect(hardToReadOn(screen(wall(id), DEFAULTS)), id).toBeNull();
    }
  });

  it('offers dark text for a new module on every light built-in wall', () => {
    for (const id of ['theme-linen', 'theme-paper', 'theme-mist', 'theme-sandstone', 'theme-vellum', 'theme-bloom', 'cloud', 'sand', 'sage', 'blush', 'pattern-paper']) {
      expect(hardToReadOn(screen(wall(id), DEFAULTS)), id).toMatchObject({ switchTo: 'dark-text', modules: DEFAULTS });
    }
  });

  it('leaves no module hard to read after the switch, on any built-in wall', () => {
    for (const bg of STARTER_BACKGROUNDS) {
      expect(hardToReadOn(withReadableText(screen(bg.path, DEFAULTS))), bg.id).toBeNull();
    }
  });

  it('judges only known walls: not a photo, not a rotating screen, not a plain screen', () => {
    expect(hardToReadOn(screen('/api/backgrounds/serve?file=beach.jpg', DEFAULTS))).toBeNull();
    expect(hardToReadOn(screen('', DEFAULTS))).toBeNull();
    expect(hardToReadOn({ ...screen(wall('theme-mist'), DEFAULTS), backgroundRotation: { intervalMinutes: 60, sources: [{ kind: 'nasa' }] } })).toBeNull();
  });

  it('leaves alone a module that already reads, paints itself or is a full-screen view', () => {
    const solid = mod('solid', 'weather', { backgroundColor: '#111111' });
    const note = mod('note', 'sticky-note');
    const big = mod('big', 'fullscreen-calendar');
    const found = hardToReadOn(screen(wall('theme-mist'), [solid, note, DEFAULTS[0], big]));
    expect(found?.modules).toEqual([DEFAULTS[0]]);
  });

  it('tries a wall the screen does not have yet', () => {
    expect(hardToReadOn(screen(wall('theme-midnight'), DEFAULTS), wall('theme-mist'))?.switchTo).toBe('dark-text');
    expect(hardToReadOn(screen(wall('theme-mist'), DEFAULTS), wall('theme-midnight'))).toBeNull();
  });
});

describe('withReadableText', () => {
  it('gives dark text on a light card, and only text to a card with no fill', () => {
    const bare = mod('label', 'text', { backgroundColor: 'transparent', borderColor: 'rgba(1, 2, 3, 0.5)' });
    const fixed = withReadableText(screen(wall('theme-linen'), [DEFAULTS[0], bare]));
    expect(fixed.modules[0].style).toEqual({ ...DEFAULT_MODULE_STYLE, ...DARK_TEXT_LOOK });
    expect(fixed.modules[1].style).toEqual({ ...bare.style, textColor: DARK_TEXT_LOOK.textColor });
  });

  it('offers white text back when a dark-text screen moves to a dark wall', () => {
    const dark = withReadableText(screen(wall('theme-linen'), DEFAULTS)).modules.map((m) => ({ ...m, style: { ...m.style, backgroundColor: 'rgba(255, 255, 255, 0.1)' } }));
    const found = hardToReadOn(screen(wall('theme-midnight'), dark));
    expect(found).toMatchObject({ switchTo: 'white-text' });
    // A card somebody chose is kept when white text reads on it.
    expect(withReadableText(screen(wall('theme-midnight'), dark)).modules[0].style).toEqual({ ...dark[0].style, textColor: DEFAULT_MODULE_STYLE.textColor });
  });

  it('keeps a chosen card colour when the new text reads on it, and swaps it when it does not', () => {
    const teal = mod('teal', 'clock', { backgroundColor: 'rgba(94, 234, 212, 0.5)', borderColor: '#0f766e' });
    // Mid grey: neither white nor dark text reads on it.
    const grey = mod('grey', 'clock', { backgroundColor: '#787878', borderColor: '#0f766e' });
    const fixed = withReadableText(screen(wall('theme-linen'), [teal, grey]));
    expect(fixed.modules[0].style).toEqual({ ...teal.style, textColor: DARK_TEXT_LOOK.textColor });
    expect(fixed.modules[1].style).toEqual({ ...grey.style, ...DARK_TEXT_LOOK });
  });

  it('says nothing once the wall is shaded or adjusted', () => {
    const light = screen(wall('theme-mist'), DEFAULTS);
    expect(hardToReadOn({ ...light, shade: { enabled: true, style: 'even', strength: 70, color: '#000000' } })).toBeNull();
    expect(hardToReadOn({ ...light, effects: { brightness: 40 } })).toBeNull();
    expect(hardToReadOn({ ...light, shade: { enabled: false, style: 'even', strength: 70, color: '#000000' }, effects: {} })).not.toBeNull();
    expect(hardToReadOn({ ...screen(wall('theme-midnight'), DEFAULTS), effects: { brightness: 40 } }, wall('theme-mist'))).toBeNull();
  });

  it('leaves alone a module that is switched off or lies on another module', () => {
    const off = { ...mod('off', 'clock'), enabled: false };
    const photos = { ...mod('photos', 'weather'), position: { x: 0, y: 0 }, size: { w: 1080, h: 1920 }, zIndex: 0 };
    const over = { ...mod('over', 'clock', { backgroundColor: 'transparent' }), position: { x: 100, y: 100 }, zIndex: 2 };
    const found = hardToReadOn(screen(wall('theme-mist'), [photos, over, off]));
    expect(found?.modules).toEqual([photos]);
    // The module underneath does not count once it is switched off, or when it is the one on top.
    expect(hardToReadOn(screen(wall('theme-mist'), [{ ...photos, enabled: false }, over]))?.modules).toEqual([over]);
    expect(hardToReadOn(screen(wall('theme-mist'), [{ ...photos, zIndex: 5 }, over]))?.modules).toHaveLength(2);
  });

  it('makes a greeting readable at every time of day, on every light wall', () => {
    for (const bg of STARTER_BACKGROUNDS) {
      const hello = mod('hello', 'greeting');
      const before = screen(bg.path, [hello]);
      const fixed = withReadableText(before).modules[0];
      if (fixed === hello) continue;
      for (const part of ['morning', 'evening', 'night'] as const) {
        const textColor = greetingInk(part, undefined, fixed.style.textColor);
        const painted = { ...fixed, type: 'clock' as const, style: { ...fixed.style, textColor } };
        expect(hardToReadOn(screen(bg.path, [painted])), `${bg.id} ${part}`).toBeNull();
      }
    }
  });

  it('does not count a greeting whose own accent colour the switch cannot help', () => {
    const accent = (accentColor: string) => ({ ...mod('hello', 'greeting'), config: { accentColor } });
    expect(hardToReadOn(screen(wall('theme-mist'), [accent('#fde68a')]))).toBeNull();
    expect(hardToReadOn(screen(wall('theme-mist'), [accent('#7c2d12')]))?.modules).toHaveLength(1);
    // The picker's "none".
    expect(hardToReadOn(screen(wall('theme-mist'), [accent('#000000')]))?.modules).toHaveLength(1);
  });

  it('hands back the same screen when nothing is hard to read', () => {
    const fine = screen(wall('theme-midnight'), DEFAULTS);
    expect(withReadableText(fine)).toBe(fine);
  });
});
