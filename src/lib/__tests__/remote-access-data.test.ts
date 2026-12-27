import { describe, it, expect, beforeEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import {
  cancelPendingLink, endPendingLink, forgetHubLink, keyRefusalNow, keyRefusedAgain, noteKeyStanding, OPENS_ITSELF_FOR_MS, readRemoteAccess, saveHubLink,
  savePendingLink, stillToOpen, updateAccess,
  type KeyRefusal, type PendingLink,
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

  const QUARTER = 15 * 60_000;
  /** Refused at each of these times, one after the other. */
  const refusedAt = (...times: number[]) => times.reduce<KeyRefusal | null>((so, now) => keyRefusedAgain(so, now), null);
  const everyQuarterFor = (ms: number, from = 1000) => Array.from({ length: ms / QUARTER + 1 }, (_, at) => from + at * QUARTER);

  it('is kept for a day of refusals this hub saw, and given up after it', () => {
    expect(keyRefusalNow(null)).toBe('keep');
    expect(keyRefusalNow(refusedAt(1000))).toBe('keep');
    expect(keyRefusalNow(refusedAt(...everyQuarterFor(DAY - QUARTER)))).toBe('keep');
    expect(refusedAt(...everyQuarterFor(DAY))).toEqual({ since: 1000, seenMs: DAY, lastAt: 1000 + DAY });
    expect(keyRefusalNow(refusedAt(...everyQuarterFor(DAY)))).toBe('forget');
  });

  it('is not given up because the clock jumped: a day that passed between two refusals counts as an hour', () => {
    // A Pi that started at the time it was last turned off, refused once, and then learned the real time.
    const jumped = refusedAt(1000, 1000 + 3 * DAY);
    expect(jumped).toEqual({ since: 1000, seenMs: 60 * 60_000, lastAt: 1000 + 3 * DAY });
    expect(keyRefusalNow(jumped)).toBe('keep');
    // And still needs most of a day of being refused from there.
    expect(keyRefusalNow(refusedAt(1000, ...everyQuarterFor(DAY - 2 * 60 * 60_000, 1000 + 3 * DAY)))).toBe('keep');
    expect(keyRefusalNow(refusedAt(1000, ...everyQuarterFor(DAY - 60 * 60_000, 1000 + 3 * DAY)))).toBe('forget');
  });

  it('moves a first refusal that was noted in the future to now, and counts nothing for a clock that went back', () => {
    const back = refusedAt(10 * DAY, 1000);
    expect(back).toEqual({ since: 1000, seenMs: 0, lastAt: 1000 });
    expect(keyRefusalNow(back)).toBe('keep');
    // From there the day is counted as any other: not ten days and one, and not never.
    expect(keyRefusalNow(refusedAt(10 * DAY, ...everyQuarterFor(DAY - QUARTER)))).toBe('keep');
    expect(keyRefusalNow(refusedAt(10 * DAY, ...everyQuarterFor(DAY)))).toBe('forget');
  });

  it('remembers its refusals until the service knows the key again, for that key only', async () => {
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect(await noteKeyStanding(HUB_KEY, 100)).toEqual({ since: 100, seenMs: 0, lastAt: 100 });
    expect(await noteKeyStanding(HUB_KEY, 900)).toEqual({ since: 100, seenMs: 800, lastAt: 900 });
    expect((await readRemoteAccess()).linked).toMatchObject({ refusedSince: 100, refusedSeenMs: 800, refusedLastAt: 900 });
    expect(await noteKeyStanding(`hsk_${'x'.repeat(40)}`, null)).toBeNull();
    expect((await readRemoteAccess()).linked?.refusedSince).toBe(100);
    expect(await noteKeyStanding(HUB_KEY, null)).toBeNull();
    expect((await readRemoteAccess()).linked).toMatchObject({ refusedSince: null, refusedSeenMs: 0, refusedLastAt: null });
    // Known again and then refused again starts a new day.
    expect(await noteKeyStanding(HUB_KEY, 2000)).toEqual({ since: 2000, seenMs: 0, lastAt: 2000 });
  });

  it('rewrites a first refusal from the future in the file', async () => {
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    await noteKeyStanding(HUB_KEY, 10 * DAY);
    await noteKeyStanding(HUB_KEY, 5000);
    expect((await readRemoteAccess()).linked).toMatchObject({ refusedSince: 5000, refusedSeenMs: 0, refusedLastAt: 5000 });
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
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5, refusedSince: null, refusedSeenMs: 0, refusedLastAt: null, opensItself: false }, ended: null, access: null });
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

  describe('the offer to open the address by itself after linking', () => {
    const DAY = 24 * 60 * 60_000;
    const linkedAt = 1_000_000;
    const offered = async (opensItself = true) => {
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt, opensItself });
      return readRemoteAccess();
    };

    it('stands for three days from linking, and is over from then on', async () => {
      const file = await offered();
      expect(OPENS_ITSELF_FOR_MS).toBe(3 * DAY);
      expect(stillToOpen(file, linkedAt)).toBe(true);
      expect(stillToOpen(file, linkedAt + 3 * DAY - 1)).toBe(true);
      expect(stillToOpen(file, linkedAt + 3 * DAY)).toBe(false);
      expect(stillToOpen(file, linkedAt + 150 * DAY)).toBe(false);
    });

    it('counts a clock that reads earlier than the link as just linked', async () => {
      expect(stillToOpen(await offered(), linkedAt - 30 * DAY)).toBe(true);
    });

    it('is never made to a hub that was not linked to open itself, and is over once remote access is turned on or off', async () => {
      expect(stillToOpen(await offered(false), linkedAt)).toBe(false);
      await offered();
      await updateAccess(HUB_KEY, (before) => before);
      expect(stillToOpen(await readRemoteAccess(), linkedAt)).toBe(false);
    });

    it('is not made while the service does not know the key', async () => {
      await offered();
      await noteKeyStanding(HUB_KEY, linkedAt);
      expect(stillToOpen(await readRemoteAccess(), linkedAt)).toBe(false);
    });
  });

  describe('whether the address is meant to be open', () => {
    const ON = { wanted: true, stopped: null, failed: null, proved: true, address: 'https://smith.example', byItself: false, cutOffOwed: false } as const;

    it('is kept for the hub linked with that key, and for no other', async () => {
      await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
      expect(await updateAccess(HUB_KEY, (before) => {
        expect(before).toEqual({ wanted: false, stopped: null, failed: null, proved: false, address: null, byItself: false, cutOffOwed: false });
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
      expect(Object.keys(raw.access).sort()).toEqual(['address', 'byItself', 'cutOffOwed', 'failed', 'proved', 'stopped', 'wanted']);
      expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
    });

    it('reads anything that is not its own shape as off', async () => {
      await fs.mkdir(path.dirname(FILE()), { recursive: true });
      await fs.writeFile(FILE(), JSON.stringify({
        linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 },
        access: { wanted: 'yes', stopped: 'boredom', failed: { step: 'fly', problem: 'download' }, proved: 1, address: 7 },
      }));
      expect((await readRemoteAccess()).access).toEqual({ wanted: false, stopped: null, failed: null, proved: false, address: null, byItself: false, cutOffOwed: false });
      await fs.writeFile(FILE(), JSON.stringify({ linked: null, access: { ...ON } }));
      expect((await readRemoteAccess()).access).toBeNull();
    });
  });
});
