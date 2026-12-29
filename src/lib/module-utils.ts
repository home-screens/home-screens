import type { ModuleInstance, Screen } from '@/types/config';
import { getModuleDefinition } from '@/lib/module-registry';
import { GRID_SIZE, PAGINATION_BOTTOM_PX, PAGINATION_HIT_PX, PAGINATION_PROGRESS_W_PX, snapToGrid } from '@/lib/constants';

const MIN_SIZE = 60;

/**
 * A full-screen module made to fill a canvas of `dims`, its one place to be.
 * Every other module, and one that fills it already, comes back as it is.
 */
export function fillCanvas(mod: ModuleInstance, dims: { width: number; height: number }): ModuleInstance {
  if (!getModuleDefinition(mod.type)?.fillsCanvas) return mod;
  const fills = mod.position.x === 0 && mod.position.y === 0 && mod.size.w === dims.width && mod.size.h === dims.height;
  return fills ? mod : { ...mod, position: { x: 0, y: 0 }, size: { w: dims.width, h: dims.height } };
}

/**
 * Count how many modules across all screens would extend beyond the given
 * canvas dimensions.  A module is "off-canvas" if any part of it exceeds
 * the new width or height.
 */
export function countOffCanvasModules(
  screens: Screen[],
  newWidth: number,
  newHeight: number,
): number {
  let count = 0;
  for (const screen of screens) {
    for (const mod of screen.modules) {
      if (
        mod.position.x + mod.size.w > newWidth ||
        mod.position.y + mod.size.h > newHeight
      ) {
        count++;
      }
    }
  }
  return count;
}

/**
 * How many modules a canvas resize from `from` to `to` would leave past its
 * edge. Zero unless the canvas shrinks along either side: a canvas that only
 * grows cuts off nothing that was not already off it. A rotation swaps width
 * and height, so it always shrinks one side. Full-screen modules are never
 * cut off: they take the new size with the canvas (`resizeFullScreenModules`).
 */
export function modulesCutOffByResize(
  screens: Screen[],
  from: { width: number; height: number },
  to: { width: number; height: number },
): number {
  if (to.width >= from.width && to.height >= from.height) return 0;
  const refilled = screens.map((s) => ({ ...s, modules: s.modules.map((m) => fillCanvas(m, to)) }));
  return countOffCanvasModules(refilled, to.width, to.height);
}

/** Total module count across all screens. */
export function totalModuleCount(screens: Screen[]): number {
  return screens.reduce((sum, s) => sum + s.modules.length, 0);
}

/**
 * zIndex coerced to a finite number. Hand-edited configs and imported layouts
 * are never validated for zIndex, so a missing/invalid value must not poison
 * the sort comparator (NaN makes it non-transitive) or Math.max.
 */
function zOf(m: ModuleInstance): number {
  return Number.isFinite(m.zIndex) ? m.zIndex : 0;
}

/**
 * Stacking order of a screen's modules: ascending zIndex, array index breaking
 * ties. For configs where every module is tied at the same zIndex this equals
 * array order, which is exactly how browsers paint the tie (DOM order).
 */
export function stackOrder(modules: ModuleInstance[]): ModuleInstance[] {
  return modules
    .map((m, i) => ({ m, i }))
    .sort((a, b) => zOf(a.m) - zOf(b.m) || a.i - b.i)
    .map((e) => e.m);
}

/**
 * Reassign zIndex 1..n following `order`, preserving object identity for
 * modules whose value is already correct. Array order is untouched; only
 * zIndex values change.
 */
function assignZ(modules: ModuleInstance[], order: ModuleInstance[]): ModuleInstance[] {
  const zById = new Map(order.map((m, i) => [m.id, i + 1]));
  return modules.map((m) =>
    m.zIndex === zById.get(m.id) ? m : { ...m, zIndex: zById.get(m.id)! },
  );
}

/**
 * Move one module to the front or back of its screen's stacking order.
 * Renormalizes every module's zIndex to a compact 1..n sequence so values
 * stay bounded by module count and never go negative (a negative zIndex
 * would paint behind the screen's background image).
 */
export function reorderModuleZ(
  modules: ModuleInstance[],
  moduleId: string,
  to: 'front' | 'back',
): ModuleInstance[] {
  const order = stackOrder(modules);
  const idx = order.findIndex((m) => m.id === moduleId);
  if (idx === -1) return modules;
  const [target] = order.splice(idx, 1);
  if (to === 'front') order.push(target);
  else order.unshift(target);
  return assignZ(modules, order);
}

/**
 * Whether the module sits at the front and/or back of the stack: one sort
 * answers both PropertyPanel buttons, and sharing stackOrder guarantees the
 * disabled states can never disagree with what reorderModuleZ would do.
 * An unknown module id reports both extremes (buttons disabled).
 */
export function stackExtremes(
  modules: ModuleInstance[],
  moduleId: string,
): { atFront: boolean; atBack: boolean } {
  const order = stackOrder(modules);
  const idx = order.findIndex((m) => m.id === moduleId);
  if (idx === -1) return { atFront: true, atBack: true };
  return { atFront: idx === order.length - 1, atBack: idx === 0 };
}

/**
 * Append a new module on top of the stack. Existing modules are renormalized
 * to 1..n first (healing sparse or invalid values left by deletes and
 * hand-edits) and the new module gets n+1, so every creation path maintains
 * the same dense zIndex space the reorder buttons do, and values can never
 * climb past the module count toward the display chrome's z range.
 */
export function appendOnTop(
  modules: ModuleInstance[],
  mod: Omit<ModuleInstance, 'zIndex'>,
): ModuleInstance[] {
  return [
    ...assignZ(modules, stackOrder(modules)),
    { ...mod, zIndex: modules.length + 1 },
  ];
}

