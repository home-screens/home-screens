import { afterAll, beforeAll, beforeEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { NextRequest } from 'next/server';
import { standInAwayService } from '@/lib/away-backup';
import { autoBackupRoot } from '@/lib/auto-backup-files';
import { EMPTY_AUTO_BACKUP_STATE, updateAutoBackupState } from '@/lib/auto-backup-state';
import { autoBackupSecretsStore } from '@/lib/auto-backup-secrets';
import { writeConfig } from '@/lib/config';
import { getLatestSchemaVersion } from '@/lib/migrations';
import { saveHubLink } from '@/lib/remote-access-data';
import type { ScreenConfiguration } from '@/types/config';
import { STAND_IN_HUB_KEY, STAND_IN_URL, standInBackupService, type StandInBackupService } from '@/lib/__tests__/helpers/stand-in-backup-service';

/**
 * A hub that offers Home Screens Plus, linked to a stand-in service, with a
 * backup password saved: what every route test under this folder starts from.
 */

export const PASSWORD = 'correct horse battery staple';
export const BASE = 'http://localhost/api/remote-access/backups';

export async function configure(name: string, autoBackup: Record<string, unknown> = {}): Promise<void> {
  await writeConfig({
    version: getLatestSchemaVersion(),
    screens: [{ id: 's1', name, modules: [], backgroundImage: '' }],
    settings: { rotationIntervalMs: 30000, displayWidth: 1080, displayHeight: 1920, timezone: 'America/Chicago', autoBackup: { enabled: true, keep: 3, ...autoBackup } },
  } as unknown as ScreenConfiguration);
}

export const send = (url: string, method: string, body?: unknown) => new NextRequest(url, {
  method,
  ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
});

/** Sets the hub up before each test. Answers the stand-in service of the test that is running. */
export function setUpAwayHub(): () => StandInBackupService {
  let plus: StandInBackupService;
  beforeAll(() => {
    vi.stubEnv('HS_REMOTE_ACCESS', '1');
    vi.stubEnv('HS_REMOTE_SERVICE_URL', STAND_IN_URL);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    standInAwayService();
  });
  beforeEach(async () => {
    plus = standInBackupService();
    standInAwayService({ fetch: plus.fetch, wait: async () => {} });
    await fs.rm(autoBackupRoot(), { recursive: true, force: true });
    await updateAutoBackupState(() => structuredClone(EMPTY_AUTO_BACKUP_STATE));
    await autoBackupSecretsStore.write({ backupPassword: PASSWORD });
    await saveHubLink({ hubKey: STAND_IN_HUB_KEY, label: 'Kitchen', linkedAt: 1 });
    await configure('Kitchen');
  });
  return () => plus;
}
