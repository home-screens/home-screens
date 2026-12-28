#!/usr/bin/env node
/**
 * A stand-in for the remote access helper, for tests. The hub cannot tell
 * it from the real one: it takes the same arguments, reads its secret from
 * the file it is handed, answers `/ready` and `/config` on the address it
 * is told to, prints what the real one prints when it connects, and stops
 * when asked. It connects to nothing.
 *
 * The secret it is handed says how to behave, so a test's made-up service
 * chooses, as the real service chooses for the real helper:
 * `standin_never_...` starts and never connects, `standin_gone_...` is told
 * its line no longer exists, `standin_exit_...` stops at once,
 * `standin_elsewhere_...` connects with routing that sends visitors to the
 * hub's own port instead of its door, and `standin_mute_...` connects and
 * will not say where it sends visitors. `_to<port>_` after that word in the
 * secret is the door its routing leads to; with none it sends visitors nowhere.
 * A file named `stand-in-reroute` appearing in the folder it was started in
 * changes its routing to somewhere else while it runs.
 *
 * Each start and stop is noted in `stand-in-helper.log` in the folder it is
 * started in, with its arguments and the names in its environment, so a
 * test can see that no secret was ever in either.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import http from 'node:http';

const args = process.argv.slice(2);
const after = (flag) => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};
const note = (event, more = {}) => {
  try {
    appendFileSync('stand-in-helper.log', `${JSON.stringify({ event, pid: process.pid, ...more })}\n`);
  } catch {
    // Nowhere to note it.
  }
};
const say = (level, words) => process.stderr.write(`${new Date().toISOString().replace(/\.\d+Z$/, 'Z')} ${level} ${words}\n`);

if (args.includes('--version')) {
  process.stdout.write('cloudflared version 2026.12.2 (stand-in)\n');
  process.exit(0);
}

note('started', { args, env: process.env, cwd: process.cwd() });

const secretFile = after('--token-file');
let secret = '';
try {
  secret = readFileSync(secretFile, 'utf8').trim();
} catch {
  say('ERR', `Failed to read token file "${secretFile}"`);
  process.exit(1);
}
if (!secret) {
  say('ERR', 'Provided Tunnel token is not valid.');
  process.exit(1);
}
const mode = /^standin_(never|gone|exit|elsewhere|mute)_/.exec(secret)?.[1] ?? 'connect';
const doorPort = /^standin_[a-z]+_to(\d+)_/.exec(secret)?.[1];
if (after('--config') === '/dev/null') {
  say('ERR', 'Configuration file /dev/null was empty');
  say('WRN', 'No ingress rules were defined in provided config (if any) nor from the cli, cloudflared will return 503 for all incoming HTTP requests');
}

/** What the real helper answers on `/config`: the routing the service gave it. */
function routing() {
  const rule = (service, hostname = '') => ({ hostname, path: null, service, originRequest: { connectTimeout: 30, noTLSVerify: false } });
  const elsewhere = mode === 'elsewhere' || existsSync('stand-in-reroute');
  const ingress = elsewhere ? [rule('http://127.0.0.1:3000', 'family.example'), rule('http_status:404')]
    : doorPort ? [rule(`http://127.0.0.1:${doorPort}`, 'family.example'), rule('http_status:404')]
      : [rule('http_status:503')];
  return { version: 1, config: { ingress, 'warp-routing': {}, originRequest: { connectTimeout: 30 } } };
}
if (mode === 'exit') {
  say('ERR', 'Stopping at once, as asked.');
  process.exit(1);
}

let connections = 0;
const [host, port] = (after('--metrics') ?? '127.0.0.1:0').split(':');
const status = http.createServer((req, res) => {
  if (req.url === '/ready') {
    const code = connections > 0 ? 200 : 503;
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: code, readyConnections: connections, connectorId: '00000000-0000-4000-8000-000000000000' }));
    return;
  }
  if (req.url === '/config' && mode !== 'mute') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(routing()));
    return;
  }
  res.writeHead(404);
  res.end();
});
status.listen(Number(port), host, () => {
  say('INF', `Starting metrics server on ${host}:${port}/metrics`);
  if (mode === 'never') return;
  setTimeout(() => {
    if (mode === 'gone') {
      say('ERR', 'Register tunnel error from server side error="Unauthorized: Tunnel not found" connIndex=0');
      return;
    }
    connections = 4;
    say('INF', 'Registered tunnel connection connIndex=0 connection=00000000-0000-4000-8000-000000000001 event=0 ip=198.51.100.1 location=msp01 protocol=quic');
    // What the real one prints when a visitor's request fails: the address they asked for, which they chose.
    say('ERR', 'Request failed error="Unable to reach the origin service. The service may be down or it may not be responding to traffic from cloudflared: EOF" connIndex=1 dest=https://family.example/unauthorized-tunnel-not-found-2 event=0 ip=198.51.100.1 type=ws');
  }, 400);
});

// The real helper outlives a hub that dies without stopping it. A test's
// stand-in must not be left running on the computer the tests ran on.
const startedBy = process.ppid;
setInterval(() => {
  if (process.ppid === startedBy) return;
  note('orphaned');
  process.exit(0);
}, 500).unref();

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    note('stopped', { signal });
    say('INF', 'Initiating graceful shutdown due to signal terminated ...');
    status.close();
    process.exit(0);
  });
}
