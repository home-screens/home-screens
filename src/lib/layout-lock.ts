import type { ModuleInstance, Screen } from '@/types/config';

/**
 * What is holding a module where it is: its own lock, or the lock on its
 * whole screen. The screen's lock wins, because unlocking the module would
 * change nothing while it is on.
 */
export type LayoutLock = 'module' | 'screen';

/**
 * The lock that applies to a module on a screen, or to the screen itself when
 * no module is given (adding a module asks about the screen alone). Null when
 * nothing is locked.
 *
 * A lock is an editor rule only: it stops a move, a resize and a delete, and
 * a locked screen takes no new modules. The wall never reads it.
 */
export function layoutLockOf(
  screen: Pick<Screen, 'layoutLocked'> | null | undefined,
  mod?: Pick<ModuleInstance, 'locked'> | null,
): LayoutLock | null {
  if (screen?.layoutLocked) return 'screen';
  if (mod?.locked) return 'module';
  return null;
}
