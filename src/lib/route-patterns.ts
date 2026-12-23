/**
 * Matching a request against a short written list of routes, for the lists
 * that decide who may ask for what (`remote-door-policy.ts`,
 * `phone-session-policy.ts`). Pure.
 */

/**
 * A path that tries to mean something other than what it says: an encoded
 * slash, backslash or dot, a dot segment, a doubled slash. Nothing carrying
 * one is let through as open.
 */
export const DEVIOUS_PATH = /%2f|%5c|%2e|\\|\/\/|\/\.\.?(?:\/|$)/i;

/**
 * Whether `pathname` is `pattern`: exact, where a `:name` stands for one
 * piece of the path and never for a slash. A pattern that ends in `/` is
 * everything under it, but not the folder itself.
 */
export function matchesRoute(pattern: string, pathname: string): boolean {
  if (pattern.endsWith('/')) return pathname.startsWith(pattern) && pathname.length > pattern.length;
  const asked = pathname.split('/');
  const pieces = pattern.split('/');
  return pieces.length === asked.length && pieces.every((piece, i) => (piece.startsWith(':') ? asked[i] !== '' : piece === asked[i]));
}
