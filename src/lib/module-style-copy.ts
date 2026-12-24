import type { ModuleInstance, ModuleStyle, Screen } from '@/types/config';
import { getModuleDefinition, ownedStyleFields, styleReachesModule } from '@/lib/module-registry';

/**
 * "Use this look on": what one card hands to others, and which cards take it.
 *
 * The look is the font, the colours, the border, the corners and the effects.
 * It is never where a card sits, how big it is, its text size, its inner
 * spacing or its title: those fit each card's own content, so a clock's 180%
 * would wreck a chore chart.
 */
const LOOK_FIELDS = [
  'fontFamily',
  'fontWeight',
  'textColor',
  'backgroundColor',
  'borderColor',
  'borderWidth',
  'borderRadius',
  'backdropBlur',
  'shadowSize',
  'opacity',
] as const satisfies ReadonlyArray<keyof ModuleStyle>;

type LookField = (typeof LOOK_FIELDS)[number];

export type LookScope = 'screen' | 'every-screen';

/**
 * Whether a card can take another card's look at all. A full-screen view
 * paints from its theme and a cardless module ignores `style`. A card that
 * paints its own surface (a sticky note's paper, the notes board's chalkboard)
 * is its own look; one that owns less than that takes the rest.
 */
export function takesLook(mod: Pick<ModuleInstance, 'type' | 'config'>): boolean {
  const def = getModuleDefinition(mod.type);
  if (!styleReachesModule(def)) return false;
  return !ownedStyleFields(def, mod.config).has('backgroundColor');
}

/** The card wearing `fields` of the look, or the card itself when nothing would change. */
function withLook(mod: ModuleInstance, look: ModuleStyle, fields: readonly LookField[]): ModuleInstance {
  if (!takesLook(mod)) return mod;
  const owned = ownedStyleFields(getModuleDefinition(mod.type), mod.config);
  let style: ModuleStyle | null = null;
  for (const field of fields) {
    if (owned.has(field) || mod.style[field] === look[field]) continue;
    style ??= { ...mod.style };
    if (look[field] === undefined) delete style[field];
    else (style as Record<LookField, unknown>)[field] = look[field];
  }
  return style ? { ...mod, style } : mod;
}

export interface LookCopy {
  /** The screens after the copy; the same array when nothing changed. */
  screens: Screen[];
  /** Cards that now look different. */
  changed: number;
  /** Cards in reach that cannot take a look. */
  skipped: number;
  /** Screens with at least one changed card. */
  screensChanged: number;
}

/**
 * One card's look on every other card of its screen, or of every screen in
 * `screens` (the screens of the display being edited; never another display).
 * A card that paints its own surface has no look to hand on, and a part a
 * card paints itself (stored, never drawn) is left out of what it hands on.
 */
export function copyLook(screens: Screen[], screenId: string, moduleId: string, scope: LookScope): LookCopy {
  const nothing: LookCopy = { screens, changed: 0, skipped: 0, screensChanged: 0 };
  const source = screens.find((s) => s.id === screenId)?.modules.find((m) => m.id === moduleId);
  if (!source || !takesLook(source)) return nothing;
  const sourceOwns = ownedStyleFields(getModuleDefinition(source.type), source.config);
  const fields = LOOK_FIELDS.filter((field) => !sourceOwns.has(field));
  let changed = 0;
  let skipped = 0;
  let screensChanged = 0;
  const next = screens.map((screen) => {
    if (scope === 'screen' && screen.id !== screenId) return screen;
    let touched = false;
    const modules = screen.modules.map((mod) => {
      if (mod.id === moduleId) return mod;
      if (!takesLook(mod)) {
        skipped += 1;
        return mod;
      }
      const styled = withLook(mod, source.style, fields);
      if (styled !== mod) {
        changed += 1;
        touched = true;
      }
      return styled;
    });
    if (!touched) return screen;
    screensChanged += 1;
    return { ...screen, modules };
  });
  return changed === 0 ? { ...nothing, skipped } : { screens: next, changed, skipped, screensChanged };
}
