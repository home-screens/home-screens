import type { ModuleType } from '@/types/config';
import type { LayoutExport } from '@/types/layout-export';

/** One module's box in a template, in the template's own pixels. */
export interface SketchBox {
  type: ModuleType;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A template's first screen as boxes: enough to draw where each card sits. */
export interface TemplateSketchData {
  width: number;
  height: number;
  boxes: SketchBox[];
}

/**
 * Where the modules of a layout's first screen sit, for the small picture of
 * a starter template. Every template is one screen; a layout with more is
 * pictured by its first.
 */
export function sketchOf(layout: Pick<LayoutExport, 'metadata' | 'screens'>): TemplateSketchData {
  const { width, height } = layout.metadata.sourceDisplay;
  const modules = layout.screens[0]?.modules ?? [];
  return {
    width,
    height,
    boxes: modules.map((m) => ({ type: m.type, x: m.position.x, y: m.position.y, w: m.size.w, h: m.size.h })),
  };
}
