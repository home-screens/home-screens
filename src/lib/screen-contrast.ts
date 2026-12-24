import { DEFAULT_MODULE_STYLE, type ModuleInstance, type Screen } from '@/types/config';
import { getModuleDefinition, ownedStyleFields } from '@/lib/module-registry';
import { takesLook } from '@/lib/module-style-copy';
import { parseCssColorAlpha, parseCssColorToRgb } from '@/lib/hex-color';
import { isRotationActive } from '@/lib/screen-background';
import { withBackgroundEffects } from '@/lib/background-effects';
import { hasAccentColor } from '@/lib/constants';
import { STARTER_BACKGROUNDS } from '@/lib/starter-backgrounds';

/**
 * Whether a screen's modules can be read on its wall, and the one-press fix.
 *
 * A new module is white text on dark glass, made for a photo or a dark wall.
 * On a light wall that glass turns into a flat grey box with white text at
 * about 3 to 1, and nothing said why. Only walls whose colour is known are
 * judged: the ones that come with Home Screens. A family photo never is, and
 * neither is a screen whose background rotates, or one whose wall is shaded
 * or adjusted, since the colour on the wall is then no longer the picture's.
 */

type Rgb = [number, number, number];

/** Text under this contrast against its card, laid over the wall, is hard to read. */
const READABLE_CONTRAST = 4.5;

/** What "Switch to dark text" gives a module: dark ink on a light frosted card with a hairline border. */
const DARK_TEXT_LOOK = {
  textColor: '#1f2937',
  backgroundColor: 'rgba(255, 255, 255, 0.62)',
  borderColor: 'rgba(15, 23, 42, 0.12)',
} as const;

/** And "Switch to white text": the look a new module starts with. */
const WHITE_TEXT_LOOK = {
  textColor: DEFAULT_MODULE_STYLE.textColor,
  backgroundColor: DEFAULT_MODULE_STYLE.backgroundColor,
  borderColor: DEFAULT_MODULE_STYLE.borderColor,
} as const;

type TextSwitch = 'dark-text' | 'white-text';
const LOOKS: Record<TextSwitch, typeof DARK_TEXT_LOOK | typeof WHITE_TEXT_LOOK> = { 'dark-text': DARK_TEXT_LOOK, 'white-text': WHITE_TEXT_LOOK };

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The colour of a built-in wall, by its picture's path: a theme wall's or a
 * pattern's ground, a gradient's stops averaged. `null` for any other picture.
 */
function builtInWallColor(backgroundImage: string | undefined): Rgb | null {
  const wall = backgroundImage ? STARTER_BACKGROUNDS.find((bg) => bg.path === backgroundImage) : undefined;
  if (!wall) return null;
  const stops = 'vector' in wall.paint
    ? wall.paint.stops.map((stop) => parseCssColorToRgb(stop.split(' ')[0])).filter((rgb): rgb is Rgb => rgb !== null)
    : [];
  if (stops.length === 0) return parseCssColorToRgb(wall.paint.bg);
  return [0, 1, 2].map((i) => Math.round(stops.reduce((sum, rgb) => sum + rgb[i], 0) / stops.length)) as Rgb;
}

/** What of a screen the rule reads. */
type JudgedScreen = Pick<Screen, 'backgroundImage' | 'backgroundRotation' | 'shade' | 'effects' | 'modules'>;

/** The wall colour a screen's modules would sit on with `backgroundImage` behind them, when it is known. */
function knownWallColor(screen: JudgedScreen, backgroundImage: string | undefined): Rgb | null {
  if (backgroundImage === screen.backgroundImage && isRotationActive(screen.backgroundRotation)) return null;
  if (screen.shade?.enabled && screen.shade.strength > 0) return null;
  if (withBackgroundEffects(screen.effects, {}) !== undefined) return null;
  return builtInWallColor(backgroundImage);
}

type Look = Pick<ModuleInstance['style'], 'textColor' | 'backgroundColor'>;

/** The contrast of a module's text against its card over the wall; `null` when a colour cannot be read. */
function textContrast(look: Look, wall: Rgb): number | null {
  const text = parseCssColorToRgb(look.textColor);
  const card = parseCssColorToRgb(look.backgroundColor);
  const alpha = parseCssColorAlpha(look.backgroundColor);
  if (!text || alpha === null || (!card && alpha !== 0)) return null;
  const under = card ?? wall;
  const surface = [0, 1, 2].map((i) => alpha * under[i] + (1 - alpha) * wall[i]) as Rgb;
  return contrast(text, surface);
}

/** A module whose text colour is its own to set: it takes a look and does not paint its own ink. */
function judged(mod: ModuleInstance): boolean {
  return takesLook(mod) && !ownedStyleFields(getModuleDefinition(mod.type), mod.config).has('textColor');
}

