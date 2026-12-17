/**
 * Which standings groups (divisions or conferences) a Standings card shows.
 *
 * `onlyGroups` on the card names the ones the household picked. An empty or
 * absent list means every group, and so does a list that matches nothing the
 * league sends: a division the league renamed must not leave the wall blank.
 */

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The groups to show, in the league's own order. */
export function pickStandingsGroups<T extends { name: string }>(
  groups: T[],
  onlyGroups: readonly string[] | undefined,
): T[] {
  if (!onlyGroups || onlyGroups.length === 0) return groups;
  const picked = groups.filter((g) => onlyGroups.some((name) => sameName(name, g.name)));
  return picked.length > 0 ? picked : groups;
}

/**
 * The saved list after one group is ticked or unticked in the editor. The
 * list keeps the league's order and drops names the league no longer sends.
 */
export function toggleStandingsGroup(
  onlyGroups: readonly string[] | undefined,
  name: string,
  allNames: readonly string[],
): string[] {
  const current = onlyGroups ?? [];
  const isPicked = (n: string) => current.some((c) => sameName(c, n));
  return allNames.filter((n) => (sameName(n, name) ? !isPicked(n) : isPicked(n)));
}
