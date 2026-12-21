import { spawn, type ChildProcess } from 'child_process';
import { createServer } from 'net';
import { existsSync } from 'fs';
import path from 'path';
import { createSandbox, removeSandbox } from './sandbox';

const REPO_ROOT = path.resolve(__dirname, '..', '..');

/** A port nothing is listening on right now. */
export function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

export interface HsServer {
  baseURL: string;
  sandboxDir: string;
  stop(): Promise<void>;
  /** Stops the hub the way a restart does and starts it again on the same data and address. */
  restart(): Promise<void>;
}

/**
 * Boot a production Next server from a fresh sandbox. Requires `npm run build`
 * to have run. `env` adds server settings a spec needs (a switch, a local
 * stand-in for an outside service).
 */
export async function launchServer(
  dataFiles: Record<string, unknown> = {},
  env: Record<string, string> = {},
): Promise<HsServer> {
  if (!existsSync(path.join(REPO_ROOT, '.next', 'BUILD_ID'))) {
    throw new Error('No production build found. Run `npm run build` before `npm run test:e2e`.');
  }
  const sandboxDir = createSandbox(dataFiles);
  const port = await getFreePort();
  // A sandbox must never install a real update on the machine running the
  // tests, or report itself as a new install when a seeded config leaves
  // telemetry on.
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    HS_TRUSTED_PROXIES: '127.0.0.1',
    HS_DISABLE_AUTO_UPDATE: '1',
    HS_DISABLE_AUTO_BACKUP: '1',
    HS_DISABLE_TELEMETRY: '1',
    ...env,
  };
  // The server pins its data root from HOME_SCREENS_DIR ahead of cwd, so a
  // stray export in the developer's shell would point this worker at the real
  // data/ instead of its sandbox.
  delete childEnv.HOME_SCREENS_DIR;
  const baseURL = `http://127.0.0.1:${port}`;
  let stderr = '';
  const start = async (): Promise<ChildProcess> => {
    const child = spawn(
      path.join(REPO_ROOT, 'node_modules', '.bin', 'next'),
      ['start', '-p', String(port), '-H', '127.0.0.1'],
      // HS_TRUSTED_PROXIES trusts the loopback peer so specs can bucket rate-limit state under a fake X-Forwarded-For IP without poisoning the shared 127.0.0.1 peer bucket for other files on this worker.
      { cwd: sandboxDir, env: childEnv, stdio: 'pipe' },
    );
    stderr = '';
    child.stderr?.on('data', (d) => { stderr += String(d); });

    const deadline = Date.now() + 30_000;
    for (;;) {
      if (child.exitCode !== null) {
        removeSandbox(sandboxDir);
        throw new Error(`next start exited with code ${child.exitCode}:\n${stderr}`);
      }
      try {
        const res = await fetch(`${baseURL}/login`);
        if (res.ok) break;
      } catch { /* not up yet */ }
      if (Date.now() > deadline) {
        child.kill();
        removeSandbox(sandboxDir);
        throw new Error(`Server on ${baseURL} not ready after 30s:\n${stderr}`);
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return child;
  };
  const stopped = (child: ChildProcess) => new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill();
  });
  let child = await start();

  return {
    baseURL,
    sandboxDir,
    async stop() {
      child.kill();
      await new Promise((r) => setTimeout(r, 300));
      removeSandbox(sandboxDir);
    },
    async restart() {
      await stopped(child);
      child = await start();
    },
  };
}
