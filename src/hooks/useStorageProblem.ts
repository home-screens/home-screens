'use client';

import { useState } from 'react';
import { usePolledFetch } from '@/hooks/usePolledFetch';
import { publicFetch } from '@/lib/hub-request';
import type { TranslateFn } from '@/i18n/types';
import { settingsPlaceText } from '@/lib/settings-route';
import type { InstallType } from '@/lib/host-capabilities';
import type { StorageNotice, StorageProblem } from '@/lib/storage-health';

/** How often an open editor or phone asks whether the hub can still save. */
const POLL_MS = 60_000;

export interface StorageProblemState {
  problem: StorageProblem | StorageNotice;
  install: InstallType;
}

const KNOWN: readonly string[] = ['cannot-write', 'full', 'newer-data', 'not-kept'] satisfies StorageProblemState['problem'][];

/** Nothing at all can be saved, as opposed to a warning about where the data lives. */
export function cannotSave(found: StorageProblemState | null): found is StorageProblemState {
  return found?.problem === 'cannot-write' || found?.problem === 'full';
}

/**
 * What the hub says is wrong with its storage, from `/api/health`. Null while it can,
 * and while the hub has not answered: a hub out of reach has its own notice.
 */
export function useStorageProblem(): StorageProblemState | null {
  const [found, setFound] = useState<StorageProblemState | null>(null);
  usePolledFetch(
    async (isMounted) => {
      try {
        const res = await publicFetch('/api/health', { cache: 'no-store' });
        if (!res.ok) return;
        const body = await res.json() as { storage?: string; install?: string };
        if (!isMounted()) return;
        setFound(typeof body.storage === 'string' && KNOWN.includes(body.storage)
          ? { problem: body.storage as StorageProblemState['problem'], install: body.install === 'docker' ? 'docker' : 'device' }
          : null);
      } catch {
        // Keep the last answer.
      }
    },
    [],
    { intervalMs: POLL_MS, pauseWhenHidden: true },
  );
  return found;
}

/**
 * The notice for a hub that cannot save: what is wrong, then what to do
 * about it on this kind of install. `tCore` reads the `core` dictionary.
 */
export function storageProblemText({ problem, install }: StorageProblemState, tCore: TranslateFn): string {
  if (problem === 'full') return tCore('refusals.storage.full');
  if (problem === 'not-kept') return tCore('storageProblem.notKept');
  if (problem === 'newer-data') {
    const fix = install === 'docker' ? tCore('storageProblem.newerDataDockerFix') : tCore('storageProblem.newerDataDeviceFix', { place: settingsPlaceText(tCore, 'system') });
    return `${tCore('refusals.storage.newerData')} ${fix}`;
  }
  const fix = install === 'docker' ? tCore('storageProblem.dockerFix') : tCore('storageProblem.deviceFix');
  return `${tCore('refusals.storage.cannotWrite')} ${fix}`;
}
