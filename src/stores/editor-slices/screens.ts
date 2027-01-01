import { isModuleOfferedHere } from '@/lib/module-offer-store';
import { uuid } from '@/lib/uuid';
import { arrayMove } from '@dnd-kit/sortable';
import type { ModuleInstance, Screen } from '@/types/config';
import { buildDefaultModule, getModuleDefinition } from '@/lib/module-registry';
import { pruneDanglingScreenRefs, screensWithScreenLinksMoved } from '@/lib/display-filter';
import { getActiveDimensions, getActiveScreens, updateScreenInConfig, withActiveScreens } from '@/lib/editor-multi-display';
import { fitModuleToDisplay } from '@/lib/module-utils';
import { DEFAULT_ROTATION_INTERVAL_MINUTES, backgroundOnEveryScreen, pickedBackground, withRotationUpdate } from '@/lib/screen-background';
import { withBackgroundEffects } from '@/lib/background-effects';
import { withReadableText } from '@/lib/screen-contrast';
import { COALESCE_KEYS } from '@/stores/editor-save';
import { syncEditorUrl } from '@/stores/editor-url';
import type { EditorGet, MutateConfig, ScreenActions } from './types';

/** Screen CRUD and ordering on the active display. */

export function createScreenSlice(
  get: EditorGet,
  mutateConfig: MutateConfig,
): ScreenActions {
  return {
    addScreen: (name) => {
      const { config, selectedDisplayId } = get();
      if (!config) return;
      const currentScreens = getActiveScreens(config, selectedDisplayId);
      const newScreen: Screen = {
        id: uuid(),
        name: name ?? `Screen ${currentScreens.length + 1}`,
        backgroundImage: '',
        modules: [],
      };
      mutateConfig((cfg) => ({
        config: withActiveScreens(
          cfg,
          selectedDisplayId,
          [...getActiveScreens(cfg, selectedDisplayId), newScreen],
        ),
        selectedScreenId: newScreen.id,
        selectedModuleId: null,
      }));
      syncEditorUrl({ screen: newScreen.id });
    },

    addScreenOpenedFrom: (fromScreenId, moduleId, twin, name) => {
      const { config, selectedDisplayId } = get();
      const def = getModuleDefinition(twin.type);
      if (!config || !def || !isModuleOfferedHere(twin.type)) return null;
      const dims = getActiveDimensions(config, selectedDisplayId);
      const twinModule: ModuleInstance = {
        id: uuid(),
        zIndex: 1,
        ...buildDefaultModule(def, twin.type, {
          dims,
          locale: config.settings?.locale,
          position: { x: 0, y: 0 },
          configOverrides: twin.config,
        }),
      };
      const newScreen: Screen = { id: uuid(), name, backgroundImage: '', modules: [twinModule], rotation: 'opened' };
      mutateConfig((cfg) => ({
        config: withActiveScreens(
          cfg,
          selectedDisplayId,
          [
            ...getActiveScreens(cfg, selectedDisplayId).map((screen) => screen.id !== fromScreenId ? screen : {
              ...screen,
              modules: screen.modules.map((m) => (m.id === moduleId ? { ...m, openButtonScreen: newScreen.id } : m)),
            }),
            newScreen,
          ],
        ),
      }));
      return newScreen.id;
    },

    addPictureScreen: (displayId, name) => {
      if (!get().config) return null;
      // Switched off: it takes no turn and nothing opens it, so the
      // screensaver is the only place it shows.
      const newScreen: Screen = {
        id: uuid(),
        name,
        enabled: false,
        backgroundImage: '',
        backgroundRotation: { intervalMinutes: DEFAULT_ROTATION_INTERVAL_MINUTES, sources: [{ kind: 'art' }] },
        modules: [],
      };
      mutateConfig((cfg) => ({
        config: withActiveScreens(cfg, displayId, [...getActiveScreens(cfg, displayId), newScreen]),
      }));
      return newScreen.id;
    },

    removeScreen: (id) => {
      const { config, selectedScreenId, selectedDisplayId } = get();
      if (!config) return;
      const activeScreens = getActiveScreens(config, selectedDisplayId);
      if (activeScreens.length <= 1) return;
      const screens = activeScreens.filter((s) => s.id !== id);

      // Apply the screen removal first, then cascade-prune any dangling
      // references. Ordering matters: the pruner scans whatever config it's
      // handed, so swapping these would overwrite the removal with the
      // stale pre-removal display list. Centralising the cascade in
      // `pruneDanglingScreenRefs` keeps the "where can a screen id live?"
      // knowledge in one place next to `validateDisplays`.
      const withRemovedScreen = withActiveScreens(config, selectedDisplayId, screens);
      const nextConfig = pruneDanglingScreenRefs(withRemovedScreen, id, selectedDisplayId);

      const newSelectedId = selectedScreenId === id ? screens[0]?.id ?? null : selectedScreenId;
      mutateConfig(() => ({
        config: nextConfig,
        selectedScreenId: newSelectedId,
        selectedModuleId: null,
      }));
      if (newSelectedId) {
        syncEditorUrl({ screen: newSelectedId });
      }
    },

    duplicateScreen: (id, copyName) => {
      const { config, selectedDisplayId } = get();
      if (!config) return;
      const src = getActiveScreens(config, selectedDisplayId).find((s) => s.id === id);
      if (!src) return;
      // Fresh ids throughout: the screen id so profiles/rules never see two
      // screens sharing one id, and module ids so per-module state keyed by
      // id (todo taps, selection) can't bleed between the two copies. A
      // module shown on every screen is drawn once for the whole display, so
      // the copy's flag comes off: two would stack on every screen.
      const cloned = structuredClone(src);
      const copy: Screen = {
        ...cloned,
        id: uuid(),
        name: copyName ?? `${src.name} copy`,
        // A card this hub does not offer stays on the screen it is on and is not copied.
        modules: cloned.modules.filter((m) => isModuleOfferedHere(m.type)).map((m) => ({ ...m, id: uuid(), showOnEveryScreen: undefined })),
      };
      mutateConfig((cfg) => {
        const screens = getActiveScreens(cfg, selectedDisplayId);
        const idx = screens.findIndex((s) => s.id === id);
        const next = [...screens];
        next.splice(idx === -1 ? screens.length : idx + 1, 0, copy);
        return {
          config: withActiveScreens(cfg, selectedDisplayId, next),
          selectedScreenId: copy.id,
          selectedModuleId: null,
        };
      });
      syncEditorUrl({ screen: copy.id });
    },

    copyScreensFromDisplay: (sourceDisplayId) => {
      const { config, selectedDisplayId } = get();
      if (!config || !selectedDisplayId || sourceDisplayId === selectedDisplayId) return;
      const source = config.displays?.find((d) => d.id === sourceDisplayId);
      if (!source || source.screens.length === 0) return;
      // Fresh ids throughout, exactly as duplicateScreen does: two displays
      // sharing a screen id would make profiles, rules and per-module state
      // (todo taps, selection) collide across displays. Modules are fitted to
      // this display's shape, as an imported layout's are.
      const from = getActiveDimensions(config, sourceDisplayId);
      const to = getActiveDimensions(config, selectedDisplayId);
      // Open and dock buttons move to the copies of their screens: every screen they
      // can open comes along, and the source display's ids are not here.
      const idMap = new Map<string, string>();
      const copies: Screen[] = screensWithScreenLinksMoved(
        structuredClone(source.screens).map((screen) => {
          const id = uuid();
          idMap.set(screen.id, id);
          return {
            ...screen,
            id,
            modules: screen.modules.filter((m) => isModuleOfferedHere(m.type)).map((m) => ({ ...fitModuleToDisplay(m, from, to), id: uuid() })),
          };
        }),
        idMap,
      );
      mutateConfig((cfg) => ({
        config: withActiveScreens(
          cfg,
          selectedDisplayId,
          [...getActiveScreens(cfg, selectedDisplayId), ...copies],
        ),
        selectedScreenId: copies[0].id,
        selectedModuleId: null,
      }));
      syncEditorUrl({ screen: copies[0].id });
    },

    reorderScreens: (fromIndex: number, toIndex: number) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => {
        const screens = getActiveScreens(config, selectedDisplayId);
        // Same guard as rules and profiles: arrayMove on a list with nothing
        // to move splices `undefined` in.
        return {
          config: screens.length < 2
            ? config
            : withActiveScreens(config, selectedDisplayId, arrayMove(screens, fromIndex, toIndex)),
        };
      });
    },

    updateScreen: (id, updates) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: updateScreenInConfig(config, selectedDisplayId, id, (s) => ({ ...s, ...updates })),
      }), { coalesce: COALESCE_KEYS.updateScreen(id) });
    },

    pickScreenBackground: (id, backgroundImage) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: updateScreenInConfig(config, selectedDisplayId, id, (s) => ({ ...s, ...pickedBackground(s, backgroundImage) })),
      }), { coalesce: COALESCE_KEYS.updateScreen(id) });
    },

    makeScreenReadable: (id) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: updateScreenInConfig(config, selectedDisplayId, id, withReadableText),
      }));
    },

    spreadScreenBackground: (id) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: withActiveScreens(config, selectedDisplayId, backgroundOnEveryScreen(getActiveScreens(config, selectedDisplayId), id).screens),
      }));
    },

    updateScreenRotation: (id, update) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: updateScreenInConfig(config, selectedDisplayId, id, (s) => ({ ...s, backgroundRotation: withRotationUpdate(s.backgroundRotation, update) })),
      }), { coalesce: COALESCE_KEYS.screenRotation(id) });
    },

    updateScreenShade: (id, updates) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: updateScreenInConfig(config, selectedDisplayId, id, (s) => ({ ...s, shade: { ...s.shade, ...updates } as Screen['shade'] })),
      }), { coalesce: COALESCE_KEYS.screenShade(id) });
    },

    updateScreenEffects: (id, updates) => {
      const { selectedDisplayId } = get();
      mutateConfig((config) => ({
        config: updateScreenInConfig(config, selectedDisplayId, id, (s) => {
          const { effects: _effects, ...rest } = s;
          const effects = withBackgroundEffects(s.effects, updates);
          return effects ? { ...rest, effects } : rest;
        }),
      }), { coalesce: COALESCE_KEYS.screenEffects(id) });
    },
  };
}
