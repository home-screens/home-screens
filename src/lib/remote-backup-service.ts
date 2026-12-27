/**
 * The hub's side of keeping backups away from home: telling the service a
 * locked backup is coming, sending it in pieces, and listing, fetching and
 * deleting what the family's account holds.
 *
 * Everything that leaves here is already locked (`backup-seal.ts`); the
 * service is told a size, a time, the hub's version and whether pictures are
 * inside, and nothing else. Every answer is checked before it is believed,
 * and nothing here logs. How much of an answer is read at all is the fetch's
 * to hold to (`remote-service-fetch.ts`). The hub key leaves only as a bearer token.
 *
 * No imports, and the fetch is handed in, so tests stand a made-up service
 * behind it and the real one adds its own deadlines.
 */

export interface BackupFetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string | Uint8Array;
  /** How long this request may take. A piece and a download get far longer than a question. */
  slow?: boolean;
}

export type BackupFetch = (url: string, init: BackupFetchInit) => Promise<Response>;

/** The service could not be asked, or answered something that is not an answer. */
interface Unreachable {
  ok: false;
  reason: 'unreachable';
}

/** The service answered no. `code` is its own name for why (`backup.noRoom`, `backup.plusNeeded`). */
interface Refused {
  ok: false;
  reason: 'refused';
  status: number;
  code: string;
}

export type BackupServiceFailure = Unreachable | Refused;

export interface BackupStarted {
  ok: true;
  id: string;
  /** The size of every piece but the last. */
  partBytes: number;
  parts: number;
}

export interface AwayBackup {
  id: string;
  /** What the hub that made it was called then. */
  label: string;
  size: number;
  pictures: boolean;
  /** When it was made, in milliseconds. */
  madeAt: number;
  /** This hub sent it, so this hub may delete it. */
  mine: boolean;
}

export interface AwayBackupList {
  ok: true;
  /** Bytes the account's whole backups take, and the most it may keep. */
  used: number;
  limit: number;
  /** Set when the subscription has ended: when the backups are removed, in milliseconds. */
  keptUntil: number | null;
  /** Newest first. */
  backups: AwayBackup[];
}

export interface BackupStart {
  size: number;
  pictures: boolean;
  hubVersion: string;
  madeAt: number;
  /** Days between scheduled backups, so the service can write to the family when they stop. Null when there is no schedule; left out when not known. */
  everyDays?: number | null;
}

export interface RemoteBackupService {
  start(hubKey: string, backup: BackupStart): Promise<BackupStarted | BackupServiceFailure>;
  /** Piece `n`, from 1. Safe to send again. */
  putPart(hubKey: string, id: string, n: number, bytes: Uint8Array): Promise<{ ok: true } | BackupServiceFailure>;
  /** Joins the pieces. Safe to ask again. */
  complete(hubKey: string, id: string): Promise<{ ok: true } | BackupServiceFailure>;
  list(hubKey: string): Promise<AwayBackupList | BackupServiceFailure>;
  /** The locked file, as it was sent. */
  open(hubKey: string, id: string): Promise<{ ok: true; size: number; body: ReadableStream<Uint8Array> } | BackupServiceFailure>;
  /** The first `bytes` of the locked file, enough to try a password on before fetching the rest. */
  openStart(hubKey: string, id: string, bytes: number): Promise<{ ok: true; start: Uint8Array } | BackupServiceFailure>;
  remove(hubKey: string, id: string): Promise<{ ok: true } | BackupServiceFailure>;
}

const UNREACHABLE: Unreachable = { ok: false, reason: 'unreachable' };

/** An id as the service mints them: it becomes part of an address, so nothing else is let through. */
const BACKUP_ID = /^[A-Za-z0-9_-]{8,80}$/;
/** The most pieces a backup is taken in; far past what the largest allowed backup needs. */
const MAX_PARTS = 10_000;
const MIN_PART_BYTES = 1024 * 1024;
/** What the service asks for today. One piece is held in memory while it is sent, so a bigger one is refused. */
const MAX_PART_BYTES = 32 * 1024 * 1024;

export function isBackupId(value: unknown): value is string {
  return typeof value === 'string' && BACKUP_ID.test(value);
}

type Json = Record<string, unknown>;

function wholeNumber(value: unknown, min: number, max: number = Number.MAX_SAFE_INTEGER): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
}

