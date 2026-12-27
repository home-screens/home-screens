import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

// How the command routes read their body: none at all is fine for a command
// that needs none, one that is there has to parse, and none may be larger
// than what the command carries.

vi.mock('@/lib/display-commands', () => ({
  enqueueCommand: vi.fn(),
  drainCommands: vi.fn(() => []),
  getDisplayStatus: vi.fn(() => null),
  setDisplayStatus: vi.fn(),
  getSharedStateReport: vi.fn(() => null),
  recordSharedStateReport: vi.fn(),
  getProviderHealthReport: vi.fn(() => null),
  recordProviderHealthReport: vi.fn(),
  recordViewportReport: vi.fn(),
  markSharedStateInterest: vi.fn(),
  markPhoneInterest: vi.fn(),
  hasPhoneInterest: vi.fn(() => false),
  hasSharedStateInterest: vi.fn(() => false),
}));
vi.mock('@/lib/config', () => ({ readConfig: vi.fn(), writeConfig: vi.fn(), updateConfigAtomic: vi.fn() }));
vi.mock('@/lib/config-cache', () => ({ readConfigCached: vi.fn() }));
vi.mock('@/lib/display-revisions', () => ({ readDisplayRevisions: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  requireSession: vi.fn(),
  requireDisplayAuth: vi.fn(),
  isAuthEnabled: vi.fn().mockResolvedValue(false),
}));
vi.mock('@/lib/media-token', () => ({ mintMediaToken: vi.fn(async () => null) }));

import { POST } from '@/app/api/display/[action]/route';
import { readConfigCached } from '@/lib/config-cache';
import { enqueueCommand, recordSharedStateReport, setDisplayStatus } from '@/lib/display-commands';

function send(action: string, body?: string, query = '') {
  const request = new NextRequest(`http://localhost/api/display/${action}${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  return POST(request, { params: Promise.resolve({ action }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readConfigCached).mockResolvedValue({ screens: [], settings: {} } as never);
});

describe('a command whose body was cut off on the way', () => {
  it('is refused instead of going to the display the address names', async () => {
    // Meant for the kitchen; the body lost its end, and with it the display.
    const res = await send('hide-recipe', '{"mealId":"meal-1","displayId":"kit', '?display=hallway');

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid JSON body' });
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('is refused when it would otherwise reach every display', async () => {
    const res = await send('hide-recipe', '{"displayId":"kitchen"', '?display=all');

    expect(res.status).toBe(400);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });
});

describe('a command sent with no body', () => {
  it('still goes to the display the address names', async () => {
    const res = await send('hide-recipe', undefined, '?display=hallway');

    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith('hallway', 'hide-recipe', undefined);
  });

  it('still goes out when the body is empty text', async () => {
    const res = await send('hide-recipe', '');

    expect(res.status).toBe(200);
    expect(enqueueCommand).toHaveBeenCalledWith(undefined, 'hide-recipe', undefined);
  });
});

describe('a command body that is too large', () => {
  it('is refused for an ordinary command', async () => {
    const res = await send('brightness', JSON.stringify({ value: 50, filler: 'x'.repeat(16 * 1024) }));

    expect(res.status).toBe(413);
    expect(enqueueCommand).not.toHaveBeenCalled();
  });

  it('leaves room for a heartbeat carrying a full shared-state snapshot', async () => {
    const sharedState: Record<string, { value: string; updatedAt: number }> = {};
    for (let i = 0; i < 256; i++) sharedState[`plugin.key-${i}`] = { value: 'v'.repeat(1024), updatedAt: 1 };
    const body = JSON.stringify({
      currentScreen: { index: 0, id: 'screen-1', name: 'Home' },
      displayState: 'active',
      timestamp: Date.now(),
      sharedState,
    });
    expect(Buffer.byteLength(body)).toBeGreaterThan(256 * 1024);

    const res = await send('status', body);

    expect(res.status).toBe(200);
    expect(setDisplayStatus).toHaveBeenCalled();
    expect(recordSharedStateReport).toHaveBeenCalledWith(undefined, sharedState);
  });

  it('refuses a heartbeat far past anything a wall sends', async () => {
    const res = await send('status', JSON.stringify({ filler: 'x'.repeat(2 * 1024 * 1024) }));

    expect(res.status).toBe(413);
    expect(setDisplayStatus).not.toHaveBeenCalled();
  });
});
