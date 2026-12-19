import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { ASSET, HAS_SHA256SUM, TAG, fakeReleaseHost, runBash, unreachableHost, type FakeHost, type Release } from './fixtures/fake-release-host';

/**
 * `upgrade.sh download`: fetch a release into the staging folder and answer
 * the app with one line of JSON.
 *
 * The download and its checks are shared with the installer through
 * lib/common.sh, which ships beside the script in every release.
 */

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let directory: string;
let host: FakeHost | undefined;

function place() {
  directory = mkdtempSync(path.join(tmpdir(), 'hs upgrade download '));
  mkdirSync(path.join(directory, 'scripts'), { recursive: true });
  copyFileSync(path.join(repo, 'scripts/upgrade.sh'), path.join(directory, 'scripts/upgrade.sh'));
  mkdirSync(path.join(directory, 'scripts/lib'));
  copyFileSync(path.join(repo, 'scripts/lib/common.sh'), path.join(directory, 'scripts/lib/common.sh'));
  writeFileSync(path.join(directory, 'package.json'), '{"version":"1.14.0"}');
}
afterEach(async () => {
  await host?.close();
  host = undefined;
  rmSync(directory, { recursive: true, force: true });
  rmSync(`${directory}.staging`, { recursive: true, force: true });
});

interface Answer { ok: boolean; error?: string; code?: string; staging?: string }

async function download(base: string): Promise<{ code: number | null; stdout: string; answer: Answer }> {
  const { code, stdout } = await runBash([path.join(directory, 'scripts/upgrade.sh'), 'download', TAG], {
    cwd: directory,
    env: { HS_GITHUB_DOWNLOAD_BASE: base },
  });
  return { code, stdout, answer: JSON.parse(stdout.trim().split('\n').pop()!) };
}

async function downloadFrom(release: Release) {
  host = await fakeReleaseHost(release);
  return download(host.base);
}

const staging = () => `${directory}.staging`;

