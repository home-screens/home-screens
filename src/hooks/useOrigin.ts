'use client';

import { useEffect, useState } from 'react';
import { displayFetch } from '@/lib/display-fetch';
import { isHomeHost } from '@/lib/home-host';
import { isLoopbackHost } from '@/lib/loopback-host';
import type { HubAddressResponse } from '@/app/api/system/address/route';

/**
 * The origin to print for this hub, or `''` until it is known.
 *
 * Usually the browser's own `window.location.origin`: whatever address the
 * user typed to get here (a hostname, a `.local` name, a LAN IP) is one a
 * phone next to them can reach too. There are two exceptions. A kiosk running
 * on the hub Pi itself opens `http://localhost:3000/display`; "localhost"
 * printed on a wall is no use to anyone, so a loopback origin is swapped for
 * the hub's LAN address from `/api/system/address`. And a page open at the
 * family's address for outside: a printed code, a link for another computer
 * and the kids' page are all for home and do not work there, so that origin is
 * swapped too. Only the hub can tell, so a page at an address that is not
 * plainly a home one asks it. That lookup happens once
 * per page and is shared by every caller. If it fails there is no address to
 * print: this page's own may be the one for outside, or "localhost". A failed
 * lookup is never kept, and neither is "no LAN address yet": the hub is asked
 * again every `OFF_NETWORK_RECHECK_MS`, so a wall that booted before its Wi-Fi
 * shows the real address once it joins (see `useOriginStatus`).
 *
 * Deliberately not `typeof window !== 'undefined' ? window.location.origin : ''`
 * read during render: `/editor` is statically rendered, so that expression
 * evaluates to `''` at build time and to a real origin on the client, and React
 * flags the mismatch when it hydrates. Setting it in an effect makes the first
 * client render match the server's and the address appear a tick later.
 *
 * Callers must render something sensible for `''`: `phoneSurfaceUrl` falls
 * back to the bare path, which is still a working same-origin link.
 */
export function useOrigin(): string {
  return useOriginStatus().origin;
}

/**
 * The origin to open the editor at from another computer, or `''` until it is
 * known. The editor works from outside the home as well, so this page's own
 * address is the right one wherever it is open; only the hub's own name for
 * itself ("localhost") is swapped for the one on the home network.
 */
export function useEditorOrigin(): string {
  return useResolved(resolveEditorOrigin).origin;
}

export interface OriginStatus {
  /** The origin to print, or `''` until it is known. */
  origin: string;
  /**
   * This page is on the hub itself (a loopback origin) and the hub says it
   * has no address on the home network: no cable and no Wi-Fi yet. `origin`
   * is then the loopback one, which no phone can open, so a wall should say
   * the hub is not connected instead of printing it.
   */
  offNetwork: boolean;
  /**
   * The hub cannot tell what the rest of the home calls it: it runs in a
   * container that was never given `HS_PUBLIC_URL`. On the hub's own computer
   * `origin` is then the loopback one, which works on this computer only, so a
   * phone link or code made from it has to say so. From outside it is `''`:
   * there is no address to give.
   */
  addressUnknown: boolean;
  /**
   * This page is open from outside the home. `origin` is still the address at
   * home, so what is made from it does not open where this browser is now.
   */
  outside: boolean;
  /**
   * The hub was asked and did not say. `origin` is `''`, so no code or link is
   * made, and the hub is asked again until it answers.
   */
  noAnswer: boolean;
}

/** How often a hub that has no LAN address, or did not answer, is asked again. */
export const OFF_NETWORK_RECHECK_MS = 15_000;

const UNKNOWN: OriginStatus = { origin: '', offNetwork: false, addressUnknown: false, outside: false, noAnswer: false };
const NO_ANSWER: OriginStatus = { ...UNKNOWN, noAnswer: true };

/** `useOrigin`, plus whether the hub is on the home network at all. */
export function useOriginStatus(): OriginStatus {
  return useResolved(resolveOrigin);
}

function useResolved(resolve: () => Promise<OriginStatus>): OriginStatus {
  const [status, setStatus] = useState<OriginStatus>(UNKNOWN);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      void resolve().then((next) => {
        if (cancelled) return;
        setStatus((current) => (
          // A missed answer does not take back what the hub said before it.
          (next.noAnswer && current.offNetwork) || (current.origin === next.origin && current.offNetwork === next.offNetwork
            && current.addressUnknown === next.addressUnknown && current.outside === next.outside
            && current.noAnswer === next.noAnswer)
            ? current
            : next
        ));
        if (next.offNetwork || next.noAnswer) timer = setTimeout(ask, OFF_NETWORK_RECHECK_MS);
      });
    };
    ask();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [resolve]);
  return status;
}

let pending: Promise<OriginStatus> | null = null;

function resolveEditorOrigin(): Promise<OriginStatus> {
  if (isLoopbackHost(window.location.hostname)) return resolveOrigin();
  return Promise.resolve({ ...UNKNOWN, origin: window.location.origin });
}

function resolveOrigin(): Promise<OriginStatus> {
  const own = window.location.origin;
  const asIs: OriginStatus = { ...UNKNOWN, origin: own };
  const onHubItself = isLoopbackHost(window.location.hostname);
  if (!onHubItself && isHomeHost(window.location.hostname)) return Promise.resolve(asIs);
  if (!pending) {
    const lookup: Promise<OriginStatus> = displayFetch('/api/system/address')
      .then((r) => (r.ok ? (r.json() as Promise<HubAddressResponse>) : null))
      .then((body) => {
        if (!body) return NO_ANSWER;
        if (body.outside) return { ...UNKNOWN, origin: body.origin ?? '', addressUnknown: !body.origin, outside: true };
        // A web address of the household's own, reached at home: it works for everyone there.
        if (!onHubItself) return asIs;
        if (body.origin) return { ...asIs, origin: body.origin };
        // A hub in a container that was never told its address is not off
        // the network; it just cannot say.
        const addressUnknown = body.unknown === true;
        return { ...asIs, offNetwork: !addressUnknown, addressUnknown };
      })
      .catch(() => NO_ANSWER)
      .then((result) => {
        // Neither "no address yet" nor a failure is kept: the next caller, or the recheck, asks again.
        if ((result.offNetwork || result.noAnswer) && pending === lookup) pending = null;
        return result;
      });
    pending = lookup;
  }
  return pending;
}

/** Test hook: forget the shared lookup so the next `useOrigin` fetches again. */
export function __resetOriginForTests() {
  pending = null;
}
