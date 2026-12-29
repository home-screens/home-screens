import { promises as fs } from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedDataFile, silenceConsole } from '@/test-utils';
import dns from 'node:dns';
import { __forgetRemoteHistoryForTests, noteRemote } from '../remote-access-history';
import { networkHere } from '../remote-connection-checks';
import { collectRemoteAccess } from '../remote-access-collect';
import { whatStandsOut, type RemoteAccessReport } from '../remote-access-report';
import { ensureRemoteHelperDir, remoteHelperDir, saveConnector } from '../remote-helper-file';
import { RELAY_AUTHORITY } from './helpers/remote-access-rig';

silenceConsole();

const asked = vi.hoisted(() => ({ names: [] as string[], ports: [] as string[] }));
vi.mock('../remote-connection-checks', async (original) => ({
  ...(await original<typeof import('../remote-connection-checks')>()),
  async checkName(host: string) {
    asked.names.push(host);
    const found = { addresses: ['203.0.113.9'], failed: null, ms: 1 };
    return { here: found, direct: found, elsewhere: found };
  },
  async checkPort(host: string, port: number) { asked.ports.push(`${host}:${port}`); return { host, port, open: true, failed: null, ms: 1 }; },
  async checkCertificate(host: string) { return { host, trusted: true, failed: null, issuer: 'Made Up', validTo: null, ms: 1 }; },
}));

const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const PASS = `v1.${'p'.repeat(30)}.${'s'.repeat(30)}`;
const PASS_OF_ONE = `v1.${'q'.repeat(30)}.${'t'.repeat(30)}`;
const HOST = 'smith.hubs.example';
const key = Symbol.for('home-screens.remote-access.v1');

const link = (over: object = {}) => seedDataFile('data/remote-access.json', {
  linking: null, ended: null,
  linked: { hubKey: HUB_KEY, label: 'The Smiths', linkedAt: 1_700_000_000_000, refusedSince: null, refusedSeenMs: 0, refusedLastAt: null, opensItself: false },
  access: { wanted: false, address: `https://${HOST}`, proved: true, stopped: 'subscription', failed: null, byItself: false, cutOffOwed: false },
  ...over,
});

