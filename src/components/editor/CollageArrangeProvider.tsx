'use client';

import { useMemo } from 'react';
import type { CollageSpot, FullscreenPhotoConfig, ModuleInstance } from '@/types/config';
import { arrangedSpots, withSpotChanged } from '@/lib/collage-places';
import { collageSettings } from '@/lib/photo-collage';
import { getActiveScreens } from '@/lib/editor-multi-display';
import { useEditorStore } from '@/stores/editor-store';
import { useCollageArrangeStore } from '@/stores/collage-arrange-store';
import { CollageArrangingContext, type CollageArranging } from '@/components/modules/fullscreen-photo/collage-arranging';
import { useTranslate } from '@/i18n';

/** The places of a collage module as the wall reads them, for the editor to change. */
export function moduleCollageSpots(mod: ModuleInstance): CollageSpot[] {
  const config = mod.config as Partial<FullscreenPhotoConfig>;
  return arrangedSpots(config, collageSettings(config).count, { w: mod.size.w, h: mod.size.h });
}

/**
 * Lets the collage drawn inside take drags on its pictures while it is the
 * one being arranged: it hands the collage the chosen picture and the way to
 * save a move, a turn or a new size. Every other module, and this one the
 * rest of the time, is drawn exactly as before.
 */
export default function CollageArrangeProvider({ mod, screenId, scale, active, children }: {
  mod: ModuleInstance;
  screenId: string;
  scale: number;
  active: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslate('editor');
  const picked = useCollageArrangeStore((state) => state.slot);
  const value = useMemo<CollageArranging | null>(() => {
    if (!active) return null;
    return {
      picked,
      scale,
      spotLabel: (slot) => t('configSections.fullscreen-photo.collageSpotName', { number: slot + 1 }),
      pick: (slot) => useCollageArrangeStore.getState().pick(slot),
      change: (slot, change) => {
        // Read at the moment of the change: a drag sends many, and each builds on the last.
        const store = useEditorStore.getState();
        const screens = store.config ? getActiveScreens(store.config, store.selectedDisplayId) : [];
        const now = screens.find((screen) => screen.id === screenId)?.modules.find((module) => module.id === mod.id) ?? mod;
        store.updateModule(screenId, mod.id, {
          config: { ...now.config, collageSpots: withSpotChanged(moduleCollageSpots(now), slot, change) },
        });
      },
    };
  }, [active, picked, scale, t, screenId, mod]);
  return <CollageArrangingContext.Provider value={value}>{children}</CollageArrangingContext.Provider>;
}
