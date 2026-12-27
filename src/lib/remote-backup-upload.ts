/**
 * Sending one backup away from home: lock it, tell the service how big the
 * locked file is, send it in the pieces the service asked for, and have them
 * joined.
 *
 * The backup is locked as it streams (`backup-seal.ts`), so nothing readable
 * ever leaves the hub and the whole file never sits in memory: one piece is
 * held at a time, which is also what lets a piece be sent again after a
 * dropped connection. The size is known before the first byte is read,
 * because locking adds an exact number of bytes.
 *
 * Nothing here touches the disk or the clock: the source, the service and
 * the wait between tries are handed in.
 */
import type { Readable } from 'stream';
import { createSealStream, sealedSize, type SealOptions, type SealSecrets } from './backup-seal';
import type { BackupServiceFailure, RemoteBackupService } from './remote-backup-service';

/** A backup as it stands on the hub, before locking. */
export interface AwaySource {
  /** How many bytes `open` will give. */
  bytes: number;
  pictures: boolean;
  /** When the backup was made, in milliseconds. */
  madeAt: number;
  open(): Readable;
  /** The file on the hub it is read from, when it is one. */
  file?: string;
}

export type AwayErrorCode =
  /** The service could not be reached, or a piece would not go after every try. */
  | 'unreachable'
  /** The account's room is full. */
  | 'no-room'
  /** The account's room is full, and deleting this hub's own older backups would not make enough: another hub's fill it. */
  | 'room-taken'
  /** No room until backups the account already gave up are finally removed there. Deleting more would not help. */
  | 'wait-for-room'
  /** Bigger than an account may ever keep. */
  | 'too-big'
  /** The subscription has ended. */
  | 'plus-needed'
  /** The service no longer knows this hub. */
  | 'not-linked'
  /** Asked too often; the next run tries again. */
  | 'busy'
  /** The service said no for a reason this hub has no words for. */
  | 'refused'
  /** No backup password is saved on the hub, so there is nothing to lock a backup with. */
  | 'no-password'
  /** The saved backup password is too short, or one lots of people use, to lock a backup that leaves the home. */
  | 'weak-password'
  /** The backup changed or could not be read while it was being sent. */
  | 'failed';

export type SendAwayOutcome =
  | { ok: true; id: string; size: number }
  | { ok: false; code: AwayErrorCode; detail?: string };

/** The hub's word for a service refusal. */
export function awayErrorFor(failure: BackupServiceFailure): { code: AwayErrorCode; detail?: string } {
  if (failure.reason === 'unreachable') return { code: 'unreachable' };
  switch (failure.code) {
    case 'backup.noRoom': return { code: 'no-room' };
    case 'backup.roomTaken': return { code: 'room-taken' };
    case 'backup.waitForRoom': return { code: 'wait-for-room' };
    case 'backup.tooBig': return { code: 'too-big' };
    case 'backup.plusNeeded': return { code: 'plus-needed' };
    case 'hub.notRecognised': return { code: 'not-linked' };
    case 'request.tooMany': return { code: 'busy' };
    // What was sent is not what was measured: the backup changed under the send.
    case 'backup.wrongPiece':
    case 'backup.unfinished': return { code: 'failed', detail: failure.code };
    default: return { code: 'refused', detail: failure.code };
  }
}

/** How many times one piece, or the joining, is tried before the run gives up. */
const AWAY_TRIES = 4;
/** The wait before each further try, in milliseconds. */
const AWAY_RETRY_WAITS_MS = [2_000, 15_000, 60_000];

export interface SendAwayOptions {
  service: RemoteBackupService;
  hubKey: string;
  source: AwaySource;
  secrets: SealSecrets;
  hubVersion: string;
  /** Days between scheduled backups, null when there is no schedule. */
  everyDays?: number | null;
  /** Waits between tries; tests hand in one that does not wait. */
  wait?: (ms: number) => Promise<void>;
  seal?: SealOptions;
}

const realWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Ask until the service answers, yes or no. Only "could not be reached" is worth asking again. */
async function withTries<T extends { ok: true }>(
  ask: () => Promise<T | BackupServiceFailure>,
  wait: (ms: number) => Promise<void>,
): Promise<T | BackupServiceFailure> {
  let answer = await ask();
  for (let again = 1; again < AWAY_TRIES && !answer.ok && answer.reason === 'unreachable'; again++) {
    await wait(AWAY_RETRY_WAITS_MS[Math.min(again - 1, AWAY_RETRY_WAITS_MS.length - 1)]);
    answer = await ask();
  }
  return answer;
}

/** How big `source` is once it is locked with `secrets`: what the service is told, and what has to fit in the account. */
export function awaySealedSize(source: Pick<AwaySource, 'bytes'>, secrets: SealSecrets, seal?: SealOptions): number {
  return sealedSize(source.bytes, { slots: secrets.recoveryCode ? 2 : 1, ...(seal?.pieceBytes ? { pieceBytes: seal.pieceBytes } : {}) });
}

