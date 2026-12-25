'use client';

import { useState } from 'react';

/**
 * Whether the picture at `src` failed to load, for an `<img>` that must draw
 * nothing then. A browser left alone draws its own broken-picture mark, and
 * Safari outlines the whole box with a question mark in it, which over a map
 * is a grid of boxes.
 *
 * The failure is remembered by address, not by element: React keeps the same
 * `<img>` when only its `src` changes (a radar frame advancing, a map zoomed
 * to tiles that share a key), and the next address must start out shown.
 * Spread `handlers` on the `<img>`.
 */
export function useBrokenPicture(src: string | undefined): {
  broken: boolean;
  handlers: { onError: () => void; onLoad: () => void };
} {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return {
    broken: failedSrc !== null && failedSrc === src,
    handlers: {
      onError: () => setFailedSrc(src ?? null),
      onLoad: () => setFailedSrc(null),
    },
  };
}
