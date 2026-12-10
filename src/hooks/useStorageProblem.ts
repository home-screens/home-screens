'use client';

import { useState } from 'react';
import { usePolledFetch } from '@/hooks/usePolledFetch';
import type { TranslateFn } from '@/i18n/types';
import type { InstallType } from '@/lib/host-capabilities';
import type { StorageProblem } from '@/lib/storage-health';

/** How often an open editor or phone asks whether the hub can still save. */
const POLL_MS = 60_000;

export interface StorageProblemState {
  problem: StorageProblem;
  install: InstallType;
}

/**
 * Whether the hub says it cannot save, from `/api/health`. Null while it can,
 * and while the hub has not answered: a hub out of reach has its own notice.
 */
export function useStorageProblem(): StorageProblemState | null {
  const [found, setFound] = useState<StorageProblemState | null>(null);
  usePolledFetch(
    async (isMounted) => {
      try {
        const res = await fetch('/api/health', { cache: 'no-store' });
        if (!res.ok) return;
        const body = await res.json() as { storage?: string; install?: string };
        if (!isMounted()) return;
        setFound(body.storage === 'cannot-write' || body.storage === 'full'
          ? { problem: body.storage, install: body.install === 'docker' ? 'docker' : 'device' }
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
  const fix = install === 'docker' ? tCore('storageProblem.dockerFix') : tCore('storageProblem.deviceFix');
  return `${tCore('refusals.storage.cannotWrite')} ${fix}`;
}
