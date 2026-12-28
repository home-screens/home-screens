import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { BACKUP_SECTIONS } from '../backup-sections';
import { hasBothHelpers, helperIsOlderThan, isHelperDownloadAddress, pinnedHelpers, pinnedRelayHelpers, relayHelperFor, remoteHelperFor } from '../remote-helper-release';

const REMOTE_HELPER_VERSION = pinnedHelpers()[0].version;
const RELAY_HELPER_VERSION = pinnedRelayHelpers()[0].version;

describe('the pinned remote access helper', () => {
  it('has one whole row for each computer a hub runs on', () => {
    const rows = pinnedHelpers();
    expect(rows.map((row) => row.asset).sort()).toEqual(['cloudflared-linux-amd64', 'cloudflared-linux-arm', 'cloudflared-linux-arm64']);
    for (const row of rows) {
      expect(row.version, row.asset).toBe(REMOTE_HELPER_VERSION);
      expect(row.sha256, row.asset).toMatch(/^[0-9a-f]{64}$/);
      // Tens of megabytes: a size that is not is a row typed wrong.
      expect(row.size, row.asset).toBeGreaterThan(20_000_000);
      expect(row.size, row.asset).toBeLessThan(80_000_000);
      expect(row.url, row.asset).toBe(`https://github.com/cloudflare/cloudflared/releases/download/${REMOTE_HELPER_VERSION}/${row.asset}`);
      expect(isHelperDownloadAddress(row.url), row.asset).toBe(true);
    }
    expect(new Set(rows.map((row) => row.sha256)).size).toBe(rows.length);
  });

  it('is the same release and the same files the Docker image is built with', () => {
    const dockerfile = readFileSync(path.join(process.cwd(), 'Dockerfile'), 'utf8');
    const arg = (name: string) => new RegExp(`^ARG ${name}=(\\S+)$`, 'm').exec(dockerfile)?.[1];
    const sumOf = (asset: string) => pinnedHelpers().find((row) => row.asset === asset)?.sha256;
    expect(arg('CLOUDFLARED_VERSION')).toBe(REMOTE_HELPER_VERSION);
    expect(arg('CLOUDFLARED_SHA256_AMD64')).toBe(sumOf('cloudflared-linux-amd64'));
    expect(arg('CLOUDFLARED_SHA256_ARM64')).toBe(sumOf('cloudflared-linux-arm64'));
    // The image names the helper it carries, so the hub runs that one and fetches nothing.
    const named = /HS_REMOTE_HELPER_PATH=(\S+)/.exec(dockerfile)?.[1];
    expect(named).toBe('/usr/local/bin/cloudflared');
    expect(dockerfile).toContain(`/helper/cloudflared ${named}`);
    expect(remoteHelperFor('linux', 'x64', { HS_REMOTE_HELPER_PATH: named })).toEqual({ kind: 'provided', path: named });
  });

  it('has the relay helper beside it, for the same computers and in the same image', () => {
    const rows = pinnedRelayHelpers();
    expect(rows.map((row) => row.asset).sort()).toEqual(['frpc-linux-amd64', 'frpc-linux-arm', 'frpc-linux-arm64']);
    for (const row of rows) {
      expect(row.version).toBe(RELAY_HELPER_VERSION);
      expect([row.sha256, row.packed!.sha256].every((sum) => /^[0-9a-f]{64}$/.test(sum)), row.asset).toBe(true);
      expect(isHelperDownloadAddress(row.url), row.asset).toBe(true);
      // The archive's own name is also the folder in it.
      expect(row.packed!.member, row.asset).toBe(`${path.basename(row.url, '.tar.gz')}/frpc`);
    }
    expect(new Set(rows.flatMap((row) => [row.sha256, row.packed!.sha256])).size).toBe(rows.length * 2);
    const dockerfile = readFileSync(path.join(process.cwd(), 'Dockerfile'), 'utf8');
    const arg = (name: string) => new RegExp(`^ARG ${name}=(\\S+)$`, 'm').exec(dockerfile)?.[1];
    expect(arg('FRP_VERSION')).toBe(RELAY_HELPER_VERSION);
    expect(arg('FRPC_SHA256_AMD64')).toBe(rows.find((row) => row.asset === 'frpc-linux-amd64')?.sha256);
    expect(arg('FRPC_SHA256_ARM64')).toBe(rows.find((row) => row.asset === 'frpc-linux-arm64')?.sha256);
    const named = /HS_RELAY_HELPER_PATH=(\S+)/.exec(dockerfile)?.[1];
    expect(dockerfile).toContain(`/relay-helper/frpc ${named}`);
    expect(relayHelperFor('linux', 'x64', { HS_RELAY_HELPER_PATH: named })).toEqual({ kind: 'provided', path: named });
    expect(relayHelperFor('linux', 'arm64', {})).toMatchObject({ kind: 'pinned', asset: 'frpc-linux-arm64' });
    expect(relayHelperFor('darwin', 'arm64', {})).toBeNull();
    expect(relayHelperFor('linux', 'arm64', { HS_RELAY_HELPER_PATH: 'frpc' })).toBeNull();
  });

  it('picks the row for the computer', () => {
    expect(remoteHelperFor('linux', 'arm64', {})).toMatchObject({ kind: 'pinned', asset: 'cloudflared-linux-arm64' });
    expect(remoteHelperFor('linux', 'arm', {})).toMatchObject({ kind: 'pinned', asset: 'cloudflared-linux-arm' });
    expect(remoteHelperFor('linux', 'x64', {})).toMatchObject({ kind: 'pinned', asset: 'cloudflared-linux-amd64' });
  });

  it('has none for a computer that is not in the table', () => {
    for (const [platform, arch] of [['darwin', 'arm64'], ['darwin', 'x64'], ['win32', 'x64'], ['linux', 'ia32'], ['linux', 'riscv64'], ['freebsd', 'x64']]) {
      expect(remoteHelperFor(platform, arch, {}), `${platform}-${arch}`).toBeNull();
    }
  });

  it('uses a helper that is already on the computer when it is told of one, on any computer', () => {
    expect(remoteHelperFor('linux', 'arm64', { HS_REMOTE_HELPER_PATH: ' /usr/local/bin/cloudflared ' })).toEqual({ kind: 'provided', path: '/usr/local/bin/cloudflared' });
    expect(remoteHelperFor('darwin', 'arm64', { HS_REMOTE_HELPER_PATH: '/opt/helper' })).toEqual({ kind: 'provided', path: '/opt/helper' });
    expect(remoteHelperFor('linux', 'arm64', { HS_REMOTE_HELPER_PATH: '  ' })).toMatchObject({ kind: 'pinned' });
  });

  it('will not look a bare name up wherever the hub happens to be standing', () => {
    expect(remoteHelperFor('linux', 'arm64', { HS_REMOTE_HELPER_PATH: 'cloudflared' })).toBeNull();
    expect(remoteHelperFor('linux', 'arm64', { HS_REMOTE_HELPER_PATH: './cloudflared' })).toBeNull();
  });

  it('can run remote access only with both, however each one got there', () => {
    const [remote, relay] = [{ HS_REMOTE_HELPER_PATH: '/opt/cloudflared' }, { HS_RELAY_HELPER_PATH: '/opt/frpc' }];
    expect(hasBothHelpers('darwin', 'arm64', {})).toBe(false);
    expect(hasBothHelpers('darwin', 'arm64', remote)).toBe(false);
    expect(hasBothHelpers('darwin', 'arm64', relay)).toBe(false);
    expect(hasBothHelpers('darwin', 'arm64', { ...remote, ...relay })).toBe(true);
    // The hub fetches the one that was not named.
    for (const env of [{}, remote, relay]) expect(hasBothHelpers('linux', 'arm64', env)).toBe(true);
    expect(hasBothHelpers('linux', 'arm64', { ...remote, HS_RELAY_HELPER_PATH: 'frpc' })).toBe(false);
  });

  it('takes a download from GitHub\'s release addresses and nowhere else', () => {
    for (const good of [
      'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-linux-arm64',
      'https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sp=r',
      'https://objects.githubusercontent.com/github-production-release-asset/1/2',
    ]) expect(isHelperDownloadAddress(good), good).toBe(true);
    for (const bad of [
      'http://github.com/cloudflare/cloudflared/releases/download/x/y',
      'https://github.com.evil.example/cloudflare/cloudflared',
      'https://evil.example/github.com/x',
      'https://user@github.com/x',
      'https://github.com:8443/x',
      'https://raw.githubusercontent.com/x',
      'file:///etc/passwd',
      'not an address',
    ]) expect(isHelperDownloadAddress(bad), bad).toBe(false);
  });

  it('is in no backup', () => {
    expect(BACKUP_SECTIONS.filter((section) => section.path.includes('remote-helper'))).toEqual([]);
  });
});

