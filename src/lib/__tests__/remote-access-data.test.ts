import { describe, it, expect, beforeEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import {
  cancelPendingLink, endPendingLink, forgetHubLink, keyRefusalNow, noteKeyStanding, readRemoteAccess, saveHubLink, savePendingLink,
  updateAccess,
  type PendingLink,
} from '../remote-access-data';

const FILE = () => path.join(process.cwd(), 'data', 'remote-access.json');
const exists = () => fs.stat(FILE()).then(() => true, () => false);

const HUB_KEY = `hsk_${'k'.repeat(40)}`;
const PENDING: PendingLink = {
  deviceCode: `hsd_${'d'.repeat(40)}`,
  userCode: 'ABCD-2345',
  label: 'Kitchen',
  linkUrl: 'https://account.example/link?code=ABCD-2345',
  startedAt: 1_000,
  expiresAt: 1_801_000,
};

beforeEach(async () => {
  await fs.rm(FILE(), { force: true });
});

describe('a key the service says it does not know', () => {
  const DAY = 24 * 60 * 60_000;

  it('is kept for a day from the first refusal, and given up after it', () => {
    expect(keyRefusalNow(null, 1000)).toBe('keep');
    expect(keyRefusalNow(1000, 1000)).toBe('keep');
    expect(keyRefusalNow(1000, 1000 + DAY - 1)).toBe('keep');
    expect(keyRefusalNow(1000, 1000 + DAY)).toBe('forget');
  });

  it('is not given up on the word of a clock that was wrong: a refusal noted in the future counts from now', () => {
    expect(keyRefusalNow(10 * DAY, 1000)).toBe('keep');
  });

  it('remembers the first refusal until the service knows the key again, for that key only', async () => {
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect(await noteKeyStanding(HUB_KEY, 100)).toBe(100);
    expect(await noteKeyStanding(HUB_KEY, 900)).toBe(100);
    expect((await readRemoteAccess()).linked?.refusedSince).toBe(100);
    expect(await noteKeyStanding(`hsk_${'x'.repeat(40)}`, null)).toBeNull();
    expect((await readRemoteAccess()).linked?.refusedSince).toBe(100);
    expect(await noteKeyStanding(HUB_KEY, null)).toBeNull();
    expect((await readRemoteAccess()).linked?.refusedSince).toBeNull();
    expect(await noteKeyStanding(HUB_KEY, 2000)).toBe(2000);
  });
});

describe('data/remote-access.json', () => {
  it('reads as never linked, and writes nothing, on a hub that never started linking', async () => {
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null, access: null });
    // None of the ways of ending something that never began makes the file.
    await cancelPendingLink();
    expect(await endPendingLink(PENDING.deviceCode, 'expired')).toBe(false);
    expect(await forgetHubLink(HUB_KEY, null)).toBe(false);
    expect(await exists()).toBe(false);
  });

  it('is readable by the hub alone', async () => {
    await savePendingLink(PENDING);
    expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
  });

  it('a new code forgets how the last try ended', async () => {
    await savePendingLink(PENDING);
    expect(await endPendingLink(PENDING.deviceCode, 'expired')).toBe(true);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: 'expired', access: null });
    await savePendingLink({ ...PENDING, userCode: 'WXYZ-6789' });
    expect(await readRemoteAccess()).toMatchObject({ linking: { userCode: 'WXYZ-6789' }, ended: null });
  });

  it('ends only the code that is still waited on', async () => {
    await savePendingLink(PENDING);
    expect(await endPendingLink(`hsd_${'x'.repeat(40)}`, 'refused')).toBe(false);
    expect((await readRemoteAccess()).linking).toEqual(PENDING);
    expect(await endPendingLink(PENDING.deviceCode, 'refused')).toBe(true);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: 'refused', access: null });
  });

  it('a cancel leaves nothing behind to explain', async () => {
    await savePendingLink(PENDING);
    await cancelPendingLink();
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null, access: null });
  });

  it('a key always wins: it replaces a code, and an ending', async () => {
    await savePendingLink(PENDING);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5, refusedSince: null }, ended: null, access: null });
    // The long code is gone from the file once it has done its job.
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(PENDING.deviceCode);
  });

  it('forgets only the key it is told about', async () => {
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect(await forgetHubLink(`hsk_${'x'.repeat(40)}`, 'unlinkedElsewhere')).toBe(false);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    expect(await forgetHubLink(HUB_KEY, 'unlinkedElsewhere')).toBe(true);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: 'unlinkedElsewhere', access: null });
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
  });

  it('reads anything that is not its own shape as absent', async () => {
    await fs.mkdir(path.dirname(FILE()), { recursive: true });
    await fs.writeFile(FILE(), JSON.stringify({ linking: { userCode: 'ABCD-2345' }, linked: { hubKey: 7 }, ended: 'bored' }));
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null, access: null });
  });

  it('refuses to read a damaged file as a hub that never linked', async () => {
    await fs.mkdir(path.dirname(FILE()), { recursive: true });
    await fs.writeFile(FILE(), '{"linked": {"hubKey": "hsk_');
    await expect(readRemoteAccess()).rejects.toThrow();
  });

  describe('whether the address is meant to be open', () => {
    const ON = { wanted: true, stopped: null, failed: null, proved: true, address: 'https://smith.example', cutOffOwed: false } as const;

    it('is kept for the hub linked with that key, and for no other', async () => {
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
      expect(await updateAccess(HUB_KEY, (before) => {
        expect(before).toEqual({ wanted: false, stopped: null, failed: null, proved: false, address: null, cutOffOwed: false });
        return { ...ON };
      })).toEqual(ON);
      expect((await readRemoteAccess()).access).toEqual(ON);
      expect(await updateAccess(`hsk_${'x'.repeat(40)}`, (before) => ({ ...before, wanted: false }))).toBeNull();
      expect((await readRemoteAccess()).access).toEqual(ON);
    });

    it('is forgotten with the link, and starts afresh with a new one', async () => {
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
      await updateAccess(HUB_KEY, () => ({ ...ON }));
      await forgetHubLink(HUB_KEY, null);
      expect((await readRemoteAccess()).access).toBeNull();
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 6 });
      expect((await readRemoteAccess()).access).toBeNull();
    });

    it('never holds the helper\'s secret, and keeps its mode', async () => {
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
      await updateAccess(HUB_KEY, () => ({ ...ON, wanted: false, stopped: 'networks', failed: { step: 'fetch', problem: 'download' } }));
      const raw = JSON.parse(await fs.readFile(FILE(), 'utf8'));
      expect(Object.keys(raw.access).sort()).toEqual(['address', 'cutOffOwed', 'failed', 'proved', 'stopped', 'wanted']);
      expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
    });

    it('reads anything that is not its own shape as off', async () => {
      await fs.mkdir(path.dirname(FILE()), { recursive: true });
      await fs.writeFile(FILE(), JSON.stringify({
        linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 },
        access: { wanted: 'yes', stopped: 'boredom', failed: { step: 'fly', problem: 'download' }, proved: 1, address: 7 },
      }));
      expect((await readRemoteAccess()).access).toEqual({ wanted: false, stopped: null, failed: null, proved: false, address: null, cutOffOwed: false });
      await fs.writeFile(FILE(), JSON.stringify({ linked: null, access: { ...ON } }));
      expect((await readRemoteAccess()).access).toBeNull();
    });
  });
});
