/**
 * Backups kept away from home with Home Screens Plus, on a running hub:
 * which service, which hub key, which copy, which secrets. The rules are in
 * `remote-backup-upload.ts` and the service's answers in
 * `remote-backup-service.ts`; this file is the part that needs the disk,
 * the network and the hub's own files.
 *
 * Only a hub that offers remote access and is linked to an account has
 * anywhere to send to. A backup is locked with the backup password saved on
 * the hub and, beside it, the recovery code; without a saved password
 * nothing is sent.
 */
import { createReadStream, promises as fs } from 'fs';
import { Readable } from 'stream';
import { BadPassphraseError, MalformedEnvelopeError } from './backup-crypto';
import { composeBackupArchive, stageRestoreStream, ArchiveTooLargeError } from './backup-archive';
import { RESTORE_FREE_SPACE_MARGIN } from './backup-pictures';
import { generateRecoveryCode } from './backup-recovery-code';
import { noteForRecoveryCode, zipWithNote } from './backup-key-note';
import { checkSealedSecret, createOpenStream, SEALED_START_MAX_BYTES, type OpenSecret } from './backup-seal';
import { autoBackupPath, listAutoBackups } from './auto-backup-files';
import { describeAutoBackupName, resolveAutoBackupSettings, scheduledEveryDays } from './auto-backup-policy';
import { readAutoBackupSecrets, updateAutoBackupSecrets } from './auto-backup-secrets';
import type { AutoBackupState } from './auto-backup-state';
import { isAuthEnabled } from './auth';
import { volumeSpace } from './library-files';
import { logger } from './logger';
import { audit } from './audit';
import { readConfig } from './config';
import { linkedService } from './remote-access-link';
import { remoteAccessOffered, remoteServiceUrl } from './remote-access-offer';
import {
  createRemoteBackupService, type AwayBackup, type BackupFetch, type RemoteBackupService,
} from './remote-backup-service';
import { createRemoteService } from './remote-service';
import { askService } from './remote-service-fetch';
import {
  awayBackupsPastKeep, awayBackupToMakeRoom, awayErrorFor, sendBackupAway,
  type AwayErrorCode, type AwaySource, type SendAwayOutcome,
} from './remote-backup-upload';
import { getPackageVersion } from './version';

const log = logger('away-backup');

/** How long a question to the service may take. */
const QUESTION_TIMEOUT_MS = 15_000;
/** One piece is 32 MiB: this lets it through a slow home line and still gives up on a dead one. */
const PIECE_TIMEOUT_MS = 20 * 60_000;
/** A whole backup coming back, pictures and all. */
const DOWNLOAD_TIMEOUT_MS = 6 * 60 * 60_000;

const realFetch: BackupFetch = (url, init) => askService(
  url,
  { method: init.method, headers: init.headers, body: init.body },
  !init.slow ? QUESTION_TIMEOUT_MS : init.method === 'GET' ? DOWNLOAD_TIMEOUT_MS : PIECE_TIMEOUT_MS,
);

interface AwayAccess {
  service: RemoteBackupService;
  hubKey: string;
  serviceUrl: string;
}

interface AwayOverrides {
  fetch?: BackupFetch;
  wait?: (ms: number) => Promise<void>;
}

// Tests stand a made-up service behind the same code a real hub runs.
const overridesKey = Symbol.for('home-screens.away-backup.test.v1');
const globals = globalThis as typeof globalThis & { [overridesKey]?: AwayOverrides };

/** For tests: answer the service's requests with `fetch`, and do not wait between tries. Call with nothing to undo. */
export function standInAwayService(overrides?: AwayOverrides): void {
  if (overrides) globals[overridesKey] = overrides;
  else delete globals[overridesKey];
}

/** The service and this hub's key, or null on a hub that is not linked or does not offer remote access. */
async function awayAccess(): Promise<AwayAccess | null> {
  const linked = await linkedService();
  if (!linked) return null;
  return { ...linked, service: createRemoteBackupService(linked.serviceUrl, globals[overridesKey]?.fetch ?? realFetch) };
}