describe('a helper the service says is too old', () => {
  it('compares the year, the month and the count as numbers', () => {
    expect(helperIsOlderThan('2026.12.3', '2026.12.2')).toBe(true);
    expect(helperIsOlderThan('2027.1.0', '2026.12.2')).toBe(true);
    expect(helperIsOlderThan('2026.12.2', '2026.9.10')).toBe(true);
    expect(helperIsOlderThan('2026.12.2', '2026.12.2')).toBe(false);
    expect(helperIsOlderThan('2026.9.10', '2026.12.2')).toBe(false);
    expect(helperIsOlderThan('2026.2.0', '2026.10.0')).toBe(false);
  });

  it('measures the helper this release carries when not told another', () => {
    expect(helperIsOlderThan(REMOTE_HELPER_VERSION, REMOTE_HELPER_VERSION)).toBe(false);
    expect(helperIsOlderThan('9999.1.0', REMOTE_HELPER_VERSION)).toBe(true);
  });

  it('never calls a helper too old on a version it cannot read', () => {
    for (const oldest of ['', 'newest', '2027', '2027.1', 'v2027.1.0', '2027.1.0-rc1']) expect(helperIsOlderThan(oldest, '2026.12.2'), oldest).toBe(false);
    expect(helperIsOlderThan('2027.1.0', 'unknown')).toBe(false);
    expect(helperIsOlderThan('2027.1.0', null)).toBe(false);
  });
});
