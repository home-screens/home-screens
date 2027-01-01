'use client';

import clsx from 'clsx';
import { getModuleDefinition } from '@/lib/module-registry';
import { aspectBox } from '@/lib/aspect-box';
import type { TemplateSketchData } from '@/lib/template-sketch';

/**
 * A starter template drawn small: each module's box where it sits on the
 * screen, with that module's own icon. The catalog has no pictures, and a
 * name alone is a guess at what a layout looks like. Drawn by the setup
 * pages and the editor's template picker.
 *
 * Fills the width it is given and keeps the screen's own shape.
 */
export default function TemplateSketch({ sketch, selected = false, className }: {
  sketch: TemplateSketchData;
  /** Drawn in the accent, for the card that is picked. */
  selected?: boolean;
  className?: string;
}) {
  const { width, height, boxes } = sketch;
  return (
    <div
      aria-hidden
      data-testid="template-sketch"
      className={clsx('relative w-full overflow-hidden rounded-md border border-hs-border bg-hs-canvas', className)}
      style={aspectBox(width, height)}
    >
      {boxes.map((box, i) => {
        const Icon = getModuleDefinition(box.type)?.icon;
        // A box too thin for an icon is drawn as a bare bar.
        const roomy = box.w / width > 0.12 && box.h / height > 0.05;
        return (
          <div
            key={i}
            className={clsx(
              'absolute flex items-center justify-center rounded-[3px] border',
              selected
                ? 'border-hs-accent/40 bg-hs-accent-soft text-hs-accent-hover'
                : 'border-hs-border-strong bg-hs-hover/60 text-hs-text-faint',
            )}
            style={{
              left: `${(box.x / width) * 100}%`,
              top: `${(box.y / height) * 100}%`,
              width: `${(box.w / width) * 100}%`,
              height: `${(box.h / height) * 100}%`,
            }}
          >
            {Icon && roomy && <Icon className="h-[42%] max-h-5 min-h-2 w-auto" />}
          </div>
        );
      })}
    </div>
  );
}