/**
 * The colour a module's words are in once its text is `textColor`. A greeting
 * keeps an accent colour somebody chose; the ones it picks by the time of day
 * follow the text (`greetingInk`).
 */
function wordsColor(mod: ModuleInstance, textColor: string): string {
  const accent = mod.type === 'greeting' ? (mod.config as { accentColor?: string }).accentColor : undefined;
  return hasAccentColor(accent) ? accent : textColor;
}

function sameColor(a: string, b: string): boolean {
  const [rgbA, rgbB] = [parseCssColorToRgb(a), parseCssColorToRgb(b)];
  return rgbA !== null && rgbB !== null && rgbA.every((v, i) => v === rgbB[i]) && parseCssColorAlpha(a) === parseCssColorAlpha(b);
}

/**
 * The module after the switch. A card with no fill keeps none, and a card in
 * a colour somebody chose is kept when the new text reads on it: only the
 * text changes. The stock card of the other look, or a chosen one the new
 * text does not read on, is swapped for this look's card and border. A
 * border the module paints itself is never touched.
 */
function switched(mod: ModuleInstance, to: TextSwitch, wall: Rgb): ModuleInstance {
  const look = LOOKS[to];
  const textOnly = { ...mod.style, textColor: look.textColor };
  const stockCard = sameColor(mod.style.backgroundColor, LOOKS[to === 'dark-text' ? 'white-text' : 'dark-text'].backgroundColor);
  const keepsCard = parseCssColorAlpha(mod.style.backgroundColor) === 0
    || (!stockCard && (textContrast(textOnly, wall) ?? 0) >= READABLE_CONTRAST);
  if (keepsCard) return { ...mod, style: textOnly };
  const ownsBorder = ownedStyleFields(getModuleDefinition(mod.type), mod.config).has('borderColor');
  return { ...mod, style: { ...textOnly, backgroundColor: look.backgroundColor, ...(ownsBorder ? {} : { borderColor: look.borderColor }) } };
}

/** Whether a module paints something the modules above it sit on. */
function paintsSurface(mod: ModuleInstance): boolean {
  return !takesLook(mod) || parseCssColorAlpha(mod.style.backgroundColor) !== 0;
}

/**
 * Whether `mod` lies on another module, not on the wall: a full-screen view
 * under it, or a module under it that reaches past all four of its edges (a
 * clock over a slideshow that fills the screen).
 */
function liesOnAnother(mod: ModuleInstance, modules: ModuleInstance[]): boolean {
  const at = modules.indexOf(mod);
  return modules.some((other, i) => {
    if (other === mod || other.enabled === false || !paintsSurface(other)) return false;
    if (other.zIndex > mod.zIndex || (other.zIndex === mod.zIndex && i > at)) return false;
    if (getModuleDefinition(other.type)?.fillsCanvas) return true;
    return other.position.x <= mod.position.x
      && other.position.y <= mod.position.y
      && other.position.x + other.size.w >= mod.position.x + mod.size.w
      && other.position.y + other.size.h >= mod.position.y + mod.size.h;
  });
}

export interface HardToRead {
  /** Which switch helps on this wall. */
  switchTo: TextSwitch;
  /** The modules whose text is hard to read, and which the switch makes readable. */
  modules: ModuleInstance[];
}

/**
 * The modules on a screen that are hard to read on `backgroundImage` (the
 * screen's own picture unless another is being tried in the picker), or
 * `null` when the wall is not a known one or every module reads fine. A
 * module that is switched off, or that lies on another module, is not judged.
 */
export function hardToReadOn(screen: JudgedScreen, backgroundImage = screen.backgroundImage): HardToRead | null {
  const wall = knownWallColor(screen, backgroundImage);
  if (!wall) return null;
  const switchTo: TextSwitch = luminance(wall) > 0.2 ? 'dark-text' : 'white-text';
  const modules = screen.modules.filter((mod) => {
    if (mod.enabled === false || !judged(mod) || liesOnAnother(mod, screen.modules)) return false;
    const now = textContrast(mod.style, wall);
    if (now === null || now >= READABLE_CONTRAST) return false;
    // Never offer a switch that would not help: the notice could not be cleared.
    const { style } = switched(mod, switchTo, wall);
    const after = textContrast({ ...style, textColor: wordsColor(mod, style.textColor) }, wall);
    return after !== null && after >= READABLE_CONTRAST;
  });
  return modules.length > 0 ? { switchTo, modules } : null;
}

/** The screen with its hard-to-read modules switched; the same screen when there are none. */
export function withReadableText<S extends JudgedScreen>(screen: S): S {
  const found = hardToReadOn(screen);
  const wall = knownWallColor(screen, screen.backgroundImage);
  if (!found || !wall) return screen;
  const ids = new Set(found.modules.map((mod) => mod.id));
  return { ...screen, modules: screen.modules.map((mod) => (ids.has(mod.id) ? switched(mod, found.switchTo, wall) : mod)) };
}
