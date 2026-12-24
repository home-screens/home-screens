import { create } from 'zustand';
import { useEditorStore } from '@/stores/editor-store';

export interface EditUndoToast {
  message: string;
  /** The undo history right after the edit; Undo is only this edit's undo while the history is still this one. */
  history: readonly unknown[];
  testId?: string;
}

interface EditUndoToastState {
  toast: EditUndoToast | null;
  /** Say what a one-press edit just did, with Undo. Call it right after the edit. */
  show: (message: string, testId?: string) => void;
  clear: () => void;
}

/**
 * The "done, Undo" message after an edit that changes many things in one
 * press (a look copied to every module, a background given to every screen),
 * where the change may be on screens nobody is looking at.
 */
export const useEditUndoToastStore = create<EditUndoToastState>((set) => ({
  toast: null,
  show: (message, testId) => set({ toast: { message, testId, history: useEditorStore.getState()._past } }),
  clear: () => set({ toast: null }),
}));