/** Lock `source` and send it. Never throws: every way it can go wrong is an outcome. */
export async function sendBackupAway({ service, hubKey, source, secrets, hubVersion, everyDays, wait = realWait, seal }: SendAwayOptions): Promise<SendAwayOutcome> {
  if (source.bytes <= 0) return { ok: false, code: 'failed', detail: 'empty backup' };
  const size = awaySealedSize(source, secrets, seal);
  const started = await service.start(hubKey, { size, pictures: source.pictures, hubVersion, madeAt: source.madeAt, everyDays });
  if (!started.ok) return { ok: false, ...awayErrorFor(started) };
  const { id, partBytes, parts } = started;

  // A backup that did not arrive whole frees its room straight away. Best effort: starting the next one gives it up too.
  const giveUp = async (outcome: SendAwayOutcome & { ok: false }): Promise<SendAwayOutcome> => {
    await service.remove(hubKey, id).catch(() => {});
    return outcome;
  };

  let plain: Readable | null = null;
  try {
    const sealer = await createSealStream(secrets, seal);
    plain = source.open();
    plain.on('error', (err) => sealer.destroy(err));
    plain.pipe(sealer);

    const piece = Buffer.allocUnsafe(Math.min(partBytes, size));
    let filled = 0;
    let sent = 0;
    let total = 0;
    const sendPiece = async (): Promise<(SendAwayOutcome & { ok: false }) | null> => {
      sent += 1;
      if (sent > parts) return { ok: false, code: 'failed', detail: 'more to send than was said' };
      const bytes = piece.subarray(0, filled);
      const answer = await withTries(() => service.putPart(hubKey, id, sent, bytes), wait);
      filled = 0;
      return answer.ok ? null : { ok: false, ...awayErrorFor(answer) };
    };

    for await (const chunk of sealer as AsyncIterable<Buffer>) {
      let at = 0;
      total += chunk.length;
      while (at < chunk.length) {
        const take = Math.min(piece.length - filled, chunk.length - at);
        chunk.copy(piece, filled, at, at + take);
        filled += take;
        at += take;
        if (filled === piece.length) {
          const problem = await sendPiece();
          if (problem) return await giveUp(problem);
        }
      }
    }
    if (filled > 0) {
      const problem = await sendPiece();
      if (problem) return await giveUp(problem);
    }
    // The file on the hub is not what was measured: the service would refuse the joined file anyway.
    if (total !== size || sent !== parts) return await giveUp({ ok: false, code: 'failed', detail: 'the backup changed while it was being sent' });
  } catch (err) {
    return await giveUp({ ok: false, code: 'failed', detail: err instanceof Error ? err.message : String(err) });
  } finally {
    plain?.destroy();
  }

  const joined = await withTries(() => service.complete(hubKey, id), wait);
  if (!joined.ok) {
    const outcome = { ok: false as const, ...awayErrorFor(joined) };
    // An answer that never came may still be a yes: the pieces are left for the service to join or sweep.
    return joined.reason === 'unreachable' ? outcome : giveUp(outcome);
  }
  return { ok: true, id, size };
}

/**
 * Which of this hub's own backups to delete so only the newest `keep` stay.
 * `backups` is the account's list, newest first; only this hub's are ever
 * named, since the service lets a hub delete nothing else.
 */
export function awayBackupsPastKeep<T extends { id: string; mine: boolean }>(backups: readonly T[], keep: number): T[] {
  return backups.filter((backup) => backup.mine).slice(Math.max(1, keep));
}

/**
 * Which of this hub's own backups to delete so a new one of `size` bytes
 * fits, worked out from the account's list before anything is touched: the
 * oldest first, as few as it takes, never the newest, and never more than
 * `most`. Null when no such deleting makes the room: what is in the way is
 * another hub's, or the new backup is simply too big beside the newest, and
 * a family keeps the backups it has rather than trading them for one that
 * will not arrive. An empty list means the account's own figures already
 * show room, so deleting is not what is missing.
 */
export function awayBackupsToMakeRoom<T extends { id: string; mine: boolean; size: number }>(
  account: { used: number; limit: number; backups: readonly T[] },
  size: number,
  most: number,
): T[] | null {
  // Newest first in the list, so oldest first from its end, and the newest is left out.
  const mayGo = account.backups.filter((backup) => backup.mine).slice(1).reverse();
  const going: T[] = [];
  let used = account.used;
  while (used + size > account.limit) {
    const next = mayGo[going.length];
    if (!next || going.length >= most) return null;
    going.push(next);
    used -= next.size;
  }
  return going;
}