async function collect(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

/**
 * A copy on the hub as what gets locked and sent. Always a zip, so a backup
 * that comes back is put back the one way a zip is: a copy without pictures
 * is wrapped in one here, in memory, since it is only the settings.
 */
async function awaySourceForCopy(name: string): Promise<AwaySource | null> {
  const file = autoBackupPath(name);
  const info = describeAutoBackupName(name);
  if (!file || !info) return null;
  let stat;
  try {
    stat = await fs.stat(file);
  } catch {
    return null;
  }
  const madeAt = Math.round(stat.mtimeMs);
  if (info.withPictures) {
    return { bytes: stat.size, pictures: true, madeAt, file, open: () => createReadStream(file) };
  }
  const zip = await collect(composeBackupArchive(JSON.parse(await fs.readFile(file, 'utf8')), []));
  return { bytes: zip.length, pictures: false, madeAt, open: () => Readable.from([zip]) };
}

type AwayRecord = AutoBackupState['away'];

/**
 * The most old backups one run deletes to make room. A full account is one
 * backup short of room, or two when the new one has grown, so a run that
 * has deleted three and still hears "no room" is being told something this
 * hub does not understand, and stops before it costs the family more.
 */
const MAX_ROOM_REMOVALS = 3;

/**
 * Sends, making room with this hub's own oldest when the account is full.
 * `wait-for-room` is the service saying that deleting will not help: what
 * is in the way is already given up and not yet removed there. Nothing is
 * deleted for it, and the run ends.
 */
async function sendWithRoom(access: AwayAccess, send: () => Promise<SendAwayOutcome>): Promise<SendAwayOutcome> {
  let outcome = await send();
  for (let removed = 0; !outcome.ok && outcome.code === 'no-room' && removed < MAX_ROOM_REMOVALS; removed++) {
    const list = await access.service.list(access.hubKey);
    const oldest = list.ok ? awayBackupToMakeRoom(list.backups) : null;
    if (!oldest || !(await access.service.remove(access.hubKey, oldest.id)).ok) break;
    outcome = await send();
  }
  return outcome;
}

/**
 * Lock the copy `name` and send it away, then delete what this hub has there
 * past `keep`. Answers the new `away` record. Never throws.
 */
export async function sendCopyAway(name: string, keep: number, previous: AwayRecord, at: string): Promise<AwayRecord> {
  const failed = (code: AwayErrorCode, detail?: string): AwayRecord => {
    log.warn(`Could not send ${name} to Home Screens Plus (${code})${detail ? `: ${detail}` : ''}`);
    audit({ action: 'auto_backup_away', result: 'failed', code });
    // Waiting for room is not tried again within the hour: the next backup goes when its own turn comes.
    return { ...previous, lastAttemptAt: at, lastError: { code, ...(detail ? { detail } : {}) }, pendingFile: code === 'wait-for-room' ? null : name };
  };
  try {
    const access = await awayAccess();
    if (!access) return failed('not-linked');
    const { backupPassword, recoveryCode } = await readAutoBackupSecrets();
    if (!backupPassword) return failed('no-password');
    const source = await awaySourceForCopy(name);
    if (!source) return failed('failed', 'the copy is no longer on the hub');
    const hubVersion = await getPackageVersion().catch(() => '');
    // Only so the family hears about it when backups stop: not worth failing a send over.
    const everyDays = await readConfig()
      .then((config) => scheduledEveryDays(resolveAutoBackupSettings(config.settings?.autoBackup)))
      .catch(() => undefined);
    const noted = recoveryCode ? await zipWithNote(source, await noteForRecoveryCode(backupPassword, recoveryCode)) : source;
    const outcome = await sendWithRoom(access, () => sendBackupAway({
      service: access.service,
      hubKey: access.hubKey,
      source: noted,
      secrets: { password: backupPassword, ...(recoveryCode ? { recoveryCode } : {}) },
      hubVersion,
      everyDays,
      ...(globals[overridesKey]?.wait ? { wait: globals[overridesKey]!.wait } : {}),
    }));
    if (!outcome.ok) return failed(outcome.code, outcome.detail);

    audit({ action: 'auto_backup_away', result: 'ok' });
    log.info(`Sent ${name} to Home Screens Plus`);
    // Past "keep the last": only this hub's own, and a delete that did not take is tried again after the next send.
    const list = await access.service.list(access.hubKey);
    if (list.ok) {
      for (const old of awayBackupsPastKeep(list.backups, keep)) await access.service.remove(access.hubKey, old.id);
    }
    const onHub = new Set((await listAutoBackups()).map((copy) => copy.name));
    const sentFiles = [name, ...previous.sentFiles.filter((sent) => sent !== name)].filter((sent) => onHub.has(sent));
    return { lastAttemptAt: at, lastOkAt: at, lastError: null, pendingFile: null, sentFiles };
  } catch (err) {
    return failed('failed', err instanceof Error ? err.message : String(err));
  }
}

export type AwayProblem = 'not-offered' | 'not-linked' | AwayErrorCode;

export interface AwayOverview {
  /** This hub can use Home Screens Plus at all: it offers remote access and knows where the service is. */
  offered: boolean;
  linked: boolean;
  /** The account has a subscription. Null when the service could not be asked. */
  subscribed: boolean | null;
  hasBackupPassword: boolean;
  hasRecoveryCode: boolean;
  /** Each backup is being sent. */
  on: boolean;
  /** What the account keeps, or null when it could not be read. */
  kept: { used: number; limit: number; keptUntil: number | null; backups: AwayBackup[] } | null;
  /** Why `kept` is null on a linked hub. */
  problem: AwayErrorCode | null;
}

/** What `GET /api/remote-access/backups` answers. */
export interface AwayOverviewAnswer extends AwayOverview {
  /** The page is open from outside the home, where turning it on or off and the recovery code are refused. */
  fromOutside: boolean;
}

/** Everything the editor needs to draw Home Screens Plus on the backups page. Asks the service. */
export async function awayOverview(): Promise<AwayOverview> {
  const secrets = await readAutoBackupSecrets();
  const mine = { on: secrets.sendAway === true, hasBackupPassword: !!secrets.backupPassword, hasRecoveryCode: !!secrets.recoveryCode };
  const access = await awayAccess();
  if (!access) {
    return { offered: remoteAccessOffered() && remoteServiceUrl() !== null, linked: false, subscribed: null, kept: null, problem: null, ...mine };
  }
  const standingFetch = globals[overridesKey]?.fetch ?? realFetch;
  const [standing, list] = await Promise.all([
    createRemoteService(access.serviceUrl, (url, init) => standingFetch(url, init)).hubStanding(access.hubKey),
    access.service.list(access.hubKey),
  ]);
  return {
    offered: true,
    linked: true,
    subscribed: standing.ok ? standing.subscribed : null,
    kept: list.ok ? { used: list.used, limit: list.limit, keptUntil: list.keptUntil, backups: list.backups } : null,
    problem: list.ok ? null : awayErrorFor(list).code,
    ...mine,
  };
}

export type AwayReadiness =
  /** `recoveryCode` is set until sending has been switched on once: after that it is never handed out again. */
  | { ok: true; recoveryCode?: string }
  | { ok: false; problem: 'not-offered' | 'not-linked' | 'plus-needed' | 'unreachable' | 'no-editor-password' | 'no-password' };

/**
 * Switch on sending backups away: check the hub is linked to an account
 * with a subscription and has a backup password to lock them with, make the
 * recovery code if there is none yet, and from the next backup on send each
 * one. Nothing is switched on when a check fails.
 */
export async function turnOnAwayBackups(): Promise<AwayReadiness> {
  return readyAwayBackups(true);
}

/**
 * The step before: the same checks, and the recovery code to show, with
 * nothing switched on. The family says they saved the code, and only then
 * does the editor ask for `turnOnAwayBackups`.
 */
export async function prepareAwayBackups(): Promise<AwayReadiness> {
  return readyAwayBackups(false);
}

async function readyAwayBackups(switchOn: boolean): Promise<AwayReadiness> {
  if (!remoteAccessOffered() || remoteServiceUrl() === null) return { ok: false, problem: 'not-offered' };
  const access = await awayAccess();
  if (!access) return { ok: false, problem: 'not-linked' };
  const standingFetch = globals[overridesKey]?.fetch ?? realFetch;
  const standing = await createRemoteService(access.serviceUrl, (url, init) => standingFetch(url, init)).hubStanding(access.hubKey);
  if (!standing.ok) return { ok: false, problem: standing.reason === 'refused' && standing.code === 'hub.notRecognised' ? 'not-linked' : 'unreachable' };
  if (!standing.subscribed) return { ok: false, problem: 'plus-needed' };
  // The same rule as keys in a backup: with no editor password, anyone on the network could read the code out.
  if (!(await isAuthEnabled())) return { ok: false, problem: 'no-editor-password' };
  if (!(await readAutoBackupSecrets()).backupPassword) return { ok: false, problem: 'no-password' };
  let made = false;
  let shown: string | undefined;
  await updateAutoBackupSecrets((current) => {
    made = !current.recoveryCode;
    const recoveryCode = current.recoveryCode ?? generateRecoveryCode();
    // A code that came with a restore has been saved by the family before.
    shown = current.recoveryCodeKept || (!made && current.sendAway) ? undefined : recoveryCode;
    return { ...current, recoveryCode, ...(switchOn ? { sendAway: true, recoveryCodeKept: true } : {}) };
  });
  if (made) audit({ action: 'auto_backup_recovery_code', change: 'made' });
  return { ok: true, ...(shown ? { recoveryCode: shown } : {}) };
}

/** Delete one of this hub's own backups from the account. */
export async function removeAwayBackup(id: string): Promise<{ ok: true } | { ok: false; problem: AwayProblem }> {
  const access = await awayAccess();
  if (!access) return { ok: false, problem: 'not-linked' };
  const answer = await access.service.remove(access.hubKey, id);
  return answer.ok ? { ok: true } : { ok: false, problem: awayErrorFor(answer).code };
}

export type AwayFetchOutcome =
  /** The backup is unlocked and staged for `POST /api/backup` as `{ _archive: id }`. `openedWith` stays on the hub. */
  | { ok: true; id: string; openedWith: OpenSecret }
  | { ok: false; problem: AwayProblem | 'wrong-secret' | 'damaged' | 'no-room-here' | 'not-found' };

/**
 * Fetch one backup of the account, unlock it and stage it for a restore.
 * `openWith` is what to try, in order. Each is tried on the file's first bytes before the rest is fetched,
 * so a mistyped password costs a moment and not a second download, and the
 * unlocked bytes go straight to the staging folder: the locked file never
 * takes room on the hub.
 */
export async function fetchAwayBackup(id: string, openWith: readonly OpenSecret[]): Promise<AwayFetchOutcome> {
  const access = await awayAccess();
  if (!access) return { ok: false, problem: 'not-linked' };

  const start = await access.service.openStart(access.hubKey, id, SEALED_START_MAX_BYTES);
  if (!start.ok) {
    if (start.reason === 'refused' && start.code === 'backup.notFound') return { ok: false, problem: 'not-found' };
    return { ok: false, problem: awayErrorFor(start).code };
  }
  let secret: OpenSecret | null = null;
  let damaged = false;
  for (const candidate of openWith) {
    const verdict = await opens(start.start, candidate);
    if (verdict === 'yes') {
      secret = candidate;
      break;
    }
    damaged ||= verdict === 'damaged';
  }
  if (!secret) return { ok: false, problem: damaged ? 'damaged' : 'wrong-secret' };

  const whole = await access.service.open(access.hubKey, id);
  if (!whole.ok) return { ok: false, problem: whole.reason === 'refused' && whole.code === 'backup.notFound' ? 'not-found' : awayErrorFor(whole).code };
  const { freeBytes } = await volumeSpace();
  const cap = freeBytes === undefined ? Number.MAX_SAFE_INTEGER : Math.max(0, freeBytes - RESTORE_FREE_SPACE_MARGIN);
  if (whole.size > cap) {
    await whole.body.cancel().catch(() => {});
    return { ok: false, problem: 'no-room-here' };
  }
  try {
    const staged = await stageRestoreStream(
      [Readable.fromWeb(whole.body as import('stream/web').ReadableStream), createOpenStream(secret)],
      cap,
    );
    audit({ action: 'auto_backup_away_fetched' });
    return { ok: true, id: staged, openedWith: secret };
  } catch (err) {
    if (err instanceof ArchiveTooLargeError) return { ok: false, problem: 'no-room-here' };
    if (err instanceof MalformedEnvelopeError || err instanceof BadPassphraseError) return { ok: false, problem: 'damaged' };
    log.warn('A backup did not come back from Home Screens Plus:', err instanceof Error ? err.message : String(err));
    return { ok: false, problem: 'unreachable' };
  }
}

async function opens(start: Uint8Array, secret: OpenSecret): Promise<'yes' | 'no' | 'damaged'> {
  try {
    await checkSealedSecret(start, secret);
    return 'yes';
  } catch (err) {
    return err instanceof BadPassphraseError ? 'no' : 'damaged';
  }
}

/** Stop sending. What the account already keeps stays there, and so does the recovery code that opens it. */
export async function turnOffAwayBackups(): Promise<void> {
  await updateAutoBackupSecrets(({ sendAway: _off, ...rest }) => rest);
}
