'use client';

import { createContext, useContext } from 'react';
import { usePathname } from 'next/navigation';

const DISPLAY_ROUTE_RE = /^\/display\/([^/]+)\/?$/;

/**
 * The name the wall around a module runs under: undefined where the home has
 * one display and no names. Null outside a wall. The address alone cannot say:
 * the only wall of a home may be open at `/display/main`, and commands sent to
 * `main` would then wait in a queue no wall reads.
 */
const WallDisplayIdContext = createContext<string | undefined | null>(null);

export const WallDisplayIdProvider = WallDisplayIdContext.Provider;

/**
 * Resolve the current display id from the wall around the caller, else from
 * the URL, or `undefined` for a home's only wall, the editor, or any other
 * non-display context. Used by the DisplayControlModule when
 * `defaultTarget === 'self'`.
 */
export function useDisplayId(): string | undefined {
  const wallId = useContext(WallDisplayIdContext);
  const pathname = usePathname();
  if (wallId !== null) return wallId;
  if (!pathname) return undefined;
  const match = pathname.match(DISPLAY_ROUTE_RE);
  return match?.[1];
}
