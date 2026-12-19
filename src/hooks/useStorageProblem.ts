'use client';

import { useEffect, useState } from 'react';
import { usePolledFetch } from '@/hooks/usePolledFetch';
import { publicFetch, STORAGE_REFUSED_EVENT, STORAGE_REFUSED_STATUS } from '@/lib/hub-request';
import { RefusalError } from '@/lib/refusal';
import type { TranslateFn } from '@/i18n/types';
import { settingsPlaceText } from '@/lib/settings-route';
import type { InstallType } from '@/lib/host-capabilities';
import type { PasswordFileProblem, StorageNotice, StorageProblem } from '@/lib/storage-health';
import { DOCKER_RESET_COMMAND_AS_ROOT, RESET_COMMAND_AS_ROOT } from '@/lib/password-reset';
import { UPDATE_NEEDS_MB } from '@/lib/upgrade-failure';

/** How often an open editor or phone asks whether the hub can still save. */
const POLL_MS = 60_000;

export interface StorageProblemState {
  problem: StorageProblem | PasswordFileProblem | StorageNotice;
  install: InstallType;
}

const KNOWN: readonly string[] = ['cannot-write', 'full', 'password-unreadable', 'newer-data', 'not-kept', 'low-space'] satisfies StorageProblemState['problem'][];

/** Nothing at all can be saved, as opposed to a warning about where the data lives. */
export function cannotSave(found: StorageProblemState | null): found is StorageProblemState {
  return found?.problem === 'cannot-write' || found?.problem === 'full';
}

/**
 * What the hub reports explains a page that would not load: nothing can be
 * saved, or the password file cannot be opened, which every signed-in read
 * and the wall's own check go through. A backup would not help with either.
 */
export function explainsLoadFailure(found: StorageProblemState | null): found is StorageProblemState {
  return found?.problem === 'cannot-write' || found?.problem === 'full' || found?.problem === 'password-unreadable';
}

/** A write the hub refused because it cannot save anything right now (`cannotSave` as a refusal). */
export function isCannotSaveRefusal(source: unknown): boolean {
  return source instanceof RefusalError && source.status === STORAGE_REFUSED_STATUS;
}

/**
 * After a refused write: ask again then, and from then on a minute apart.
 * The default burst (once a second) is for watching a display act on a command.
 */
const AFTER_REFUSAL = { intervalMs: POLL_MS, durationMs: POLL_MS };

/**
 * One look at `/api/health`: what is wrong with the hub's storage, null when
 * nothing is, undefined when the hub did not answer.
 */
export async function fetchStorageProblem(): Promise<StorageProblemState | null | undefined> {
  try {
    const res = await publicFetch('/api/health', { cache: 'no-store' });
    if (!res.ok) return undefined;
    const body = await res.json() as { storage?: string; install?: string };
    return typeof body.storage === 'string' && KNOWN.includes(body.storage)
      ? { problem: body.storage as StorageProblemState['problem'], install: body.install === 'docker' ? 'docker' : 'device' }
      : null;
  } catch {
    return undefined;
  }
}

/**
 * What the hub says is wrong with its storage, from `/api/health`. Null while it can,
 * and while the hub has not answered: a hub out of reach has its own notice.
 *
 * Asked once a minute, and at once when a request on this page is refused
 * because the hub cannot save (`STORAGE_REFUSED_EVENT`): the hub notes the
 * problem as it refuses, so the notice shows beside the refused tick or edit.
 */
export function useStorageProblem(): StorageProblemState | null {
  const [found, setFound] = useState<StorageProblemState | null>(null);
  const { nudge } = usePolledFetch(
    async (isMounted) => {
      const answer = await fetchStorageProblem();
      // No answer keeps the last one.
      if (answer === undefined || !isMounted()) return;
      setFound(answer);
    },
    [],
    { intervalMs: POLL_MS, pauseWhenHidden: true, burst: AFTER_REFUSAL },
  );
  useEffect(() => {
    window.addEventListener(STORAGE_REFUSED_EVENT, nudge);
    return () => window.removeEventListener(STORAGE_REFUSED_EVENT, nudge);
  }, [nudge]);
  return found;
}

/**
 * The notice for a hub that cannot save: what is wrong, then what to do
 * about it on this kind of install. `tCore` reads the `core` dictionary.
 */
export function storageProblemText({ problem, install }: StorageProblemState, tCore: TranslateFn): string {
  if (problem === 'full') return `${tCore('refusals.storage.full')} ${tCore('storageProblem.fullFix', { place: settingsPlaceText(tCore, 'media') })}`;
  if (problem === 'low-space') return tCore('storageProblem.lowSpace', { need: UPDATE_NEEDS_MB, place: settingsPlaceText(tCore, 'media') });
  if (problem === 'not-kept') return tCore('storageProblem.notKept');
  if (problem === 'newer-data') {
    const fix = install === 'docker' ? tCore('storageProblem.newerDataDockerFix') : tCore('storageProblem.newerDataDeviceFix', { place: settingsPlaceText(tCore, 'system') });
    return `${tCore('refusals.storage.newerData')} ${fix}`;
  }
  if (problem === 'password-unreadable') {
    const place = settingsPlaceText(tCore, 'security');
    return install === 'docker'
      ? tCore('storageProblem.passwordUnreadableDocker', { command: DOCKER_RESET_COMMAND_AS_ROOT, place })
      : tCore('storageProblem.passwordUnreadable', { command: RESET_COMMAND_AS_ROOT, place });
  }
  const fix = install === 'docker' ? tCore('storageProblem.dockerFix') : tCore('storageProblem.deviceFix');
  return `${tCore('refusals.storage.cannotWrite')} ${fix}`;
}
