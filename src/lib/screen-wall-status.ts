import type { Screen } from '@/types/config';
import { isModuleVisible, type ScheduleClock } from './schedule';
import { showsOnlyWhenOpened } from './on-demand-screen';

/**
 * Whether a screen is in the wall's rotation at this minute, for the line that
 * opens its settings in the editor. Only what the layout says: which screen a
 * wall is showing, and whether any wall is on, are not known here, so `on`
 * is worded as being in the rotation, never as showing now:
 *  - `off`: switched off.
 *  - `opened`: shows only when something opens it, so it has no turn to be in.
 *  - `otherProfile`: the profile on the wall now leaves it out.
 *  - `outOfHours`: its own schedule keeps it off right now.
 *  - `conditional`: in its hours, with conditions the editor cannot judge
 *    without the wall's live values.
 *  - `on`: in the rotation, taking its turn with the others.
 */
export type ScreenWallStatus = 'off' | 'opened' | 'otherProfile' | 'outOfHours' | 'conditional' | 'on';

/**
 * `rotatingIds` are the screens the active profile leaves in the rotation
 * (`resolveProfileScreens` over the switched-on screens that take a turn),
 * the same slice the wall rotates through before schedules and conditions.
 */
export function screenWallStatus(
  screen: Pick<Screen, 'id' | 'enabled' | 'rotation' | 'schedule' | 'visibility'>,
  rotatingIds: ReadonlySet<string>,
  now: ScheduleClock,
): ScreenWallStatus {
  if (screen.enabled === false) return 'off';
  if (showsOnlyWhenOpened(screen)) return 'opened';
  if (!rotatingIds.has(screen.id)) return 'otherProfile';
  if (!isModuleVisible(screen.schedule, now)) return 'outOfHours';
  if ((screen.visibility?.conditions.length ?? 0) > 0) return 'conditional';
  return 'on';
}
