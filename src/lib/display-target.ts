import { readConfigCached } from './config-cache';
import { enqueueCommand, type DisplayCommandPayloadArgs, type DisplayCommandType } from './display-commands';
import { findMainDisplay } from './display-filter';

/**
 * The display a call aimed AT a display means when it names none: a bookmark,
 * an automation, a script reading the status.
 *
 * A single-display install keeps the default slot its one wall uses. Once the
 * hub has a display registry every wall, `/display` included, drains its
 * commands and reports its status under its own id, so the default slot stays
 * empty: a command left there answered ok and reached no wall, and a status
 * read answered null while the wall was running. With a registry the call
 * means the main display.
 *
 * Never for a wall's own command drain or heartbeat, which name the wall they
 * come from: resolving those would let a stray tab with no id drain the main
 * display's commands or overwrite its status.
 */
export async function resolveTarget(displayId: string | undefined): Promise<string | undefined> {
  if (displayId !== undefined) return displayId;
  return findMainDisplay((await readConfigCached()).displays)?.id;
}

/** Queue a command for the display it names, every display (`all`), or `resolveTarget`'s pick. */
export async function enqueueForTarget<T extends DisplayCommandType>(
  displayId: string | undefined,
  type: T,
  ...payload: DisplayCommandPayloadArgs<T>
): Promise<void> {
  enqueueCommand(await resolveTarget(displayId), type, ...payload);
}
