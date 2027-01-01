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
    // Which modules and services this hub offers, read once and before
    // anything that could call one. A file from whoever runs the hub that
    // cannot be read stops the start here.
    const { startModuleManifest } = await import('./lib/module-manifest-file');
    startModuleManifest();
    const { installClientIpStamping } = await import('./lib/server-ip-patch');
    installClientIpStamping();
    // And told to stop, the hub goes at once, not when the last browser lets go.
    const { installQuickStop } = await import('./lib/quick-stop');
    installQuickStop();
    // Requests from outside the home come in through a door of their own,
    // when the household has switched that on.
    if (process.env.HS_REMOTE_DOOR === '1') {
      const { startRemoteDoor, RemoteDoorPortClash } = await import('./lib/remote-door');
      await startRemoteDoor().catch((error: unknown) => {
        // Closed is the safe way to fail, but it must not be a silent one.
        console.error('[remote-door] The remote door could not start. Nothing from outside this home can come in.', error);
        // Sharing the hub's port is the one failure that is not closed: a
        // tunnel pointed at that number reaches the hub as if from home.
        if (error instanceof RemoteDoorPortClash) process.exit(1);
      });
    }
    // A grown-up may have said yes to offering remote access on this hub
    // (the link a family is sent). That counts from here on, as the setting does.
    const { takeUpKeptOffer } = await import('./lib/remote-access-kept-offer');
    await takeUpKeptOffer();
    // A hub that was waiting on the website when it restarted goes back to
    // waiting, whether or not anybody opens the Settings page again.
    const { remoteAccessOffered } = await import('./lib/remote-access-offer');
    if (remoteAccessOffered()) {
      const { remoteAccess } = await import('./lib/remote-access-runtime');
      await remoteAccess().resume().catch(() => {});
      const { startPhoneSignInCheck } = await import('./lib/phone-sign-in-check');
      startPhoneSignInCheck();
    }
    // Clear temp files from a write that died mid-flight (a full card, a
    // power cut). Nothing else ever removes them.
    const { sweepStaleTempFiles } = await import('./lib/json-store');
    await sweepStaleTempFiles().catch(() => {});
    // Saved notes: clear files a crash left unnamed, and once, on the first
    // start after the update, keep the drawings already on the board. Best
    // effort, and never in the way of the boot.
    const { backfillSavedDrawings, sweepSavedNoteFiles } = await import('./lib/saved-notes-data');
    await sweepSavedNoteFiles().catch(() => {});
    const { sweepAllPluginImages } = await import('./lib/plugin-storage');
    await sweepAllPluginImages().catch(() => {});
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
    // Notice when a timer runs out, for the phones that want to know. Reading
    // the saved one through its own store is what sets the watch.
    const [{ startTimerEndWatch }, { updateSessionAtomic }] = await Promise.all([import('./lib/timer-end-watch'), import('./lib/timer-data')]);
    startTimerEndWatch();
    await updateSessionAtomic((saved) => saved).catch(() => {});
    // And when something on the phones' widgets changes.
    const { startPhoneWidgets } = await import('./lib/phone-widgets');
    startPhoneWidgets();
    // And the clock for the daily summary and the event reminders.
    const { startPhoneSchedule } = await import('./lib/phone-schedule-watch');
    startPhoneSchedule();
    // Installs updates at the owner's chosen time when that is switched on.
    // Does nothing outside a production server or with HS_DISABLE_AUTO_UPDATE=1.
    const { startAutoUpdateScheduler } = await import('./lib/auto-update-scheduler');
    startAutoUpdateScheduler();
    // Looks once a week whether the Raspberry Pi has updates waiting. Installs nothing.
    const { startSystemUpdateChecks } = await import('./lib/system-update');
    startSystemUpdateChecks();
    // Saves backups by themselves when that is switched on. Does nothing
    // outside a production server or with HS_DISABLE_AUTO_BACKUP=1.
    const { startAutoBackupScheduler } = await import('./lib/auto-backup-scheduler');
    startAutoBackupScheduler();
  }
}
