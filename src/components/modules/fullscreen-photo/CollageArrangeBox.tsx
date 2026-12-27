'use client';

import { useRef } from 'react';
import type { CollageSpot } from '@/types/config';
import { COLLAGE_SPOT_SIZE, type PlacedPrint } from '@/lib/collage-places';
import { MAX_CARD_TILT } from '@/lib/picture-frame';
import type { CollageArranging } from './collage-arranging';

/** The editor's own blue, written out: this is drawn inside the module, where the editor's classes do not reach. */
const HANDLE_BLUE = '#3b82f6';
/** A turn this close to straight is straight. */
const SNAP_STRAIGHT_DEGREES = 2;

type Grip = 'move' | 'turn' | 'size';

interface Drag {
  grip: Grip;
  /** The collage's box on the page. */
  left: number;
  top: number;
  width: number;
  height: number;
  /** The print's middle on the page. */
  cx: number;
  cy: number;
  /** Where on the print it was taken hold of, from its middle. */
  dx: number;
  dy: number;
  size: number;
  /** How far from the middle the size handle was when it was taken. */
  reach: number;
}

interface Props {
  slot: number;
  spot: CollageSpot;
  print: PlacedPrint;
  arranging: CollageArranging;
  /** The collage itself, which the pointer's place is measured against. */
  root: React.RefObject<HTMLDivElement | null>;
}

/**
 * A print's handles while the collage is being arranged in the editor: the
 * print itself moves it, the round handle turns it and the square one
 * resizes it. It lies exactly over its print and is the only part of the
 * module that takes the pointer, so a drag here moves a picture and not the
 * module.
 */
export default function CollageArrangeBox({ slot, spot, print, arranging, root }: Props) {
  const drag = useRef<Drag | null>(null);
  const picked = arranging.picked === slot;
  // The canvas draws the module small; these stay the size a hand expects.
  const k = 1 / Math.max(0.05, arranging.scale);

  const take = (grip: Grip) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return;
    const box = root.current?.getBoundingClientRect();
    if (!box || !(box.width > 0) || !(box.height > 0)) return;
    // The module underneath is not being moved or picked.
    event.stopPropagation();
    event.preventDefault();
    arranging.pick(slot);
    const cx = box.left + spot.x * box.width;
    const cy = box.top + spot.y * box.height;
    const held: Drag = {
      grip,
      left: box.left, top: box.top, width: box.width, height: box.height,
      cx, cy,
      dx: event.clientX - cx, dy: event.clientY - cy,
      size: spot.size,
      reach: Math.max(1, Math.hypot(event.clientX - cx, event.clientY - cy)),
    };
    drag.current = held;

    // Followed on the window, so the drag carries on past the edge of the
    // print and of the canvas, wherever the pointer goes.
    const move = (at: PointerEvent) => {
      if (held.grip === 'move') {
        arranging.change(slot, {
          x: (at.clientX - held.dx - held.left) / held.width,
          y: (at.clientY - held.dy - held.top) / held.height,
        });
      } else if (held.grip === 'turn') {
        // The handle stands above the print, so straight up is no turn at all.
        let degrees = (Math.atan2(at.clientY - held.cy, at.clientX - held.cx) * 180) / Math.PI + 90;
        if (degrees > 180) degrees -= 360;
        const tilt = Math.max(-MAX_CARD_TILT, Math.min(MAX_CARD_TILT, Math.round(degrees)));
        arranging.change(slot, { tilt: Math.abs(tilt) <= SNAP_STRAIGHT_DEGREES ? 0 : tilt });
      } else {
        const reach = Math.hypot(at.clientX - held.cx, at.clientY - held.cy);
        arranging.change(slot, { size: Math.max(COLLAGE_SPOT_SIZE.min, Math.min(COLLAGE_SPOT_SIZE.max, (held.size * reach) / held.reach)) });
      }
    };
    const drop = () => {
      drag.current = null;
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', drop, true);
      window.removeEventListener('pointercancel', drop, true);
      // The click that ends a drag lands on whatever is under the pointer by
      // then, which past the edge of the canvas is the workspace, and a click
      // there lets go of the whole module. That one click is swallowed.
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', drop, true);
    window.addEventListener('pointercancel', drop, true);
  };

  const nudge = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    const by: Record<string, Partial<CollageSpot>> = {
      ArrowLeft: { x: spot.x - step },
      ArrowRight: { x: spot.x + step },
      ArrowUp: { y: spot.y - step },
      ArrowDown: { y: spot.y + step },
    };
    const change = by[event.key];
    if (!change) return;
    event.preventDefault();
    event.stopPropagation();
    arranging.change(slot, change);
  };

  const grip = (which: Grip, style: React.CSSProperties) => (
    <div
      data-collage-grip={which}
      onPointerDown={take(which)}
      style={{
        position: 'absolute',
        width: 16 * k,
        height: 16 * k,
        boxSizing: 'border-box',
        backgroundColor: '#ffffff',
        border: `${2 * k}px solid ${HANDLE_BLUE}`,
        touchAction: 'none',
        ...style,
      }}
    />
  );

  return (
    <div
      data-testid="collage-arrange-box"
      data-collage-slot={slot}
      data-picked={picked ? 'true' : 'false'}
      role="button"
      tabIndex={0}
      aria-label={arranging.spotLabel(slot)}
      aria-pressed={picked}
      onPointerDown={take('move')}
      onClick={(event) => event.stopPropagation()}
      onFocus={() => arranging.pick(slot)}
      onKeyDown={nudge}
      style={{
        position: 'absolute',
        left: print.left,
        top: print.top,
        width: print.width,
        height: print.height,
        // The chosen print's handles stay in reach even when it lies under another print.
        zIndex: picked ? 100_000 : print.z,
        transform: print.angle ? `rotate(${print.angle}deg)` : undefined,
        pointerEvents: 'auto',
        cursor: 'grab',
        touchAction: 'none',
        outline: picked ? `${2 * k}px solid ${HANDLE_BLUE}` : 'none',
        outlineOffset: 3 * k,
      }}
    >
      <div
        aria-hidden
        style={{
          position: 'absolute',
          left: 6 * k,
          top: 6 * k,
          minWidth: 20 * k,
          height: 20 * k,
          paddingLeft: 5 * k,
          paddingRight: 5 * k,
          boxSizing: 'border-box',
          borderRadius: 10 * k,
          backgroundColor: HANDLE_BLUE,
          color: '#ffffff',
          fontSize: 11 * k,
          fontWeight: 600,
          lineHeight: `${20 * k}px`,
          textAlign: 'center',
        }}
      >
        {slot + 1}
      </div>
      {picked && (
        <>
          <div aria-hidden style={{ position: 'absolute', left: '50%', top: -20 * k, width: 2 * k, height: 20 * k, marginLeft: -k, backgroundColor: HANDLE_BLUE }} />
          {grip('turn', { left: '50%', top: -34 * k, marginLeft: -8 * k, borderRadius: '50%', cursor: 'crosshair' })}
          {grip('size', { right: -9 * k, bottom: -9 * k, borderRadius: 3 * k, cursor: 'nwse-resize' })}
        </>
      )}
    </div>
  );
}