describe('upgrade download', () => {
  beforeEach(() => place());

  describe('why the release file could not be checked', () => {
    it('says the device could not reach GitHub, with curl\'s reason, when the connection fails', async () => {
      const { code, answer } = await download(await unreachableHost());
      expect(code).toBe(1);
      expect(answer.ok).toBe(false);
      expect(answer.error).toMatch(/^This device could not reach GitHub to download v1\.15\.0-beta\.1\. Check its internet connection and try again\. \(curl: \(7\) .+\)$/);
      expect(answer.error).not.toMatch(/not found|does not have/i);
      expect(answer.code).toBe('offline');
      expect(existsSync(staging())).toBe(false);
    });

    it('says GitHub does not have the file only when GitHub answers 404', async () => {
      const { code, answer } = await downloadFrom(404);
      expect(code).toBe(1);
      expect(answer.error).toBe('GitHub does not have the download for v1.15.0-beta.1 (home-screens-v1.15.0-beta.1.tar.gz).');
      expect(answer.code).toBe('missing');
      expect(existsSync(staging())).toBe(false);
    });

    it('asks to try again later when GitHub answers with a server error', async () => {
      const { code, answer } = await downloadFrom(503);
      expect(code).toBe(1);
      expect(answer.error).toBe('GitHub could not send the download for v1.15.0-beta.1 right now (error 503). Try again in a few minutes.');
      expect(answer.code).toBe('download');
      expect(existsSync(staging())).toBe(false);
    });

    it('keeps the answer valid JSON when curl\'s reason has quotes and backslashes in it', async () => {
      // A curl that fails the way a real one does, with a reason that would
      // break the JSON if it went in as it is.
      const bin = path.join(directory, 'bin');
      mkdirSync(bin);
      writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\nprintf \'curl: (6) Could not resolve host: "git\\\\hub"\\r\\n\' >&2\nprintf 000\nexit 6\n', { mode: 0o755 });
      const { code, stdout } = await runBash([path.join(directory, 'scripts/upgrade.sh'), 'download', TAG], {
        cwd: directory,
        env: { PATH: `${bin}:${process.env.PATH}` },
      });
      expect(code).toBe(1);
      expect(stdout).toBe(`{"ok":false,"error":"This device could not reach GitHub to download ${TAG}. Check its internet connection and try again. (curl: (6) Could not resolve host: \\"git\\\\hub\\")","code":"offline"}\n`);
      expect(JSON.parse(stdout).error).toContain('Could not resolve host: "git\\hub")');
    });
  });

  describe('the download itself', () => {
    it('answers "Failed to download" when GitHub has the file but the download fails', async () => {
      const { code, answer } = await downloadFrom({ download: 'fail' });
      expect(code).toBe(1);
      expect(answer).toEqual({ ok: false, error: `Failed to download ${ASSET}`, code: 'download' });
      expect(existsSync(staging())).toBe(false);
    });

    it('answers "Failed to download" when the connection drops partway through', async () => {
      const { code, answer } = await downloadFrom({ download: 'cut' });
      expect(code).toBe(1);
      expect(answer).toEqual({ ok: false, error: `Failed to download ${ASSET}`, code: 'download' });
      expect(existsSync(staging())).toBe(false);
    });

    it('refuses a download that does not match its published checksum', async () => {
      const { code, answer } = await downloadFrom({ checksum: 'wrong' });
      expect(code).toBe(1);
      expect(answer).toEqual({ ok: false, error: `Checksum verification failed for ${ASSET}`, code: 'checksum' });
      expect(existsSync(staging())).toBe(false);
    });

    it('refuses a download whose release published no checksum to check it against', async () => {
      const { code, answer } = await downloadFrom({ checksum: 'none' });
      expect(code).toBe(1);
      expect(answer).toEqual({
        ok: false,
        error: `The download for ${TAG} could not be checked because its checksum file (${ASSET}.sha256) could not be downloaded. Try again in a few minutes.`,
        code: 'download',
      });
      expect(existsSync(staging())).toBe(false);
    });

    // The checksum comes first, so these need a machine that can check one.
    it.skipIf(!HAS_SHA256SUM).each(['server.js', 'package.json'])('refuses a release that arrived without %s', async (missing) => {
      const files = ['server.js', 'package.json'].filter((f) => f !== missing);
      const { code, answer } = await downloadFrom({ files, checksum: 'good' });
      expect(code).toBe(1);
      expect(answer).toEqual({ ok: false, error: `Tarball missing required file: ${missing}` });
      expect(existsSync(staging())).toBe(false);
    });
  });

  describe('a good release', () => {
    it.skipIf(!HAS_SHA256SUM)('is checked, unpacked into the staging folder, and the downloads removed', async () => {
      // A staging folder left by an earlier attempt is replaced, not added to.
      mkdirSync(staging());
      writeFileSync(path.join(staging(), 'left-over'), 'old');

      const { code, stdout, answer } = await downloadFrom({ checksum: 'good' });
      expect(code).toBe(0);
      expect(answer).toEqual({ ok: true, staging: staging() });
      // Nothing but the answer follows curl's own progress on stdout.
      expect(stdout.endsWith(`{"ok":true,"staging":"${staging()}"}\n`)).toBe(true);
      expect(readdirSync(staging()).sort()).toEqual(['package.json', 'scripts', 'server.js']);
      expect(readFileSync(path.join(staging(), 'scripts/marker'), 'utf8')).toBe('new release\n');
      expect(host!.requests).toEqual([
        `HEAD /home-screens/home-screens/releases/download/${TAG}/${ASSET}`,
        `GET /home-screens/home-screens/releases/download/${TAG}/${ASSET}`,
        `GET /home-screens/home-screens/releases/download/${TAG}/${ASSET}.sha256`,
      ]);
    });
  });

  it('answers "No tag specified" when no tag is given', async () => {
    const { code, stdout } = await runBash([path.join(directory, 'scripts/upgrade.sh'), 'download'], { cwd: directory });
    expect(code).toBe(1);
    expect(stdout).toBe('{"ok":false,"error":"No tag specified"}\n');
  });
});

describe('upgrade download: where its steps live', () => {
  const script = readFileSync(path.join(repo, 'scripts/upgrade.sh'), 'utf8');

  it('always sources lib/common.sh and keeps no copy of the download', () => {
    expect(script).toContain('\nsource "${SCRIPT_DIR}/lib/common.sh"\n');
    expect(script).toContain('hs_download_release "${repo}" "${tag}" "${staging_dir}"');
    expect(script).not.toContain('--speed-limit');
    expect(script).not.toContain('sha256sum');
  });

  it('stops at once, whatever the action, when lib/common.sh is not beside it', async () => {
    place();
    rmSync(path.join(directory, 'scripts/lib'), { recursive: true });
    const { code, stdout } = await runBash([path.join(directory, 'scripts/upgrade.sh'), 'download', TAG], { cwd: directory });
    expect(code).not.toBe(0);
    expect(stdout).toBe('');
    expect(existsSync(staging())).toBe(false);
  });
});
