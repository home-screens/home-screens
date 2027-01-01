/**
 * Lets the hub stop as soon as it is told to.
 *
 * Next closes its server on SIGTERM and then waits until every connection is
 * gone, however long that takes. Node closes the ones that sit idle after a
 * request, but not one that never asked anything, and browsers open those
 * ahead of time. A single one held the hub until systemd killed it after
 * fifteen seconds, at every restart and every update.
 *
 * So the unused ones are closed at once, and what is being answered gets a
 * moment to finish. Next's own listener for the same signals ends the process.
 *
 * Next keeps its server to itself, which is why this hooks the prototype, the
 * way `server-ip-patch.ts` does. Installed once at boot by
 * `src/instrumentation.ts` (nodejs runtime only).
 */
import http from 'node:http';
import type { Socket } from 'node:net';

/**
 * How long what is under way gets to finish once the hub is told to stop.
 * Docker ends a container ten seconds after asking, and systemd ends the hub
 * after fifteen.
 */
export const STOPPING_MS = 3_000;

const INSTALLED_FLAG = Symbol.for('home-screens.quickStopInstalled');

/** What takes a connection into use. */
const USES: ReadonlySet<string | symbol> = new Set(['request', 'upgrade', 'connect']);

type EmitFn = (event: string | symbol, ...args: unknown[]) => boolean;

/**
 * Watch the connections of `target`, a server or the prototype of them all,
 * and close them when a signal says to stop.
 *
 * @internal Exported for its tests.
 */
export function closeConnectionsOnStop(target: { emit: EmitFn }, signals: Pick<NodeJS.EventEmitter, 'once'> = process): void {
  const servers = new Set<http.Server>();
  const unused = new Set<Socket>();

  const originalEmit = target.emit;
  target.emit = function (this: http.Server, event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'connection') {
      const socket = args[0] as Socket;
      if (!servers.has(this)) {
        servers.add(this);
        this.once('close', () => servers.delete(this));
      }
      unused.add(socket);
      socket.once('close', () => unused.delete(socket));
    } else if (USES.has(event)) {
      unused.delete((args[0] as http.IncomingMessage).socket);
    }
    return originalEmit.call(this, event, ...args);
  };

  const stop = () => {
    for (const socket of unused) socket.destroy();
    setTimeout(() => {
      for (const server of servers) server.closeAllConnections();
    }, STOPPING_MS).unref();
  };
  signals.once('SIGTERM', stop);
  signals.once('SIGINT', stop);
}

/** Idempotent: the flag lives on globalThis so dev-mode module reloads don't double-wrap. */
export function installQuickStop(): void {
  const g = globalThis as { [INSTALLED_FLAG]?: boolean };
  if (g[INSTALLED_FLAG]) return;
  g[INSTALLED_FLAG] = true;
  closeConnectionsOnStop(http.Server.prototype as unknown as { emit: EmitFn });
}
