import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/auth', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/auth')>()),
  requireSession: vi.fn(),
}));

import { GET } from '@/app/api/backup/plugins/route';
import { requireSession } from '@/lib/auth';

beforeEach(() => {
  vi.mocked(requireSession).mockReset();
});

describe('GET /api/backup/plugins', () => {
  it('answers a count and a size', async () => {
    const res = await GET(new NextRequest('http://localhost/api/backup/plugins'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ count: 0, bytes: 0 });
  });

  it('is for a signed-in editor or phone only', async () => {
    vi.mocked(requireSession).mockRejectedValueOnce(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }));
    const res = await GET(new NextRequest('http://localhost/api/backup/plugins'));
    expect(res.status).toBe(401);
  });
});
