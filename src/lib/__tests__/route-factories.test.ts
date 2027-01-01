import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { createTagActionRoute } from '@/lib/route-factories';
import { UPGRADE_RUNNING_CODE } from '@/lib/upgrade-refusal';
import { shared as systemUpdate } from '@/lib/system-update-state';
import { silenceConsole } from '@/test-utils';

vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));

silenceConsole();

beforeEach(() => {
  vi.restoreAllMocks();
});

// ── createTagActionRoute ────────────────────────────────────────────────

describe('createTagActionRoute', () => {
  function postRequest(body: Record<string, unknown>) {
    return new NextRequest('http://localhost/api/test', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  it('starts nothing where the install is updated from outside', async () => {
    vi.stubEnv('HS_INSTALL_TYPE', 'docker');
    const actionFn = vi.fn();
    const handler = createTagActionRoute(actionFn, {
      busyCheck: () => false,
      verb: 'Upgrade',
      errorMsg: 'Failed',
    });

    const res = await handler(postRequest({ tag: 'v1.0.0' }));
    vi.unstubAllEnvs();
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('host.unavailable');
    expect(actionFn).not.toHaveBeenCalled();
  });

  it('starts nothing while the Raspberry Pi itself is being updated', async () => {
    const actionFn = vi.fn();
    const handler = createTagActionRoute(actionFn, { busyCheck: () => false, verb: 'Upgrade', errorMsg: 'Failed' });
    systemUpdate.copying = true;
    const res = await handler(postRequest({ tag: 'v1.0.0' })).finally(() => { systemUpdate.copying = false; });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('system.updating');
    expect(actionFn).not.toHaveBeenCalled();
  });

  it('returns 409 when busy check returns true', async () => {
    const actionFn = vi.fn();
    const handler = createTagActionRoute(actionFn, {
      busyCheck: () => true,
      verb: 'Upgrade',
      errorMsg: 'Failed',
    });

    const res = await handler(postRequest({ tag: '1.0.0' }));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.error).toBe('An upgrade is already in progress');
    // The update window reads the code, not the sentence, to tell "one is already running" from a start that failed.
    expect(json.code).toBe(UPGRADE_RUNNING_CODE);
    expect(actionFn).not.toHaveBeenCalled();
  });

  it('returns 400 for invalid tag', async () => {
    const actionFn = vi.fn();
    const handler = createTagActionRoute(actionFn, {
      busyCheck: () => false,
      verb: 'Upgrade',
      errorMsg: 'Failed',
    });

    const res = await handler(postRequest({ tag: 'invalid' }));
    expect(res.status).toBe(400);
    expect(actionFn).not.toHaveBeenCalled();
  });

  it('starts action and returns success for valid tag', async () => {
    const actionFn = vi.fn().mockResolvedValue(undefined);
    const handler = createTagActionRoute(actionFn, {
      busyCheck: () => false,
      verb: 'Upgrade',
      errorMsg: 'Failed',
    });

    const res = await handler(postRequest({ tag: '2.1.0' }));
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.message).toBe('Upgrade to 2.1.0 started');
    expect(actionFn).toHaveBeenCalledWith('2.1.0');
  });

  it('uses the verb in the success message', async () => {
    const actionFn = vi.fn().mockResolvedValue(undefined);
    const handler = createTagActionRoute(actionFn, {
      busyCheck: () => false,
      verb: 'Rollback',
      errorMsg: 'Failed',
    });

    const res = await handler(postRequest({ tag: 'v1.0.0' }));
    const json = await res.json();
    expect(json.message).toBe('Rollback to v1.0.0 started');
  });
});
