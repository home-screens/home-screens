/**
 * A made-up Home Screens Plus for tests: the backup routes a linked hub
 * calls, kept in memory and held to the same rules the real service holds a
 * hub to (a piece is exactly the size its place calls for, the joined file
 * is the size named at the start, an account has only so much room, a hub
 * deletes only its own).
 */
import type { BackupFetch, BackupFetchInit } from '../../remote-backup-service';

export const STAND_IN_URL = 'https://plus.example';
export const STAND_IN_HUB_KEY = `hsk_${'a'.repeat(32)}`;
const OTHER_HUB_KEY = `hsk_${'b'.repeat(32)}`;
const PART_BYTES = 1024 * 1024;

interface Kept {
  id: string;
  hub: string;
  size: number;
  pictures: boolean;
  madeAt: number;
  state: 'uploading' | 'ready';
  parts: Map<number, Uint8Array>;
  file: Uint8Array | null;
}

export interface StandInBackupService {
  fetch: BackupFetch;
  /** Every request, as `METHOD path`. */
  calls: string[];
  /** What the last backup said about how often they come. Undefined when it said nothing. */
  everyDays?: number | null;
  /** What the account keeps whole, newest first. */
  kept(): { id: string; size: number; madeAt: number; mine: boolean; file: Uint8Array }[];
  /** A backup another hub of the account sent. */
  keepFromAnotherHub(file: Uint8Array, madeAt: number): string;
  subscribed: boolean;
  limit: number;
  /** Say that room is on its way and deleting will not help, in place of plain "no room". */
  roomOnItsWay: boolean;
  /** Say that the room is taken by backups this hub may not delete, in place of plain "no room". */
  roomTaken: boolean;
  /** Say "no room" whatever is deleted, as a service this hub does not understand. */
  neverRoom: boolean;
  /** How many of the next piece requests fail as a dropped connection. */
  dropPieces: number;
  /** Answer nothing at all, as a service that is down. */
  down: boolean;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refuse = (status: number, code: string) => json(status, { error: { code, message: code } });

export function standInBackupService(): StandInBackupService {
  const backups = new Map<string, Kept>();
  let next = 1;
  const newId = () => `00000000-0000-4000-8000-${String(next++).padStart(12, '0')}`;

  const service: StandInBackupService = {
    calls: [],
    subscribed: true,
    limit: 64 * PART_BYTES,
    roomOnItsWay: false,
    roomTaken: false,
    neverRoom: false,
    dropPieces: 0,
    down: false,
    kept: () => [...backups.values()]
      .filter((backup) => backup.state === 'ready')
      .sort((a, b) => b.madeAt - a.madeAt)
      .map((backup) => ({ id: backup.id, size: backup.size, madeAt: backup.madeAt, mine: backup.hub === STAND_IN_HUB_KEY, file: backup.file! })),
    keepFromAnotherHub(file, madeAt) {
      const id = newId();
      backups.set(id, { id, hub: OTHER_HUB_KEY, size: file.byteLength, pictures: false, madeAt, state: 'ready', parts: new Map(), file });
      return id;
    },
    fetch: async (url: string, init: BackupFetchInit) => {
      const { pathname } = new URL(url);
      service.calls.push(`${init.method} ${pathname}`);
      if (service.down) throw new Error('connect ECONNREFUSED');
      const hub = init.headers.Authorization?.replace(/^Bearer /, '');
      if (hub !== STAND_IN_HUB_KEY) return refuse(401, 'hub.notRecognised');

      if (pathname === '/v1/hub') {
        return json(200, { subscribed: service.subscribed, address: null, next: service.subscribed ? 'chooseAddress' : 'subscribe', setUp: false, website: STAND_IN_URL });
      }
      const rest = pathname.replace(/^\/v1\/hub\/backups/, '');
      if (rest === pathname) return refuse(404, 'request.notFound');
      const used = () => [...backups.values()].reduce((sum, backup) => sum + backup.size, 0);

      if (rest === '' && init.method === 'GET') {
        return json(200, {
          used: service.kept().reduce((sum, backup) => sum + backup.size, 0),
          limit: service.limit,
          keptUntil: null,
          backups: service.kept().map(({ file: _file, ...backup }) => ({ ...backup, label: backup.mine ? 'Kitchen' : 'Old hub', pictures: false, hubVersion: '1.0.0', hubId: backup.mine ? 'h1' : 'h2' })),
        });
      }
      if (rest === '' && init.method === 'POST') {
        const said = JSON.parse(init.body as string) as { size: number; pictures: boolean; madeAt: number; everyDays?: number | null };
        service.everyDays = said.everyDays;
        if (!service.subscribed) return refuse(402, 'backup.plusNeeded');
        for (const earlier of [...backups.values()]) {
          if (earlier.hub === hub && earlier.state === 'uploading') backups.delete(earlier.id);
        }
        if (service.neverRoom) return refuse(409, 'backup.noRoom');
        if (used() + said.size > service.limit) {
          if (service.roomTaken) return refuse(409, 'backup.roomTaken');
          if (!service.roomOnItsWay) return refuse(409, 'backup.noRoom');
          return new Response(JSON.stringify({ error: { code: 'backup.waitForRoom', message: 'backup.waitForRoom' } }), { status: 409, headers: { 'Content-Type': 'application/json', 'Retry-After': '86400' } });
        }
        const id = newId();
        backups.set(id, { id, hub, size: said.size, pictures: said.pictures, madeAt: said.madeAt, state: 'uploading', parts: new Map(), file: null });
        return json(200, { id, partBytes: PART_BYTES, parts: Math.ceil(said.size / PART_BYTES) });
      }

      const part = /^\/([^/]+)\/parts\/(\d+)$/.exec(rest);
      const complete = /^\/([^/]+)\/complete$/.exec(rest);
      const one = /^\/([^/]+)$/.exec(rest);
      const backup = backups.get((part ?? complete ?? one)?.[1] ?? '');
      if (!backup) return refuse(404, 'backup.notFound');
      const count = Math.ceil(backup.size / PART_BYTES);

      if (part) {
        if (service.dropPieces > 0) {
          service.dropPieces -= 1;
          throw new Error('socket hang up');
        }
        const n = Number(part[2]);
        const bytes = init.body as Uint8Array;
        const expected = n < count ? PART_BYTES : backup.size - (n - 1) * PART_BYTES;
        if (backup.hub !== hub || backup.state !== 'uploading') return refuse(404, 'backup.notFound');
        if (n < 1 || n > count || bytes.byteLength !== expected || init.headers['Content-Length'] !== String(expected)) return refuse(400, 'backup.wrongPiece');
        // A copy: the hub reuses the buffer it sends from.
        backup.parts.set(n, Uint8Array.from(bytes));
        return json(200, { received: n });
      }
      if (complete) {
        if (backup.hub !== hub) return refuse(404, 'backup.notFound');
        if (backup.state === 'ready') return json(200, { id: backup.id, size: backup.size });
        if (backup.parts.size !== count) return refuse(409, 'backup.unfinished');
        const file = new Uint8Array(backup.size);
        let at = 0;
        for (let n = 1; n <= count; n++) {
          file.set(backup.parts.get(n)!, at);
          at += backup.parts.get(n)!.byteLength;
        }
        backup.file = file;
        backup.state = 'ready';
        backup.parts.clear();
        return json(200, { id: backup.id, size: backup.size });
      }
      if (init.method === 'DELETE') {
        if (backup.hub !== hub) return refuse(404, 'backup.notFound');
        backups.delete(backup.id);
        return json(200, { deleted: true });
      }
      if (backup.state !== 'ready' || !backup.file) return refuse(404, 'backup.notFound');
      const range = /^bytes=0-(\d+)$/.exec(init.headers.Range ?? '');
      if (range) {
        const end = Math.min(Number(range[1]), backup.size - 1);
        return new Response(backup.file.slice(0, end + 1), { status: 206, headers: { 'Content-Length': String(end + 1), 'Content-Range': `bytes 0-${end}/${backup.size}` } });
      }
      return new Response(backup.file.slice(), { status: 200, headers: { 'Content-Length': String(backup.size) } });
    },
  };
  return service;
}
