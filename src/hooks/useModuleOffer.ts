'use client';

import { useSyncExternalStore } from 'react';
import { sourceOffered, type ModuleManifest } from '@/lib/module-manifest';
import { getModuleOffer, subscribeModuleOffer } from '@/lib/module-offer-store';
import type { ModuleSourceId } from '@/lib/module-sources';

/** What this hub offers (`module-offer-store.ts`), for a component that must draw again when it changes. */
export function useModuleOffer(): ModuleManifest | null {
  return useSyncExternalStore(subscribeModuleOffer, getModuleOffer, getModuleOffer);
}

/** Whether an outside service is offered, for a component. */
export function useSourceOffered(id: ModuleSourceId): boolean {
  return sourceOffered(useModuleOffer(), id);
}
