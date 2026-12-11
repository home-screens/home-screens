/**
 * Route-level tests for `POST /api/system/network/wifi/disconnect`.
 *
 * Mocks `network-commands` (active-connection lookup + `connection down`); the
 * real UUID validator runs. Covers the validation gate, the management-interface
 * confirmation gate, the fail-closed path when the active-connection lookup
 * throws, and the nmcli failure → 500 mapping. Auth stubbed at `requireSession`.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

// The route asks for passwordless sudo before touching the system; ready by
// default here, and a test can flip it to exercise the 409 that opens the
// editor's password prompt.
const { sudoState } = vi.hoisted(() => ({ sudoState: { ready: true } }));
vi.mock('@/lib/sudo-grant', async () => {
  const { NextResponse } = await import('next/server');
  return {
    requireSudo: async () =>
      sudoState.ready
        ? null
        : NextResponse.json({ ok: false, error: 'needs password', needsSudoPassword: true }, { status: 409 }),
  };
});

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {}),
  requireDisplayAuth: vi.fn(async () => {}),
}));

vi.mock('@/lib/network-commands', () => ({
  nmcliSudo: vi.fn(async () => ''),
  findActiveDevice: vi.fn(async () => null),
  getManagementInterface: vi.fn(async () => 'eth0'),
  getOtherReachableAddress: vi.fn(async () => null),
  isPotentiallyManagementInterface: vi.fn(() => false),
}));

import { NextRequest } from 'next/server';
import { POST } from '../route';
import {
  nmcliSudo,
  findActiveDevice,
  getOtherReachableAddress,
  isPotentiallyManagementInterface,
} from '@/lib/network-commands';

const mockFindActive = vi.mocked(findActiveDevice);
const mockOtherAddress = vi.mocked(getOtherReachableAddress);
const mockNmcliSudo = vi.mocked(nmcliSudo);
const mockIsManagement = vi.mocked(isPotentiallyManagementInterface);

const VALID_UUID = '12345678-1234-1234-1234-123456789abc';

function postRequest(body: unknown): NextRequest {
  return new NextRequest('http://localhost/api/system/network/wifi/disconnect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/system/network/wifi/disconnect', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsManagement.mockReturnValue(false);
    mockFindActive.mockResolvedValue(null);
    mockOtherAddress.mockResolvedValue(null);
    mockNmcliSudo.mockResolvedValue('');
    sudoState.ready = true;
  });

  it('answers 409 with needsSudoPassword before running anything when sudo is not ready', async () => {
    sudoState.ready = false;
    const res = await POST(postRequest({ connectionId: VALID_UUID, confirmed: true }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ needsSudoPassword: true });
    expect(mockNmcliSudo).not.toHaveBeenCalled();
  });

  it('rejects an invalid connection UUID with 400', async () => {
    const res = await POST(postRequest({ connectionId: 'not-a-uuid' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/UUID/);
    expect(mockNmcliSudo).not.toHaveBeenCalled();
  });

  it('disconnects a non-management connection and returns ok', async () => {
    // Active on wlan0, not the management interface.
    mockFindActive.mockResolvedValue('wlan0');
    mockIsManagement.mockReturnValue(false);
    const res = await POST(postRequest({ connectionId: VALID_UUID }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(mockNmcliSudo).toHaveBeenCalledWith(['connection', 'down', VALID_UUID]);
  });

  it('asks for confirmation before disconnecting the management interface, naming the other address', async () => {
    mockFindActive.mockResolvedValue('eth0');
    mockIsManagement.mockReturnValue(true);
    mockOtherAddress.mockResolvedValue('192.168.0.56');
    const res = await POST(postRequest({ connectionId: VALID_UUID }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ requiresConfirmation: true, warningKind: 'disconnect', otherAddress: '192.168.0.56' });
    expect(mockOtherAddress).toHaveBeenCalledWith('eth0');
    expect(mockNmcliSudo).not.toHaveBeenCalled();
  });

  it('leaves the address out when no other adapter has one', async () => {
    mockFindActive.mockResolvedValue('eth0');
    mockIsManagement.mockReturnValue(true);
    const res = await POST(postRequest({ connectionId: VALID_UUID }));
    const body = await res.json();
    expect(body.requiresConfirmation).toBe(true);
    expect(body.otherAddress).toBeUndefined();
  });

  it('fails closed and requires confirmation when the active lookup throws', async () => {
    mockFindActive.mockRejectedValue(new Error('nmcli unavailable'));
    const res = await POST(postRequest({ connectionId: VALID_UUID }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ requiresConfirmation: true, warningKind: 'unknown' });
    expect(mockNmcliSudo).not.toHaveBeenCalled();
  });

  it('maps an nmcli disconnect failure to a 500 with its stderr', async () => {
    mockFindActive.mockResolvedValue('wlan0');
    mockNmcliSudo.mockRejectedValueOnce(Object.assign(new Error('x'), { stderr: 'connection down failed' }));
    const res = await POST(postRequest({ connectionId: VALID_UUID, confirmed: true }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.ok).toBeUndefined();
    expect(body.error).toBe('Disconnect failed');
    expect(body.detail).toBe('connection down failed');
  });
});
