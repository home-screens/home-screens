import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter, once } from 'node:events';
import http from 'node:http';
import net, { type AddressInfo, type Socket } from 'node:net';
import { STOPPING_MS, closeConnectionsOnStop } from '../quick-stop';

const open: Socket[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const socket of open.splice(0)) socket.destroy();
});

/** A server that answers `/` at once and never finishes `/slow`, and the signals it listens to. */
async function serve() {
  const signals = new EventEmitter();
  const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.write('a');
    if (req.url !== '/slow') res.end();
  });
  closeConnectionsOnStop(server as never, signals);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;

  const connect = async () => {
    const accepted = once(server, 'connection');
    const socket = net.connect(port, '127.0.0.1');
    socket.on('error', () => {});
    open.push(socket);
    await accepted;
    return socket;
  };
  const ask = async (socket: Socket, path: string) => {
    socket.write(`GET ${path} HTTP/1.1\r\nHost: hub\r\n\r\n`);
    await once(socket, 'data');
  };
  /** What Next does: it closes the server, and goes on when the last connection is gone. */
  const stop = (signal: 'SIGTERM' | 'SIGINT' = 'SIGTERM') => {
    const stopped = once(server, 'close');
    signals.emit(signal);
    server.close();
    return stopped;
  };
  return { connect, ask, stop };
}

describe('closeConnectionsOnStop', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('does not wait for a connection nobody used (%s)', async (signal) => {
    const { connect, stop } = await serve();
    const socket = await connect();
    const gone = once(socket, 'close');
    await stop(signal);
    await gone;
  });

  it('stops with idle and unused connections side by side', async () => {
    const { connect, ask, stop } = await serve();
    await ask(await connect(), '/');
    await connect();
    await stop();
  });

  it('lets an answer that is under way go on for a moment, and no longer', async () => {
    const { connect, ask, stop } = await serve();
    const socket = await connect();
    await ask(socket, '/slow');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let stopped = false;
    const end = stop().then(() => { stopped = true; });
    await vi.advanceTimersByTimeAsync(STOPPING_MS - 1);
    expect(stopped).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await end;
  });
});
