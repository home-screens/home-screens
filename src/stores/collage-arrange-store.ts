import { create } from 'zustand';

interface CollageArrangeState {
  /** The photo collage whose pictures are being arranged on the canvas, or null. */
  moduleId: string | null;
  /** The place being worked on, or null when none is chosen. */
  slot: number | null;
  start: (moduleId: string) => void;
  pick: (slot: number | null) => void;
  stop: () => void;
}

/**
 * Which photo collage, if any, is having its pictures arranged on the
 * editor's canvas, and which picture is chosen. Not part of the config and
 * never saved: it is only what the canvas and the settings panel are doing
 * right now. It counts only while its module is the selected one.
 */
export const useCollageArrangeStore = create<CollageArrangeState>((set) => ({
  moduleId: null,
  slot: null,
  start: (moduleId) => set({ moduleId, slot: null }),
  pick: (slot) => set((was) => (was.slot === slot ? was : { slot })),
  stop: () => set({ moduleId: null, slot: null }),
}));

/** True while this module is the collage being arranged. */
export function useArrangingCollage(moduleId: string, selectedModuleId: string | null): boolean {
  return useCollageArrangeStore((state) => state.moduleId === moduleId) && selectedModuleId === moduleId;
}
