'use client';

import type { CSSProperties } from 'react';
import { useBrokenPicture } from '@/hooks/useBrokenPicture';

/**
 * One tile of the rain map, base map or radar. A tile that did not arrive
 * draws nothing, so the map's own colour shows there in every browser; the
 * next address the same tile is given (the next radar frame, another zoom) is
 * shown again.
 */
export function MapTile({ src, style }: { src: string; style: CSSProperties }) {
  const { broken, handlers } = useBrokenPicture(src);
  return (
    <img
      src={src}
      alt=""
      className="absolute max-w-none"
      style={broken ? { ...style, visibility: 'hidden' } : style}
      draggable={false}
      {...handlers}
    />
  );
}
