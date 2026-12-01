/**
 * The most a plugin archive may be, downloaded or uploaded. A real bundle is
 * well under a megabyte; this is only so a wrong link or file (a disk image,
 * a video) is dropped while it is still arriving instead of being held whole
 * in the hub's memory. Kept apart from `plugins.ts` so the editor can read it
 * and turn an oversize file away before sending it.
 */
export const MAX_PLUGIN_TARBALL_BYTES = 50 * 1024 * 1024;
