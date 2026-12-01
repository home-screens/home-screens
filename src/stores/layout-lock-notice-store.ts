import { create } from 'zustand';
import type { LayoutLock } from '@/lib/layout-lock';

export interface LayoutLockNotice {
  lock: LayoutLock;
  screenId: string;
  /** The locked module, for a `module` lock. */
  moduleId?: string;
  /** Changes on every raise, so a second try restarts the toast's timer. */
  seq: number;
}

interface LayoutLockNoticeState {
  notice: LayoutLockNotice | null;
  /** A move, resize, delete or add was refused because of a lock. */
  raise: (notice: Omit<LayoutLockNotice, 'seq'>) => void;
  clear: () => void;
}

/**
 * The "this is locked" message the editor shows when a lock refuses
 * something. The store actions that refuse raise it themselves, so every way
 * of trying (a drag, an arrow key, the Delete key, the palette) says the same
 * thing without each caller remembering to.
 */
export const useLayoutLockNoticeStore = create<LayoutLockNoticeState>((set, get) => ({
  notice: null,
  raise: (notice) => set({ notice: { ...notice, seq: (get().notice?.seq ?? 0) + 1 } }),
  clear: () => set({ notice: null }),
}));
