/**
 * How this hub names itself to the remote access service, in `User-Agent`:
 * `HomeScreensHub/<version> cloudflared/<helper version>`. The service keeps
 * the last one it heard, so it knows which helpers are still out there
 * before it stops taking an old one. Pure.
 */

/** Only what a version is made of, so nothing odd in a version file ends up in a header. */
const clean = (value: string) => value.replaceAll(/[^0-9A-Za-z.+-]/g, '').slice(0, 40);

/** `helperVersion` is null on a computer the remote access helper has no version for: it is left out. */
export function serviceUserAgent(hubVersion: string, helperVersion: string | null): string {
  const hub = `HomeScreensHub/${clean(hubVersion) || '0.0.0'}`;
  const helper = helperVersion === null ? '' : clean(helperVersion);
  return helper ? `${hub} cloudflared/${helper}` : hub;
}
