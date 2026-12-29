import {
  findMainDisplay,
  isMainDisplay,
} from '@/lib/display-filter';
import {
  getActiveScreens,
  buildBootstrapMain,
  buildNewDisplay,
  resizeFullScreenModules,
  takesOverHome,
} from '@/lib/editor-multi-display';
import { backToOneWall, canGoBackToOneWall } from '@/lib/one-wall-home';
import { COALESCE_KEYS } from '@/stores/editor-save';
import type { DisplayActions, EditorGet, MutateConfig } from './types';

/** Display-node CRUD, including the multi-display bootstrap paths. */
export function createDisplaySlice(
  get: EditorGet,
  mutateConfig: MutateConfig,
): DisplayActions {
  return {
    addDisplay: (display, mainName) => {
      // The home's own wall becomes the display `main` when the first display
      // is added, and goes on showing what it showed: made beside a first
      // display of any other name, or the added display itself when that one
      // is called `main` (there can only be one). Such a `main` takes the
      // home's size too, whatever size it was added with: the home's screens
      // are laid out for it.
      //
      // Profiles are per-display in multi-display mode; we deep-clone the
      // shared pool only onto that main, and every other display starts with
      // an empty profile list alongside its empty screens list.
      mutateConfig((config) => {
        const existingDisplays = config.displays ?? [];
        // A second display under a name that is taken would be refused on save.
        if (existingDisplays.some((d) => d.id === display.id)) return {};

        const nextDisplays = [...existingDisplays];
        if (takesOverHome(config, display.id)) {
          nextDisplays.push(buildBootstrapMain(config, display.name));
        } else {
          if (existingDisplays.length === 0) nextDisplays.push(buildBootstrapMain(config, mainName));
          nextDisplays.push(buildNewDisplay(display));
        }

        // Keep the editor focused on "main" so the user's existing screens stay
        // visible until they explicitly switch to the newly-added display.
        let newSelectedId = get().selectedDisplayId;
        if (newSelectedId === null && nextDisplays.length > 0) {
          newSelectedId = findMainDisplay(nextDisplays)!.id;
        }

        return {
          config: { ...config, displays: nextDisplays },
          selectedDisplayId: newSelectedId,
        };
      });
    },

    updateDisplay: (id, updates) => {
      mutateConfig((config) => ({
        config: resizeFullScreenModules(config, {
          ...config,
          displays: (config.displays ?? []).map((d) =>
            d.id === id ? { ...d, ...updates } : d,
          ),
        }),
      }), { coalesce: COALESCE_KEYS.updateDisplay(id) });
    },

    removeDisplay: (id) => {
      // The hub Pi's `main` display is the source of the original
      // single-display layout (auto-created from `config.screens` on first
      // multi-display bootstrap). Removing it would orphan those screens
      // and reset the hub kiosk to an unadopted state, so we hard-block it
      // at the store layer rather than relying on every UI surface to hide
      // its delete affordance. UIs are still free to hide the trash button
      // for clarity, but this guard means a stray call (tests, scripts,
      // future surfaces) can't accidentally delete main.
      if (isMainDisplay(id)) return;
      const { selectedDisplayId, selectedScreenId } = get();
      mutateConfig((config) => {
        // Collapse an empty result back to undefined so a single-display
        // config (where `displays` never existed) does not get promoted to an
        // empty-array "multi-display mode with no displays" state.
        const filtered = (config.displays ?? []).filter((d) => d.id !== id);
        const nextDisplays = filtered.length > 0 ? filtered : undefined;

        // If the currently-selected display is being removed, point the editor
        // back at "main" (or the first remaining display, or null for single-display).
        let nextSelected = selectedDisplayId;
        if (selectedDisplayId === id) {
          nextSelected = findMainDisplay(nextDisplays)?.id ?? null;
        }

        // Re-resolve selectedScreenId against the new active display: the
        // previously-selected screen was owned by the removed display and is
        // not reachable anywhere else, so we'd otherwise leave the editor
        // pointing at a ghost ID until the user manually clicks a tab.
        let nextSelectedScreenId = selectedScreenId;
        if (nextSelected !== selectedDisplayId) {
          const nextConfig = { ...config, displays: nextDisplays };
          const nextActiveScreens = getActiveScreens(nextConfig, nextSelected);
          nextSelectedScreenId = nextActiveScreens[0]?.id ?? null;
        }

        return {
          config: { ...config, displays: nextDisplays },
          selectedDisplayId: nextSelected,
          selectedScreenId: nextSelectedScreenId,
          selectedModuleId: nextSelected !== selectedDisplayId ? null : get().selectedModuleId,
        };
      });
    },

    goBackToOneWall: () => {
      const { selectedScreenId } = get();
      mutateConfig((config) => {
        if (!canGoBackToOneWall(config.displays)) return {};
        const next = backToOneWall(config);
        // The screens keep their ids, so the one being edited stays open.
        const stillThere = next.screens.some((s) => s.id === selectedScreenId);
        return {
          config: next,
          selectedDisplayId: null,
          selectedScreenId: stillThere ? selectedScreenId : next.screens[0]?.id ?? null,
          ...(stillThere ? {} : { selectedModuleId: null }),
        };
      });
    },
  };
}
