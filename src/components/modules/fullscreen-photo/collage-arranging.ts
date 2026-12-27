'use client';

import { createContext } from 'react';
import type { CollageSpot } from '@/types/config';

/**
 * What the editor hands a collage while somebody is arranging its pictures
 * on the canvas. A wall never provides it, so a collage on a wall draws no
 * handles and takes no drags.
 */
export interface CollageArranging {
  /** The place being worked on, or null when none is chosen. */
  picked: number | null;
  /** How much smaller than life the canvas draws the module, so the handles keep one size on screen. */
  scale: number;
  /** What a place is called ("Picture 3"), for whoever cannot see it. */
  spotLabel: (slot: number) => string;
  pick: (slot: number | null) => void;
  change: (slot: number, change: Partial<CollageSpot>) => void;
}

export const CollageArrangingContext = createContext<CollageArranging | null>(null);
