/**
 * How this hub names itself to the remote access service, in `User-Agent`:
 * `HomeScreensHub/<version> cloudflared/<helper version> frpc/<relay helper version>`. The service keeps
 * the last one it heard, so it knows which helpers are still out there
 * before it stops taking an old one. Pure.
 */

/** Only what a version is made of, so nothing odd in a version file ends up in a header. */
const clean = (value: string) => value.replaceAll(/[^0-9A-Za-z.+-]/g, '').slice(0, 40);

/** A helper this computer has none of, or that would not say its version, is null, and left out. */
export function serviceUserAgent(hubVersion: string, helperVersion: string | null, relayHelperVersion: string | null = null): string {
  const hub = `HomeScreensHub/${clean(hubVersion) || '0.0.0'}`;
  const helpers = [['cloudflared', helperVersion], ['frpc', relayHelperVersion]] as const;
  return [hub, ...helpers.flatMap(([name, version]) => (version && clean(version) ? [`${name}/${clean(version)}`] : []))].join(' ');
}
