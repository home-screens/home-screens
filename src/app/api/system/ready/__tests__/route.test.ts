import { beforeEach, describe, expect, it, vi } from 'vitest';

const failedReadinessChecksMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/readiness', () => ({ failedReadinessChecks: failedReadinessChecksMock }));

import { GET } from '../route';

/**
 * The update pipeline reads this answer with shell tools: the status says
 * whether anything is wrong, and the `failed` list says what.
 */
describe('GET /api/system/ready', () => {
  beforeEach(() => failedReadinessChecksMock.mockReset());

  it('answers 200 when everything reads, uncached', async () => {
    failedReadinessChecksMock.mockResolvedValue([]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: true });
  });

  it('answers 503 naming the checks that fail, and nothing else', async () => {
    failedReadinessChecksMock.mockResolvedValue(['config', 'data-files']);
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    // The exact text matters: scripts/upgrade.sh cuts the names out of it.
    expect(await res.text()).toBe('{"ok":false,"failed":["config","data-files"]}');
  });
});