async function readObject(res: Response): Promise<Json | null> {
  try {
    const value: unknown = await res.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** A refusal is the service speaking, `{ error: { code } }`; any other failing answer is the service not answering. */
async function failure(res: Response): Promise<BackupServiceFailure> {
  const json = await readObject(res);
  const error = json?.error;
  const code = error && typeof error === 'object' ? (error as Json).code : null;
  if (res.status >= 500 || typeof code !== 'string' || code === '') return UNREACHABLE;
  return { ok: false, reason: 'refused', status: res.status, code };
}

function oneBackup(value: unknown): AwayBackup | null {
  if (!value || typeof value !== 'object') return null;
  const { id, label, size, pictures, madeAt, mine } = value as Json;
  const bytes = wholeNumber(size, 1);
  const made = wholeNumber(madeAt, 1);
  if (!isBackupId(id) || bytes === null || made === null) return null;
  return {
    id,
    label: typeof label === 'string' ? label.slice(0, 120) : '',
    size: bytes,
    pictures: pictures === true,
    madeAt: made,
    mine: mine === true,
  };
}

export function createRemoteBackupService(baseUrl: string, fetchImpl: BackupFetch): RemoteBackupService {
  async function send(path: string, hubKey: string, init: Omit<BackupFetchInit, 'headers'> & { headers?: Record<string, string> }): Promise<Response | null> {
    try {
      return await fetchImpl(`${baseUrl}/v1/hub/backups${path}`, {
        ...init,
        headers: { Accept: 'application/json', Authorization: `Bearer ${hubKey}`, ...init.headers },
      });
    } catch {
      return null;
    }
  }

  async function ask(method: 'GET' | 'POST' | 'DELETE', path: string, hubKey: string, body?: Json): Promise<{ ok: true; json: Json } | BackupServiceFailure> {
    const res = await send(path, hubKey, {
      method,
      ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    });
    if (!res) return UNREACHABLE;
    if (!res.ok) return failure(res);
    const json = await readObject(res);
    return json ? { ok: true, json } : UNREACHABLE;
  }

  return {
    async start(hubKey, backup) {
      const answer = await ask('POST', '', hubKey, { ...backup });
      if (!answer.ok) return answer;
      const { id } = answer.json;
      const partBytes = wholeNumber(answer.json.partBytes, MIN_PART_BYTES, MAX_PART_BYTES);
      const parts = wholeNumber(answer.json.parts, 1, MAX_PARTS);
      if (!isBackupId(id) || partBytes === null || parts === null) return UNREACHABLE;
      // The pieces must add up to the file that was named, or the answer is not about this backup.
      if (parts !== Math.ceil(backup.size / partBytes)) return UNREACHABLE;
      return { ok: true, id, partBytes, parts };
    },

    async putPart(hubKey, id, n, bytes) {
      if (!isBackupId(id)) return UNREACHABLE;
      const res = await send(`/${id}/parts/${n}`, hubKey, {
        method: 'PUT',
        body: bytes,
        slow: true,
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) },
      });
      if (!res) return UNREACHABLE;
      if (!res.ok) return failure(res);
      await res.body?.cancel().catch(() => {});
      return { ok: true };
    },

    async complete(hubKey, id) {
      if (!isBackupId(id)) return UNREACHABLE;
      const answer = await ask('POST', `/${id}/complete`, hubKey);
      return answer.ok ? { ok: true } : answer;
    },

    async list(hubKey) {
      const answer = await ask('GET', '', hubKey);
      if (!answer.ok) return answer;
      const used = wholeNumber(answer.json.used, 0);
      const limit = wholeNumber(answer.json.limit, 1);
      if (used === null || limit === null || !Array.isArray(answer.json.backups)) return UNREACHABLE;
      const backups = answer.json.backups.map(oneBackup).filter((backup): backup is AwayBackup => backup !== null);
      backups.sort((a, b) => b.madeAt - a.madeAt);
      return { ok: true, used, limit, keptUntil: wholeNumber(answer.json.keptUntil, 1), backups };
    },

    async open(hubKey, id) {
      if (!isBackupId(id)) return UNREACHABLE;
      const res = await send(`/${id}`, hubKey, { method: 'GET', slow: true, headers: { Accept: 'application/octet-stream' } });
      if (!res) return UNREACHABLE;
      if (!res.ok) return failure(res);
      const size = wholeNumber(Number(res.headers.get('Content-Length')), 1);
      if (res.status !== 200 || !res.body || size === null) {
        await res.body?.cancel().catch(() => {});
        return UNREACHABLE;
      }
      return { ok: true, size, body: res.body };
    },

    async openStart(hubKey, id, bytes) {
      if (!isBackupId(id)) return UNREACHABLE;
      const res = await send(`/${id}`, hubKey, { method: 'GET', headers: { Accept: 'application/octet-stream', Range: `bytes=0-${bytes - 1}` } });
      if (!res) return UNREACHABLE;
      if (!res.ok) return failure(res);
      // A service that ignores the range would hand over the whole file: only a part is read here, and the fetch stops reading a part that is longer than was asked for.
      if (res.status !== 206 || !res.body) {
        await res.body?.cancel().catch(() => {});
        return UNREACHABLE;
      }
      try {
        const start = new Uint8Array(await res.arrayBuffer());
        return start.byteLength > 0 && start.byteLength <= bytes ? { ok: true, start } : UNREACHABLE;
      } catch {
        return UNREACHABLE;
      }
    },

    async remove(hubKey, id) {
      if (!isBackupId(id)) return UNREACHABLE;
      const answer = await ask('DELETE', `/${id}`, hubKey);
      return answer.ok ? { ok: true } : answer;
    },
  };
}
