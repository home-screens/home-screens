/**
 * Next.js instrumentation hook: runs once when the server boots.
 * Installs the client-IP stamping patch so security decisions
 * (IP allowlist, IP-restrict gate, login rate limiting) see the real
 * TCP peer address instead of spoofable proxy headers.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // A container has no system journal, so the app keeps its own recent
    // output for the downloaded report. First, to catch the boot too.
    const { getInstallType } = await import('./lib/host-capabilities');
    if (getInstallType() === 'docker') {
      const { startServerLogTail } = await import('./lib/server-log-tail');
      startServerLogTail();
    }
    const { pinDataRoot } = await import('./lib/data-transaction');
    pinDataRoot();
    const { installClientIpStamping } = await import('./lib/server-ip-patch');
    installClientIpStamping();
    // Clear temp files from a write that died mid-flight (a full card, a
    // power cut). Nothing else ever removes them.
    const { sweepStaleTempFiles } = await import('./lib/json-store');
    await sweepStaleTempFiles().catch(() => {});
    // Saved notes: clear files a crash left unnamed, and once, on the first
    // start after the update, keep the drawings already on the board. Best
    // effort, and never in the way of the boot.
    const { backfillSavedDrawings, sweepSavedNoteFiles } = await import('./lib/saved-notes-data');
    await sweepSavedNoteFiles().catch(() => {});
    await backfillSavedDrawings().catch(() => {});
    // Find out now whether anything can be saved, so the editor and phone
    // can say so before the first save fails.
    const { checkStorage, checkDataIsKept } = await import('./lib/storage-health');
    await checkStorage().catch(() => {});
    await checkDataIsKept().catch(() => {});
    // On a hub that already has a password, the first boot of a version
    // with walls is when the 30 days for existing walls to move over begin.
    const [{ isAuthEnabled }, { initWalls }] = await Promise.all([import('./lib/auth'), import('./lib/display-walls')]);
    await isAuthEnabled().then(initWalls).catch(() => {});
    // Installs updates at the owner's chosen time when that is switched on.
    // Does nothing outside a production server or with HS_DISABLE_AUTO_UPDATE=1.
    const { startAutoUpdateScheduler } = await import('./lib/auto-update-scheduler');
    startAutoUpdateScheduler();
    // Saves backups by themselves when that is switched on. Does nothing
    // outside a production server or with HS_DISABLE_AUTO_BACKUP=1.
    const { startAutoBackupScheduler } = await import('./lib/auto-backup-scheduler');
    startAutoBackupScheduler();
  }
}
