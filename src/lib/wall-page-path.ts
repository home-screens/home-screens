/**
 * Whether a path is one of the wall's own pages: `/display`, or
 * `/display/<id>` for one display of several. In a file of its own so a page
 * can ask without pulling in the server-side checks in `wall-request.ts`.
 */
export function isWallPagePath(pathname: string): boolean {
  return pathname === '/display' || pathname.startsWith('/display/');
}
