import type { Screen } from '@/types/config';

interface ScreenOptionGroupsProps {
  /** The screens to offer, by how each shows; a group with no screens is left out. */
  groups: ReadonlyArray<{ label: string; screens: readonly Screen[] }>;
  /** What an option reads; the screen's name when not given. */
  optionLabel?: (screen: Screen) => string;
}

/**
 * The options of a "which screen" select, grouped by how each screen shows
 * (only when opened, in the rotation, switched off). With screens in only
 * one group the heading is dropped, since it would say nothing. The open
 * button's picker and the screensaver's picker both draw their list here.
 */
export default function ScreenOptionGroups({ groups, optionLabel = (screen) => screen.name }: ScreenOptionGroupsProps) {
  const filled = groups.filter((g) => g.screens.length > 0);
  const options = (screens: readonly Screen[]) =>
    screens.map((screen) => <option key={screen.id} value={screen.id}>{optionLabel(screen)}</option>);
  if (filled.length <= 1) return <>{filled.flatMap((g) => options(g.screens))}</>;
  return (
    <>
      {filled.map((g) => (
        <optgroup key={g.label} label={g.label}>{options(g.screens)}</optgroup>
      ))}
    </>
  );
}
