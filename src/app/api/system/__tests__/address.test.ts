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
});
