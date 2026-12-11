/**
 * Which written-out addresses are private: the one table of IPv4 and IPv6
 * home, loopback and link-local ranges. Pure, with no Node imports, so the
 * server's address checks (`url-safety.ts`) and the editor's "is this inside
 * the home" hint (`home-host.ts`) read the same ranges and a new range is
 * added once.
 *
 * Only literals are judged here. A name says nothing until it is resolved,
 * and what to make of the unspecified address or a cloud's metadata address
 * is each caller's own rule.
 */

/**
 * An IPv6 literal as bare lowercase text, without its brackets or zone id
 * (`fe80::1%eth0`), or null when the host is not written as IPv6.
 */
export function ipv6Literal(host: string): string | null {
  let v = host.toLowerCase();
  const bracketed = v.startsWith('[') && v.endsWith(']');
  if (!bracketed && !v.includes(':')) return null;
  if (bracketed) v = v.slice(1, -1);
  const zoneIdx = v.indexOf('%');
  if (zoneIdx >= 0) v = v.slice(0, zoneIdx);
  return v;
}

/**
 * The IPv4 address an IPv6 literal carries, however it was written: the
 * mapped form (::ffff:), the old compatible one (::) and the NAT64 prefix
 * (64:ff9b::/96), which a network's translator turns back into a connection
 * to the IPv4 address inside. `new URL()` rewrites `[::ffff:127.0.0.1]` to
 * `[::ffff:7f00:1]`, so a check that only knew the dotted form never saw the
 * address inside a URL. The literal is put through the same parser first, so
 * every spelling (dotted, hex, zeros written out) arrives here as one.
 */
export function embeddedIPv4(v: string): string | null {
  let canonical: string;
  try {
    canonical = new URL(`http://[${v}]/`).hostname.slice(1, -1);
  } catch {
    return null;
  }
  const [head, tail] = canonical.split('::');
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const fill = tail === undefined ? [] : new Array(8 - front.length - back.length).fill('0');
  const groups = [...front, ...fill, ...back].map((g) => parseInt(g, 16));
  if (groups.length !== 8) return null;

  const [a, b, c, d, e, f, high, low] = groups;
  const zeros = c === 0 && d === 0 && e === 0;
  const mappedOrCompatible = a === 0 && b === 0 && zeros && (f === 0xffff || f === 0);
  const nat64 = a === 0x64 && b === 0xff9b && zeros && f === 0;
  if (!mappedOrCompatible && !nat64) return null;
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

function isPrivateIPv4(host: string): boolean {
  const parts = host.split('.').map(Number);
  if (parts.length !== 4 || !parts.every((n) => !isNaN(n))) return false;
  const [a, b] = parts;
  if (a === 10) return true;                          // 10.0.0.0/8
  if (a === 172 && b >= 16 && b <= 31) return true;   // 172.16.0.0/12
  if (a === 192 && b === 168) return true;            // 192.168.0.0/16
  if (a === 127) return true;                         // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true;            // 169.254.0.0/16 link-local
  if (a === 100 && b >= 64 && b <= 127) return true;  // 100.64.0.0/10 carrier and VPN shared range
  return false;
}

/**
 * True for a literal private, loopback or link-local address: IPv4 dotted
 * decimal, or IPv6 bracketed or bare (what a DNS lookup returns), including
 * an IPv4 address written inside an IPv6 one. False for every name.
 */
export function isPrivateAddressLiteral(host: string): boolean {
  const v6 = ipv6Literal(host);
  if (v6 === null) return isPrivateIPv4(host);

  // Loopback ::1
  if (v6 === '::1' || v6 === '0:0:0:0:0:0:0:1') return true;
  // Link-local fe80::/10: the first 10 bits are 1111 1110 10, so the first
  // group runs fe80 to febf. The optional digit handles short forms.
  if (/^fe[89ab](?:[0-9a-f])?:/.test(v6)) return true;
  // Unique local fc00::/7: the first 7 bits are 1111 110, so fc00 to fdff.
  if (/^f[cd][0-9a-f]{2}:/.test(v6)) return true;
  // An IPv4 address inside an IPv6 one is judged as that IPv4 address.
  const v4 = embeddedIPv4(v6);
  return v4 !== null && isPrivateIPv4(v4);
}
