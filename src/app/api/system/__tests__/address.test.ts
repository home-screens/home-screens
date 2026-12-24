import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({
  requireDisplayAuth: vi.fn(),
}));

const mockPick = vi.hoisted(() => vi.fn<() => string | null>());
vi.mock('@/lib/hub-address', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/hub-address')>()),
  pickLanIpv4: mockPick,
}));

import { GET } from '@/app/api/system/address/route';

describe('GET /api/system/address', () => {
  beforeEach(() => { mockPick.mockReset(); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('replaces only the host of the request origin with the LAN IPv4', async () => {
    mockPick.mockReturnValue('192.168.1.20');
    const res = await GET(new NextRequest('http://localhost:3000/api/system/address'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ origin: 'http://192.168.1.20:3000' });
  });

  it('keeps a default port implicit', async () => {
    mockPick.mockReturnValue('192.168.1.20');
    const res = await GET(new NextRequest('http://localhost/api/system/address'));
    expect(await res.json()).toEqual({ origin: 'http://192.168.1.20' });
  });

  it('reports null when the hub has no LAN address', async () => {
    mockPick.mockReturnValue(null);
    const res = await GET(new NextRequest('http://localhost:3000/api/system/address'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ origin: null });
  });

  it('answers the address the household set, whatever the request came in on', async () => {
    vi.stubEnv('HS_PUBLIC_URL', 'http://192.168.1.20:8080');
    mockPick.mockReturnValue('10.0.0.5');
    const res = await GET(new NextRequest('http://localhost:3000/api/system/address'));
    expect(await res.json()).toEqual({ origin: 'http://192.168.1.20:8080' });
  });

  it('offers no address from inside a container, and says it is not off the network', async () => {
    vi.stubEnv('HS_INSTALL_TYPE', 'docker');
    // The only address in sight is the container's own.
    mockPick.mockReturnValue('172.17.0.2');
    const res = await GET(new NextRequest('http://localhost:3000/api/system/address'));
    expect(await res.json()).toEqual({ origin: null, unknown: true });
  });

  describe('asked from outside the home', () => {
    const outside = () => new NextRequest('http://127.0.0.1:3001/api/system/address', {
      headers: { 'x-hs-remote': '1', host: 'smith.example.com', 'x-forwarded-proto': 'https' },
    });

    it('answers plain http on the hub\'s own port at home, never the address outside', async () => {
      vi.stubEnv('PORT', '4000');
      mockPick.mockReturnValue('192.168.1.20');
      expect(await (await GET(outside())).json()).toEqual({ origin: 'http://192.168.1.20:4000', outside: true });
    });

    it('answers the address the household set, unless that is the one outside', async () => {
      mockPick.mockReturnValue(null);
      vi.stubEnv('HS_PUBLIC_URL', 'http://192.168.1.20:8080');
      expect(await (await GET(outside())).json()).toEqual({ origin: 'http://192.168.1.20:8080', outside: true });
      vi.stubEnv('HS_PUBLIC_URL', 'https://smith.example.com');
      expect(await (await GET(outside())).json()).toEqual({ origin: null, unknown: true, outside: true });
    });

    it('says it cannot tell from inside a container, and does not guess', async () => {
      vi.stubEnv('HS_INSTALL_TYPE', 'docker');
      mockPick.mockReturnValue('172.17.0.2');
      expect(await (await GET(outside())).json()).toEqual({ origin: null, unknown: true, outside: true });
    });
  });
});
