import { describe, it, expect, beforeEach } from 'vitest';
import { promises as fs } from 'fs';
import path from 'path';
import {
  cancelPendingLink, endPendingLink, forgetHubLink, readRemoteAccess, saveHubLink, savePendingLink,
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

describe('data/remote-access.json', () => {
  it('reads as never linked, and writes nothing, on a hub that never started linking', async () => {
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null });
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
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: 'expired' });
    await savePendingLink({ ...PENDING, userCode: 'WXYZ-6789' });
    expect(await readRemoteAccess()).toMatchObject({ linking: { userCode: 'WXYZ-6789' }, ended: null });
  });

  it('ends only the code that is still waited on', async () => {
    await savePendingLink(PENDING);
    expect(await endPendingLink(`hsd_${'x'.repeat(40)}`, 'refused')).toBe(false);
    expect((await readRemoteAccess()).linking).toEqual(PENDING);
    expect(await endPendingLink(PENDING.deviceCode, 'refused')).toBe(true);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: 'refused' });
  });

  it('a cancel leaves nothing behind to explain', async () => {
    await savePendingLink(PENDING);
    await cancelPendingLink();
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null });
  });

  it('a key always wins: it replaces a code, and an ending', async () => {
    await savePendingLink(PENDING);
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: { hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 }, ended: null });
    // The long code is gone from the file once it has done its job.
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(PENDING.deviceCode);
  });

  it('forgets only the key it is told about', async () => {
    await saveHubLink({ hubKey: HUB_KEY, label: 'Kitchen', linkedAt: 5 });
    expect(await forgetHubLink(`hsk_${'x'.repeat(40)}`, 'unlinkedElsewhere')).toBe(false);
    expect((await readRemoteAccess()).linked?.hubKey).toBe(HUB_KEY);
    expect(await forgetHubLink(HUB_KEY, 'unlinkedElsewhere')).toBe(true);
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: 'unlinkedElsewhere' });
    expect(await fs.readFile(FILE(), 'utf8')).not.toContain(HUB_KEY);
  });

  it('reads anything that is not its own shape as absent', async () => {
    await fs.mkdir(path.dirname(FILE()), { recursive: true });
    await fs.writeFile(FILE(), JSON.stringify({ linking: { userCode: 'ABCD-2345' }, linked: { hubKey: 7 }, ended: 'bored' }));
    expect(await readRemoteAccess()).toEqual({ linking: null, linked: null, ended: null });
  });

  it('refuses to read a damaged file as a hub that never linked', async () => {
    await fs.mkdir(path.dirname(FILE()), { recursive: true });
    await fs.writeFile(FILE(), '{"linked": {"hubKey": "hsk_');
    await expect(readRemoteAccess()).rejects.toThrow();
  });
});
