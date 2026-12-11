import type { TranslateFn } from '@/i18n';
import { getIconDef } from '@/components/modules/chore-chart/ChoreIcon';

/**
 * The named icons an icon picker shows for what has been typed in its search
 * box. A name with no icon behind it is never shown, typed or not, so a
 * picker cannot draw an empty tile. The search matches the name or its
 * translated label; `t` is the `modules` translator.
 */
export function filterIconNames(names: readonly string[], search: string, t: TranslateFn): string[] {
  const known = names.filter((name) => getIconDef(name));
  if (!search) return known;
  const q = search.toLowerCase();
  return known.filter((name) => name.toLowerCase().includes(q) || t(`chore-chart.iconLabels.${name}`).toLowerCase().includes(q));
}
