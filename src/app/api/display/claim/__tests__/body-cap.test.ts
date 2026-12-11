import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// The claim route is the one write a browser can make with nothing to prove
// itself, so anything on the home network can post to it. The body it needs
// is four short fields; a larger one is turned away before the hub holds it.

vi.mock('@/lib/auth', () => ({
  isAuthEnabled: vi.fn(async () => true),
  hasSignedInSession: vi.fn(async () => false),
  wallFromCookies: vi.fn(async () => null),
}));
vi.mock('@/lib/display-walls', () => ({
  WALL_COOKIE: 'hs-display',
  askAgainAs: vi.fn(),
  buildWallCookie: vi.fn(),
  cookieNamesRemovedWall: vi.fn(),
  createWall: vi.fn(),
  letWallIn: vi.fn(),
  touchWall: vi.fn(),
}));
vi.mock('@/lib/wall-admission-facts', () => ({ admissionFacts: vi.fn() }));

import { POST } from '../route';
import { isAuthEnabled } from '@/lib/auth';
import { createWall } from '@/lib/display-walls';

function claim(body: BodyInit, headers: Record<string, string> = {}) {
  return POST(new NextRequest('http://hub.local/api/display/claim', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
    duplex: 'half',
  } as ConstructorParameters<typeof NextRequest>[1]));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/display/claim with a body that is too large', () => {
  it('refuses it before looking at anything else', async () => {
    const res = await claim(JSON.stringify({ displayId: 'kitchen', filler: 'x'.repeat(64 * 1024) }));

    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'Request body too large' });
    expect(isAuthEnabled).not.toHaveBeenCalled();
    expect(createWall).not.toHaveBeenCalled();
  });

  it('stops reading a body that never ends and gives no length', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(4096).fill(0x20));
      },
    });

    const res = await claim(endless);

    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10);
    expect(isAuthEnabled).not.toHaveBeenCalled();
  });

  it('still reads a body of the usual size', async () => {
    const res = await claim(JSON.stringify({ displayId: 'not a display!' }));

    // Past the cap and into the route's own checks.
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid display' });
  });
});
