import { beforeEach, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const m = vi.hoisted(() => ({ pi: true, active: false, sudo: true, check: vi.fn(async () => true) }));
vi.mock('@/lib/auth', () => ({ requireSession: vi.fn(async () => {}) }));
vi.mock('@/lib/sudo-grant', () => ({
  requireSudo: async () => (m.sudo ? null : NextResponse.json({ needsSudoPassword: true }, { status: 409 })),
}));
vi.mock('@/lib/system-update', () => ({ checkForSystemUpdates: m.check, describeSystemUpdate: async () => ({ supported: true }) }));
vi.mock('@/lib/system-update-state', () => ({
  SYSTEM_UPDATING_CODE: 'system.updating', canUpdateSystem: () => m.pi, isSystemUpdateActive: async () => m.active,
}));

import { POST } from '../route';

const post = () => POST(new NextRequest('http://localhost/api/system/system-update/check', { method: 'POST' }));

beforeEach(() => {
  Object.assign(m, { pi: true, active: false, sudo: true });
  m.check.mockClear();
});

it('looks, then answers how things stand', async () => {
  expect(await (await post()).json()).toEqual({ supported: true });
  expect(m.check).toHaveBeenCalledOnce();
});

it.each([
  [{ pi: false }, 'host.unavailable'],
  [{ active: true }, 'system.updating'],
  [{ sudo: false }, undefined],
])('does not look when %o', async (over, code) => {
  Object.assign(m, over);
  const res = await post();
  expect(res.status).toBe(409);
  expect((await res.json()).code).toBe(code);
  expect(m.check).not.toHaveBeenCalled();
});
