import { describe, it, expect } from 'vitest';
import { tryFamilyAddress, type AddressTryDeps } from '../remote-address-try';

const ADDRESS = 'https://smith.example';
const HEADERS = { 'x-hs-reach-check': 'abc' };

/** What a failed `fetch` looks like when the name could not be found. */
const notFound = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND smith.example'), { code: 'ENOTFOUND' }) });
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) });

function parts(over: { ask?: () => Promise<void>; found?: string | null; askAt?: () => Promise<void> } = {}) {
  const did: string[] = [];
  const deps: AddressTryDeps = {
    async ask(url) { did.push(`ask ${url}`); await over.ask?.(); },
    async lookUpElsewhere(host) { did.push(`look up ${host}`); return over.found === undefined ? '203.0.113.7' : over.found; },
    async askAt(ip, host, path, headers) { did.push(`ask ${ip} as ${host}${path} ${JSON.stringify(headers)}`); await over.askAt?.(); },
  };
  return { did, deps };
}

describe('trying the family address from outside', () => {
  it('asks by name, and nothing more when that goes through', async () => {
    const { did, deps } = parts();
    await tryFamilyAddress(ADDRESS, '/api/auth/status', HEADERS, 1000, deps);
    expect(did).toEqual(['ask https://smith.example/api/auth/status']);
  });

  it('asks a public lookup when the home says there is no such name, and goes there under the same name', async () => {
    const { did, deps } = parts({ ask: async () => { throw notFound(); } });
    await tryFamilyAddress(ADDRESS, '/api/auth/status', HEADERS, 1000, deps);
    expect(did).toEqual([
      'ask https://smith.example/api/auth/status',
      'look up smith.example',
      'ask 203.0.113.7 as smith.example/api/auth/status {"x-hs-reach-check":"abc"}',
    ]);
  });

  it('leaves it there when the far end simply did not answer', async () => {
    const { did, deps } = parts({ ask: async () => { throw refused(); } });
    await tryFamilyAddress(ADDRESS, '/api/auth/status', HEADERS, 1000, deps);
    expect(did).toEqual(['ask https://smith.example/api/auth/status']);
  });

  it('goes nowhere when the public lookup has no such name either', async () => {
    const { did, deps } = parts({ ask: async () => { throw notFound(); }, found: null });
    await tryFamilyAddress(ADDRESS, '/api/auth/status', HEADERS, 1000, deps);
    expect(did.at(-1)).toBe('look up smith.example');
  });

  it('never follows a public name into a home', async () => {
    for (const found of ['192.168.1.1', '10.0.0.5', '127.0.0.1', '169.254.1.1', '100.64.0.9']) {
      const { did, deps } = parts({ ask: async () => { throw notFound(); }, found });
      await tryFamilyAddress(ADDRESS, '/api/auth/status', HEADERS, 1000, deps);
      expect(did.at(-1), found).toBe('look up smith.example');
    }
  });

  it('asks no public lookup about an address at home', async () => {
    const { did, deps } = parts({ ask: async () => { throw notFound(); } });
    await tryFamilyAddress('http://hub.local:3001', '/api/auth/status', HEADERS, 1000, deps);
    expect(did).toEqual(['ask http://hub.local:3001/api/auth/status']);
  });

  it('never rejects, whatever goes wrong', async () => {
    const boom = async () => { throw new Error('boom'); };
    await expect(tryFamilyAddress(ADDRESS, '/x', HEADERS, 1000, parts({ ask: async () => { throw notFound(); }, askAt: boom }).deps)).resolves.toBe('ENOTFOUND here; past this home\'s name server, Error');
    await expect(tryFamilyAddress('not an address', '/x', HEADERS, 1000, parts().deps)).resolves.toBe('not an address');
    const { deps } = parts({ ask: async () => { throw notFound(); } });
    await expect(tryFamilyAddress(ADDRESS, '/x', HEADERS, 1000, { ...deps, lookUpElsewhere: boom as never })).resolves.toContain('ENOTFOUND here');
    await expect(tryFamilyAddress(ADDRESS, '/x', HEADERS, 1000, parts({ ask: async () => { throw refused(); } }).deps)).resolves.toBe('ECONNREFUSED');
  });
});

describe('telling a name that was not found from a far end that did not answer', () => {
  const lookedUp = async (failure: unknown) => {
    const { did, deps } = parts({ ask: async () => { throw failure; } });
    await tryFamilyAddress(ADDRESS, '/x', HEADERS, 1000, deps);
    return did.includes('look up smith.example');
  };

  it('reads the reason under the failure', async () => {
    expect(await lookedUp(notFound())).toBe(true);
    expect(await lookedUp(Object.assign(new Error('x'), { code: 'EAI_AGAIN' }))).toBe(true);
    expect(await lookedUp(refused())).toBe(false);
    expect(await lookedUp(new Error('timed out'))).toBe(false);
    expect(await lookedUp(null)).toBe(false);
  });
});
