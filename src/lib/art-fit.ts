import type { ArtOrientation } from '@/types/config';

interface ArtFilters {
  orientation?: ArtOrientation;
  /** Allowed aspect difference from the screen, as a fraction. */
  aspectTolerance?: number;
}

type Canvas = { w: number; h: number };

/** A painting whose shorter side has fewer pixels than this is a small scan that turns to mush on a wall: left out of the collection and of the picker's search alike. */
export const ART_MIN_SHORT_SIDE = 1000;

/** Closer shapes leave nothing worth painting around them. */
const SAME_SHAPE = 0.03;

const aspectGap = (width: number, height: number, canvas: Canvas) => Math.abs(width / height - canvas.w / canvas.h) / (canvas.w / canvas.h);

export function paintingFits({ width, height }: { width: number; height: number }, filters: ArtFilters, canvas: Canvas): boolean {
  if (!(width > 0) || !(height > 0)) return false;
  if (filters.orientation === 'portrait' && height <= width) return false;
  if (filters.orientation === 'landscape' && width <= height) return false;
  return filters.aspectTolerance === undefined || aspectGap(width, height, canvas) <= filters.aspectTolerance;
}

/** Whether a painting is so close to the screen's shape that it fills it with next to nothing cropped. */
export const sameShape = (width: number, height: number, canvas: Canvas): boolean => aspectGap(width, height, canvas) <= SAME_SHAPE;
