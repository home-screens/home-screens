import os from 'os';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/auth', () => ({ requireSession: vi.fn(async () => null) }));
vi.mock('@/lib/config', () => ({ updateConfigAtomic: vi.fn(), readConfig: vi.fn() }));

import { readConfig, updateConfigAtomic } from '@/lib/config';
import { GET, PUT } from '../route';

const HOST = os.hostname().slice(0, 40);
let saved: { settings: Record<string, unknown>; displays?: { id: string; name: string }[] };
const put = (body: unknown) => PUT(new NextRequest('http://localhost/api/hub-name', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));
const get = () => GET(new NextRequest('http://localhost/api/hub-name'));

beforeEach(() => {
  saved = { settings: { locale: 'en-US' }, displays: [{ id: 'main', name: 'Main display' }] };
  vi.mocked(readConfig).mockImplementation(async () => saved as never);
  vi.mocked(updateConfigAtomic).mockReset();
  vi.mocked(updateConfigAtomic).mockImplementation(async (mutate) => { saved = (await mutate(saved as never)) as never; return saved as never; });
});

describe('the hub name', () => {
  it('is the main display\'s until the family gives it one, and the computer\'s with no displays', async () => {
    expect(await (await get()).json()).toEqual({ name: 'Main display', unnamed: 'Main display' });
    saved = { settings: {} };
    expect(await (await get()).json()).toEqual({ name: HOST, unnamed: HOST });
  });

  it('is kept as typed, tidied, and says what it would be without one', async () => {
    expect(await (await put({ name: '  The\nSmiths ' })).json()).toEqual({ name: 'The Smiths', unnamed: 'Main display' });
    expect(saved.settings).toEqual({ locale: 'en-US', homeName: 'The Smiths' });
    expect(await (await get()).json()).toEqual({ name: 'The Smiths', unnamed: 'Main display' });
  });

  it('goes back to the main display\'s for an empty name, and leaves nothing behind in the settings', async () => {
    await put({ name: 'The Smiths' });
    expect(await (await put({ name: ' ' })).json()).toEqual({ name: 'Main display', unnamed: 'Main display' });
    expect(saved.settings).toEqual({ locale: 'en-US' });
  });

  it('refuses a request that names nothing', async () => {
    expect((await put({})).status).toBe(400);
    expect((await put({ name: 7 })).status).toBe(400);
    expect(updateConfigAtomic).not.toHaveBeenCalled();
  });
});
