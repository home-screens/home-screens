/**
 * Route-level tests for `POST /api/system/power`.
 *
 * Mocks `child_process` (`spawn` for the delayed reboot/restart, `execSync` for
 * the systemd-managed check). The real `parseJsonBody` runs so the malformed-body
 * and invalid-action branches are exercised. Auth stubbed at `requireSession`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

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
        : NextResponse.json({ error: 'needs password', needsSudoPassword: true }, { status: 409 }),
  };
});

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(async () => {}),
  requireDisplayAuth: vi.fn(async () => {}),
}));

const { spawnMock, execSyncMock } = vi.hoisted(() => ({
  spawnMock: vi.fn((_cmd: string, _args: string[]) => ({ unref: vi.fn() })),
  execSyncMock: vi.fn(() => Buffer.from('active')),
}));

vi.mock('child_process', () => ({
  spawn: spawnMock,
  execSync: execSyncMock,
}));

import { NextRequest } from 'next/server';
import { shared as systemUpdate } from '@/lib/system-update-state';
import { POST } from '../route';

function postRequest(body: unknown, raw = false): NextRequest {
  return new NextRequest('http://localhost/api/system/power', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

describe('POST /api/system/power', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    spawnMock.mockReturnValue({ unref: vi.fn() });
    execSyncMock.mockReturnValue(Buffer.from('active'));
  });

  it('rejects a malformed JSON body with 400', async () => {
    const res = await POST(postRequest('{not json', true));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Invalid JSON/);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('rejects an unknown action with 400', async () => {
    const res = await POST(postRequest({ action: 'explode' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Invalid action/);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('schedules a service restart when systemd manages the service', async () => {
    const res = await POST(postRequest({ action: 'restart-service' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: 'Service restart scheduled' });
    expect(spawnMock).toHaveBeenCalledOnce();
  });

  it('refuses to restart when the service is not systemd-managed', async () => {
    execSyncMock.mockImplementation(() => {
      throw new Error('Unit home-screens not found');
    });
    const res = await POST(postRequest({ action: 'restart-service' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/not managed by systemd/);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('does not reboot while the Raspberry Pi is being updated', async () => {
    systemUpdate.copying = true;
    const res = await POST(postRequest({ action: 'reboot' })).finally(() => { systemUpdate.copying = false; });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('system.updating');
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('schedules a reboot', async () => {
    const res = await POST(postRequest({ action: 'reboot' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, message: 'System reboot scheduled' });
    expect(spawnMock).toHaveBeenCalledOnce();
    const [, args] = spawnMock.mock.calls[0];
    expect((args as string[]).join(' ')).toMatch(/sudo reboot/);
  });

  describe('in the Docker image', () => {
    beforeEach(() => {
      vi.stubEnv('HS_INSTALL_TYPE', 'docker');
      sudoState.ready = false;
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.useRealTimers();
      sudoState.ready = true;
    });

    it('refuses to restart the computer, with no password prompt', async () => {
      const res = await POST(postRequest({ action: 'reboot' }));
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe('host.unavailable');
      expect(body.needsSudoPassword).toBeUndefined();
      expect(spawnMock).not.toHaveBeenCalled();
    });

    it('restarts by ending the process with an error code, never through sudo', async () => {
      vi.useFakeTimers();
      const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
      const res = await POST(postRequest({ action: 'restart-service' }));
      expect(res.status).toBe(200);
      expect(exit).not.toHaveBeenCalled();
      vi.advanceTimersByTime(2000);
      expect(exit).toHaveBeenCalledTimes(1);
      expect(exit.mock.calls[0][0]).not.toBe(0);
      expect(spawnMock).not.toHaveBeenCalled();
      exit.mockRestore();
    });
  });
});
