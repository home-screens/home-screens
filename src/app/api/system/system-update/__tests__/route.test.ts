import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const m = vi.hoisted(() => ({
  pi: true, active: false, sudo: true,
  start: vi.fn(async (_options: unknown) => 'started'), stop: vi.fn(async () => true), forget: vi.fn(async () => {}),
}));
vi.mock('@/lib/auth', () => ({ requireSession: vi.fn(async () => {}) }));
vi.mock('@/lib/sudo-grant', () => ({
  requireSudo: async () => (m.sudo ? null : NextResponse.json({ needsSudoPassword: true }, { status: 409 })),
}));
vi.mock('@/lib/system-update', () => ({
  describeSystemUpdate: async () => ({ supported: m.pi }), startSystemUpdate: m.start, stopSystemUpdate: m.stop,
}));
vi.mock('@/lib/system-update-state', () => ({
  SYSTEM_UPDATING_CODE: 'system.updating',
  canUpdateSystem: () => m.pi,
  forgetSystemUpdateRun: m.forget,
  isSystemUpdateActive: async () => m.active,
  readSystemUpdateLog: async () => 'the log',
}));

import { GET, POST } from '../route';

const url = 'http://localhost/api/system/system-update';
const post = (body: unknown) => POST(new NextRequest(url, { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  Object.assign(m, { pi: true, active: false, sudo: true });
  m.start.mockClear().mockResolvedValue('started');
  m.stop.mockClear().mockResolvedValue(true);
  m.forget.mockClear();
});

describe('/api/system/system-update', () => {
  it('adds the log only when asked for it', async () => {
    expect(await (await GET(new NextRequest(url))).json()).toEqual({ supported: true });
    expect(await (await GET(new NextRequest(`${url}?log=1`))).json()).toEqual({ supported: true, log: 'the log' });
  });

  it('refuses on a computer it cannot update', async () => {
    m.pi = false;
    const res = await post({ action: 'start' });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('host.unavailable');
    expect(m.start).not.toHaveBeenCalled();
  });

  it('asks for the device password before it starts', async () => {
    m.sudo = false;
    expect(await (await post({ action: 'start' })).json()).toEqual({ needsSudoPassword: true });
    expect(m.start).not.toHaveBeenCalled();
  });

  it.each([
    ['started', 200, undefined],
    ['running', 409, 'system.updating'],
    ['app-update', 409, 'upgrade_running'],
    ['no-copy', 409, 'backup.noCopyBefore'],
    ['failed', 500, undefined],
  ])('answers a start that was "%s" with %i', async (outcome, status, code) => {
    m.start.mockResolvedValue(outcome);
    const res = await post({ action: 'start' });
    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
  });

  it('goes on without a copy only when told to', async () => {
    await post({ action: 'start' });
    expect(m.start).toHaveBeenLastCalledWith({ withoutCopy: false });
    await post({ action: 'start', withoutCopy: true });
    expect(m.start).toHaveBeenLastCalledWith({ withoutCopy: true });
  });

  it('says so when it is too late to stop', async () => {
    expect((await post({ action: 'stop' })).status).toBe(200);
    m.stop.mockResolvedValue(false);
    expect((await post({ action: 'stop' })).status).toBe(409);
  });

  it('does not forget an update that is running', async () => {
    m.active = true;
    expect((await post({ action: 'dismiss' })).status).toBe(409);
    expect(m.forget).not.toHaveBeenCalled();
    m.active = false;
    await post({ action: 'dismiss' });
    expect(m.forget).toHaveBeenCalledOnce();
  });

  it('refuses an action it does not know', async () => {
    expect((await post({ action: 'explode' })).status).toBe(400);
  });
});