beforeEach(async () => {
  asked.names.length = 0;
  asked.ports.length = 0;
  __forgetRemoteHistoryForTests();
  for (const name of ['remote-access.json', 'remote-access-history.log', 'remote-helper']) await fs.rm(path.join(process.cwd(), 'data', name), { recursive: true, force: true });
  const running = (globalThis as Record<symbol, object | undefined>)[key];
  for (const name of Object.keys(running ?? {})) delete (running as Record<string, unknown>)[name];
  vi.stubEnv('HS_REMOTE_ACCESS', '1');
  vi.stubEnv('HS_REMOTE_SERVICE_URL', 'https://service.example');
  vi.stubEnv('HS_REMOTE_HELPER_PATH', '/nowhere/helper');
  vi.stubEnv('HS_RELAY_HELPER_PATH', '/nowhere/relay-helper');
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    subscribed: false, address: `https://${HOST}`, setUp: false, next: 'subscribe', website: 'https://account.example',
  }), { headers: { date: new Date(Date.now() + 10 * 60_000).toUTCString() } })));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('what the diagnostics bundle says about remote access', () => {
  it('is nothing, and asks nobody anything, on a hub that never used it', async () => {
    expect(await collectRemoteAccess()).toBeNull();
    vi.stubEnv('HS_REMOTE_ACCESS', '');
    await link();
    expect(await collectRemoteAccess()).toBeNull();
    expect(asked.names).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('is there for a hub that never got as far as being linked', async () => {
    noteRemote('service POST /v1/link', 'no answer: ENOTFOUND');
    const made = await collectRemoteAccess();
    expect(made?.summary).toContain('Remote access: not linked.');
    expect(made?.history).toContain('ENOTFOUND');
  });

  it('says how things stand, what was tried and who this hub is to the service', async () => {
    await link();
    await saveConnector({ kind: 'frp', join: 'join.us-1.relay.example', host: HOST, hub: 'hub-12345678', passes: { '203.0.113.1': PASS_OF_ONE }, pass: PASS, relayAuthority: RELAY_AUTHORITY, passUntil: 5 });
    const made = await collectRemoteAccess();
    const report = JSON.parse(made!.report) as RemoteAccessReport;
    expect(report).toMatchObject({
      wanted: false, hasAddress: true, facts: { state: 'off', stopped: 'subscription' },
      connector: { kind: 'frp', id: 'hub-12345678', join: 'join.us-1.relay.example' },
      checks: { service: { answer: 'ok', subscribed: false }, addressFromOutside: { tried: false } },
    });
    expect(Math.abs(report.checks.clockAheadSeconds! + 600)).toBeLessThan(5);
    expect(asked.names).toEqual(expect.arrayContaining(['service.example', 'join.us-1.relay.example', HOST]));
    expect(asked.ports).toContain('region1.v2.argotunnel.com:7844');
    expect(made!.summary).toMatch(/clock is \d+ seconds behind/);
    expect(made!.summary).toContain('The pass this hub shows the relays has run out.');
  });

  it('says a tunnel is named, not where in the home it is', async () => {
    await link();
    vi.stubEnv('HS_REMOTE_TUNNEL', '192.168.7.31');
    const made = await collectRemoteAccess();
    expect(JSON.parse(made!.report).settings).toMatchObject({ HS_REMOTE_TUNNEL: 'set', HS_REMOTE_HELPER_PATH: '/nowhere/helper' });
    expect(made!.report).not.toContain('192.168.7.31');
  });

  it('names a name server only when it is a public one everybody knows', () => {
    const before = dns.promises.getServers();
    try {
      dns.promises.setServers(['1.1.1.1', '[2001:4860:4860::8888]:5353', '8.8.8.8:5353', '192.168.1.1:5353', '[fe80::1]:53', '127.0.0.53', '2601:246:5a80:1234::1', '203.0.113.7:54']);
      expect(networkHere({}).nameServers).toEqual([
        '1.1.1.1', '2001:4860:4860::8888', '8.8.8.8', 'one inside this home', 'one inside this home', 'one inside this home', 'another one', 'another one',
      ]);
    } finally {
      dns.promises.setServers(before);
    }
  });

  it('holds no secret, and never the family\'s address, wherever they turn up', async () => {
    await link({ linking: { deviceCode: 'a-long-code-for-the-service', userCode: 'ABCD-2345', label: 'x', linkUrl: 'https://x.example', startedAt: 1, expiresAt: 2 } });
    await saveConnector({ kind: 'frp', join: 'join.us-1.relay.example', host: HOST, hub: 'hub-12345678', passes: { '203.0.113.1': PASS_OF_ONE }, pass: PASS, relayAuthority: RELAY_AUTHORITY, passUntil: 5 });
    noteRemote('helper said', `start proxy for ${HOST}`);
    const made = await collectRemoteAccess();
    const log = made!.hide(`helper: ${HOST} ${HUB_KEY} ${PASS} ${PASS_OF_ONE} ABCD-2345 a-long-code-for-the-service`);
    const all = [made!.report, made!.history, made!.summary, log].join('\n');
    for (const secret of [HUB_KEY, PASS, PASS_OF_ONE, HOST, 'smith', 'The Smiths', 'ABCD-2345', 'a-long-code-for-the-service']) expect(all).not.toContain(secret);
    expect(log).toContain('[family address]');
  });

  it('names a tunnel by its id and keeps the rest of its secret back', async () => {
    const id = '0f0f0f0f-1111-4222-8333-444455556666';
    const token = Buffer.from(JSON.stringify({ a: 'account-number', t: id, s: 'the-real-secret' })).toString('base64');
    await link();
    await saveConnector({ kind: 'cloudflared', token });
    const made = await collectRemoteAccess();
    expect(JSON.parse(made!.report).connector).toMatchObject({ kind: 'cloudflared', id });
    expect(made!.report).not.toContain('account-number');
    expect(made!.report).not.toContain('the-real-secret');
    expect(made!.report).not.toContain(token);
  });

  it('lists the helper\'s files without opening them, and what the helper says it is', async () => {
    await link();
    const program = path.join(await ensureRemoteHelperDir(), 'program');
    await fs.writeFile(program, '#!/bin/sh\necho made-up version 9\n', { mode: 0o755 });
    vi.stubEnv('HS_REMOTE_HELPER_PATH', program);
    const report = JSON.parse((await collectRemoteAccess())!.report) as RemoteAccessReport;
    expect(report.helper).toMatchObject({ file: 'came with the install', version: 'made-up version 9' });
    expect(report.files).toEqual([{ name: 'program', bytes: expect.any(Number), mode: '755', changedAt: expect.any(String) }]);
    await fs.writeFile(program, 'not a program for this computer', { mode: 0o755 });
    expect(JSON.parse((await collectRemoteAccess())!.report).helper.version).toMatch(/^did not run/);
    expect(remoteHelperDir()).toContain('remote-helper');
  });
});

describe('what stands out', () => {
  const name = { addresses: ['203.0.113.1'], failed: null, ms: 1 };
  const none = { addresses: [], failed: 'ENOTFOUND', ms: 1 };
  const port = (host: string, number: number, open = true) => ({ host, port: number, open, failed: open ? null : 'timed out', ms: 1 });
  const well = (): RemoteAccessReport => ({
    generatedAt: '2026-12-27T20:00:00.000Z', release: { helper: '1', relayHelper: '1', computer: 'linux-arm64' },
    linked: { since: 'x', keyRefusedSince: null }, linkEnded: null, wanted: true, hasAddress: true, cutOffOwed: false,
    facts: { state: 'on', step: null, problem: null, stopped: null, everOn: true, link: 'connected', starting: false, retrying: false, linkSince: 0, lastConnectedAt: null, lastOpenedAt: null },
    blockedBy: null, connector: { kind: 'frp', id: 'hub', join: 'join', passUntil: '2027-01-27T20:00:00.000Z' },
    certificate: { good: true, validTo: null, issuer: null, renewAt: null },
    helper: { file: 'real', version: '1', state: { running: true, link: 'connected', since: 0, lastConnectedAt: null, lineGone: false, problem: null, failedStarts: 0, trouble: null } },
    relays: [], door: { open: true, port: 3001, whereServiceSends: true, lastSignedInAt: null, lastArrivedAt: null, answers: { pass: 4 } }, files: [], settings: {},
    checks: {
      network: { ipv4: true, ipv6: false, nameServers: [], proxySettings: [] }, clockAheadSeconds: 1,
      service: { answer: 'ok', setUp: true, subscribed: true, next: null, ms: 1 },
      names: { service: { here: name, direct: name, elsewhere: name }, relays: { here: name, direct: name, elsewhere: name } },
      ports: [port('service', 443), port('edge', 7844), port('relay', 7000)], certificates: [{ host: 'service', trusted: true, failed: null, issuer: 'x', validTo: null, ms: 1 }],
      addressFromOutside: { tried: true, arrivedHere: true, answer: 'answered 200', ms: 1 },
    },
  });

  it('is nothing when all is well', () => {
    expect(whatStandsOut(well())).toEqual([]);
  });

  it.each<[string, (report: RemoteAccessReport) => void, RegExp]>([
    ['no internet', (r) => { r.checks.ports = r.checks.ports.map((one) => ({ ...one, open: false })); }, /reached nothing on the internet/],
    ['a clock that is wrong', (r) => { r.checks.clockAheadSeconds = -4000; }, /4000 seconds behind/],
    ['an ad blocker that hides the service', (r) => { r.checks.names.service.here = none; }, /"service" is not found on this network/],
    ['a router that answers for it', (r) => { r.checks.names.service.here = { ...name, addresses: ['an address inside this home'] }; }, /inside this home/],
    ['a network that opens secure connections', (r) => { r.checks.certificates[0].trusted = false; }, /opening secure connections/],
    ['a port the network blocks, to the relays', (r) => { r.checks.ports[2].open = false; }, /No relay answers on port 7000/],
    ['a port the network blocks, to Cloudflare', (r) => { r.connector!.kind = 'cloudflared'; r.checks.ports[1].open = false; }, /Cloudflare does not answer on port 7844/],
    ['a service that says no', (r) => { r.checks.service!.answer = 'refused 401 hub.notRecognised'; }, /hub\.notRecognised/],
    ['a line the service does not hold', (r) => { r.checks.service!.setUp = false; }, /holds no line/],
    ['a certificate that is missing', (r) => { r.certificate = null; }, /no good certificate/],
    ['a helper that is not real', (r) => { r.helper.file = 'notReal'; }, /not the real one/],
    ['a helper that will not run', (r) => { r.helper.state.problem = 'wontRun'; }, /wontRun/],
    ['relays that refuse it', (r) => { r.facts.link = 'reconnecting'; r.helper.state.trouble = '[W] this pass has run out'; }, /not connected\. Last it said: \[W\] this pass has run out/],
    ['a relay that is somebody else\'s', (r) => { r.relays = [{ ...r.helper.state, relay: '203.0.113.1', leftTheListAt: null, trouble: '[W] connect to server error: tls: failed to verify certificate: x509: certificate signed by unknown authority' }]; }, /could not prove that it belongs/],
    ['a door that is shut', (r) => { r.door.open = false; }, /door for outside is not open/],
    ['a hub that does not answer its own door', (r) => { r.door.answers.hubNotAnswering = 3; }, /3 visits/],
    ['an address that leads elsewhere', (r) => { r.checks.addressFromOutside = { tried: true, arrivedHere: false, answer: 'answered 530', ms: 1 }; }, /answered 530/],
  ])('is %s', (_name, breakIt, says) => {
    const report = well();
    breakIt(report);
    expect(whatStandsOut(report).join('\n')).toMatch(says);
  });
});