/**
 * One module from a display of one shape, placed on a display of another:
 * position and size stretched by each axis, then held inside the canvas.
 * Stretching by axis (rather than by one factor) keeps a full-screen module
 * full-screen and a module on the right edge on the right edge. A display of
 * the same size hands the module back as it is.
 *
 * Shared by layout import and "Copy screens from": a screen drawn for a
 * portrait wall and copied as is onto a landscape one left half its modules
 * below the bottom edge, where they could not be seen, clicked or resized.
 */
export function fitModuleToDisplay(
  m: ModuleInstance,
  from: { width: number; height: number },
  to: { width: number; height: number },
): ModuleInstance {
  if (from.width === to.width && from.height === to.height) return m;
  if (!(from.width > 0 && from.height > 0)) return m;
  const scaleX = to.width / from.width;
  const scaleY = to.height / from.height;

  let w = Math.max(MIN_SIZE, Math.round(m.size.w * scaleX));
  let h = Math.max(MIN_SIZE, Math.round(m.size.h * scaleY));
  const x = Math.round(m.position.x * scaleX);
  const y = Math.round(m.position.y * scaleY);
  // A dock's tiles stop shrinking at a finger's size, and a box thinner than
  // they need cuts the tops off its icons.
  if (m.type === 'display-control' && m.config.layout === 'dock') {
    w = Math.max(w, Math.min(m.size.w, DOCK_MIN_PX));
    h = Math.max(h, Math.min(m.size.h, DOCK_MIN_PX));
  }

  // Clamp size to display bounds
  w = Math.min(w, to.width);
  h = Math.min(h, to.height);
  // The module stays fully on-canvas.
  const fitted = { ...m, position: clampToCanvas({ x, y }, { w, h }, to), size: { w, h } };
  // The screen dots are drawn over everything and are the same size on every
  // display, so a dock that stood above them on a tall one can shrink to right
  // under them on a wide one, where they take the taps meant for its buttons.
  if (m.type === 'display-control' && !underScreenDots(m, from) && underScreenDots(fitted, to)) {
    fitted.position.y = Math.max(0, to.height - SCREEN_DOTS_STRIP_PX - h);
  }
  return fitted;
}

/** The thinnest box a Display Control dock draws whole in: its smallest tiles and what is around them (`dockMetrics`). */
const DOCK_MIN_PX = 72;

/** How far up from the bottom edge the screen dots reach. */
const SCREEN_DOTS_STRIP_PX = PAGINATION_BOTTOM_PX + PAGINATION_HIT_PX;

/** Whether the screen dots, in the middle of the bottom edge, lie over the middle of a module's height. */
function underScreenDots(m: ModuleInstance, display: { width: number; height: number }): boolean {
  const reach = PAGINATION_PROGRESS_W_PX / 2;
  return m.position.y + m.size.h / 2 > display.height - SCREEN_DOTS_STRIP_PX
    && m.position.x < display.width / 2 + reach
    && m.position.x + m.size.w > display.width / 2 - reach;
}

/**
 * Uniformly scale every module's position and size so the entire layout
 * fits within `newWidth × newHeight`.  Uses `min(scaleX, scaleY)` so
 * relative proportions are preserved.  Results are snapped to the grid
 * and clamped to stay fully on-canvas.
 */
export function scaleModulesToFit(
  screens: Screen[],
  oldWidth: number,
  oldHeight: number,
  newWidth: number,
  newHeight: number,
): Screen[] {
  const scale = Math.min(newWidth / oldWidth, newHeight / oldHeight);

  return screens.map((screen) => ({
    ...screen,
    modules: screen.modules.map((m) => {
      if (getModuleDefinition(m.type)?.fillsCanvas) return fillCanvas(m, { width: newWidth, height: newHeight });
      let w = snapToGrid(Math.max(MIN_SIZE, Math.round(m.size.w * scale)));
      let h = snapToGrid(Math.max(MIN_SIZE, Math.round(m.size.h * scale)));
      const x = snapToGrid(Math.round(m.position.x * scale));
      const y = snapToGrid(Math.round(m.position.y * scale));

      // Clamp size to display bounds (at least one grid cell)
      w = Math.min(w, newWidth);
      h = Math.min(h, newHeight);

      // Ensure w and h are at least MIN_SIZE after clamping, snapped to grid
      if (w < MIN_SIZE) w = Math.min(Math.ceil(MIN_SIZE / GRID_SIZE) * GRID_SIZE, newWidth);
      if (h < MIN_SIZE) h = Math.min(Math.ceil(MIN_SIZE / GRID_SIZE) * GRID_SIZE, newHeight);

      // The module stays fully on-canvas.
      const position = clampToCanvas({ x, y }, { w, h }, { width: newWidth, height: newHeight });
      return { ...m, position, size: { w, h } };
    }),
  }));
}

/** Whether two modules' rectangles overlap (touching edges don't count). */
export function modulesOverlap(a: ModuleInstance, b: ModuleInstance): boolean {
  return (
    a.position.x < b.position.x + b.size.w &&
    b.position.x < a.position.x + a.size.w &&
    a.position.y < b.position.y + b.size.h &&
    b.position.y < a.position.y + a.size.h
  );
}

/**
 * A position held inside the canvas for a box of `size`: never off the right
 * or bottom edge, and never left of or above the origin (which wins when the
 * box is bigger than the canvas).
 */
export function clampToCanvas(
  position: { x: number; y: number },
  size: { w: number; h: number },
  dims: { width: number; height: number },
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(dims.width - size.w, position.x)),
    y: Math.max(0, Math.min(dims.height - size.h, position.y)),
  };
}
