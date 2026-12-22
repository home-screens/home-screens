/**
 * Header carrying the config's revision between the hub and its clients.
 *
 * The revision is a content hash of the config as the hub last read it (see
 * `configRevision` in `lib/config.ts`). `GET /api/config` returns it; the
 * editor sends it back on `PUT /api/config` so the hub can refuse to overwrite
 * a config that changed under it (a phone, another laptop, a remote profile
 * switch) with a 409 carrying the newer config. Client-safe: the hashing
 * itself stays server-side.
 */
export const CONFIG_REVISION_HEADER = 'X-Config-Revision';

const WALL_COPY_MARK = '-wall';

/**
 * The revision sent with a whole config that had its private calendar
 * addresses taken out, for a caller that is not signed in. It matches no
 * saved config, so that copy can never be saved over the real one.
 */
export function wallCopyRevision(revision: string): string {
  return `${revision}${WALL_COPY_MARK}`;
}

/** Whether an answer from the hub is such a copy. */
export function isWallCopy(res: Response): boolean {
  return res.headers?.get?.(CONFIG_REVISION_HEADER)?.endsWith(WALL_COPY_MARK) ?? false;
}
