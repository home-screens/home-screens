'use client';

import { useEffect, useState } from 'react';
import { displayFetch } from '@/lib/display-fetch';
import { isLoopbackHost } from '@/lib/loopback-host';
import type { HubAddressResponse } from '@/app/api/system/address/route';

/**
 * The origin to print for this hub, or `''` until it is known.
 *
 * Usually the browser's own `window.location.origin`: whatever address the
 * user typed to get here (a hostname, a `.local` name, a LAN IP) is one a
 * phone next to them can reach too. The exception is a kiosk running on the
 * hub Pi itself, which opens `http://localhost:3000/display`; "localhost"
 * printed on a wall is no use to anyone, so a loopback origin is swapped for
 * the hub's LAN address from `/api/system/address`. That lookup happens once
 * per page and is shared by every caller; if it fails, the loopback origin is
 * still better than nothing. A hub that answers but has no LAN address yet is
 * asked again every `OFF_NETWORK_RECHECK_MS`, so a wall that booted before
 * its Wi-Fi shows the real address once it joins (see `useOriginStatus`).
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
   * This page is on the hub's own computer (a loopback origin) and the hub
   * cannot tell what the rest of the home calls it: it runs in a container
   * that was never given `HS_PUBLIC_URL`. `origin` is then the loopback one,
   * which works on this computer only, so a phone link or code made from it
   * has to say so.
   */
  addressUnknown: boolean;
}

/** How often a hub with no LAN address is asked again. */
export const OFF_NETWORK_RECHECK_MS = 15_000;

const UNKNOWN: OriginStatus = { origin: '', offNetwork: false, addressUnknown: false };

/** `useOrigin`, plus whether the hub is on the home network at all. */
export function useOriginStatus(): OriginStatus {
  const [status, setStatus] = useState<OriginStatus>(UNKNOWN);
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      void resolveOrigin().then((next) => {
        if (cancelled) return;
        setStatus((current) => (
          current.origin === next.origin && current.offNetwork === next.offNetwork && current.addressUnknown === next.addressUnknown
            ? current
            : next
        ));
        if (next.offNetwork) timer = setTimeout(ask, OFF_NETWORK_RECHECK_MS);
      });
    };
    ask();
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  return status;
}

let pending: Promise<OriginStatus> | null = null;

function resolveOrigin(): Promise<OriginStatus> {
  const own = window.location.origin;
  if (!isLoopbackHost(window.location.hostname)) return Promise.resolve({ origin: own, offNetwork: false, addressUnknown: false });
  if (!pending) {
    const lookup: Promise<OriginStatus> = displayFetch('/api/system/address')
      .then((r) => (r.ok ? (r.json() as Promise<HubAddressResponse>) : null))
      .then((body) => {
        if (body?.origin) return { origin: body.origin, offNetwork: false, addressUnknown: false };
        // Only a hub that answered "none" is off the network; a lookup that
        // failed says nothing either way.
        // A hub in a container that was never told its address is not off
        // the network either; it just cannot say.
        const addressUnknown = body?.unknown === true;
        return { origin: own, offNetwork: body !== null && body.origin === null && !addressUnknown, addressUnknown };
      })
      .catch(() => ({ origin: own, offNetwork: false, addressUnknown: false }))
      .then((result) => {
        // "No address yet" is not kept: the next caller, or the recheck, asks again.
        if (result.offNetwork && pending === lookup) pending = null;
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
