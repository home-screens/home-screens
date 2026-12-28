import { promises as fs } from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __forgetRemoteHistoryForTests, helperWords, noteRemote, readRemoteHistory, whyItFailed } from '../remote-access-history';

const FILE = () => path.join(process.cwd(), 'data', 'remote-access-history.log');

beforeEach(async () => {
  await readRemoteHistory();
  await Promise.all([FILE(), `${FILE()}.1`].map((file) => fs.rm(file, { force: true })));
  __forgetRemoteHistoryForTests();
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-27T20:00:00Z') });
});
afterEach(() => { vi.useRealTimers(); });

describe('what happened to remote access', () => {
  it('is kept in order with its time, for the hub alone, and is nothing on a hub where nothing happened', async () => {
    expect(await readRemoteHistory()).toBeNull();
    noteRemote('service', 'answered 200');
    vi.setSystemTime(Date.now() + 1000);
    noteRemote('relay 203.0.113.1', 'connected');
    expect(await readRemoteHistory()).toBe('2026-12-27T20:00:00.000Z service: answered 200\n2026-12-27T20:00:01.000Z relay 203.0.113.1: connected\n');
    expect((await fs.stat(FILE())).mode & 0o777).toBe(0o600);
  });

  it('counts a line that keeps coming back, and says so even before it is written again', async () => {
    for (let n = 0; n < 50; n += 1) noteRemote('service', 'no answer: ENOTFOUND');
    let text = await readRemoteHistory();
    expect(text!.match(/^2026.*ENOTFOUND/gm)).toHaveLength(1);
    expect(text).toContain('49 more times');
    vi.setSystemTime(Date.now() + 11 * 60_000);
    noteRemote('service', 'no answer: ENOTFOUND');
    text = await readRemoteHistory();
    expect(text).toContain('ENOTFOUND (and 49 more times since 2026-12-27T20:00:00.000Z)');
    expect(text).not.toContain('Still coming back');
  });

  it('never grows past two small files, and keeps the newest', async () => {
    // Both files nearly full, so the next few lines have to make room.
    await fs.writeFile(FILE(), `x: 0 ${'old '.repeat(65_000)}\n`);
    await fs.writeFile(`${FILE()}.1`, 'from before that\n');
    for (let n = 1; n < 30; n += 1) noteRemote('x', `${n} ${'word '.repeat(60)}`);
    const text = await readRemoteHistory();
    const sizes = await Promise.all([FILE(), `${FILE()}.1`].map(async (file) => (await fs.stat(file)).size));
    for (const size of sizes) expect(size).toBeLessThanOrEqual(256 * 1024);
    expect(text).toContain('x: 29 ');
    expect(text).not.toContain('from before that');
  });

  it('writes so many lines a minute and counts the rest', async () => {
    for (let n = 0; n < 3000; n += 1) noteRemote('relay', `trouble ${n}`);
    let text = await readRemoteHistory();
    expect(text!.match(/^2026.*trouble/gm)).toHaveLength(30);
    expect(text).toContain('2970 more lines in a minute than are kept');
    vi.setSystemTime(Date.now() + 60_000);
    noteRemote('service', 'answered 200');
    text = await readRemoteHistory();
    expect(text).toMatch(/2970 more lines in a minute than are kept\n.*service: answered 200\n$/);
  });

  it('holds nothing long enough to be a secret, and nothing on more than one line', async () => {
    noteRemote('service', `said eyJhIjoic2VjcmV0In0 and hsk_${'a'.repeat(40)} and v1.${'b'.repeat(20)}.${'c'.repeat(20)}\n2026 made up: line`);
    const text = await readRemoteHistory();
    expect(text).not.toMatch(/eyJ|hsk_a|bbbb|cccc/);
    expect(text!.trim().split('\n')).toHaveLength(1);
  });
});

describe('a helper\'s own words', () => {
  it.each([
    ['2026-12-27 20:25:25.978 [W] [client/service.go:380] [f3e7a1b2c3d4e5f6] connect to server error: this pass has run out', '[W] connect to server error: this pass has run out'],
    ['[W] [client/service.go:380] connect to server error: dial tcp 203.0.113.9:7000: connect: connection refused', '[W] connect to server error: dial tcp [address]: connect: connection refused'],
    ['2026-12-27T20:25:25Z ERR Unable to reach the edge', 'ERR Unable to reach the edge'],
    ['[W] TLS handshake error from [2001:db8::7]:4433: EOF', '[W] TLS handshake error from [address]: EOF'],
    ['[W] readfrom tcp 127.0.0.1:40001->127.0.0.1:3001: unexpected EOF', '[W] readfrom tcp [address]->[address]: unexpected EOF'],
  ])('are the same each time, with no address in them: %s', (line, words) => {
    expect(helperWords(line)).toBe(words);
  });
});

describe('why something failed', () => {
  it.each<[unknown, string]>([
    [Object.assign(new TypeError('fetch failed'), { cause: { code: 'CERT_NOT_YET_VALID' } }), 'CERT_NOT_YET_VALID'],
    [Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(), { errors: [{ code: 'ENETUNREACH' }] }) }), 'ENETUNREACH'],
    [new DOMException('x', 'TimeoutError'), 'timed out'],
    [new TypeError('x'), 'TypeError'],
    [null, 'unknown'],
  ])('is the code under the error', (error, why) => {
    expect(whyItFailed(error)).toBe(why);
  });
});
