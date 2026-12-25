import { describe, it, expect, vi, beforeEach } from 'vitest';

const readConfig = vi.fn();
vi.mock('@/lib/config', () => ({ readConfig: () => readConfig() }));

import { GET } from '../route';

function ask(path: string) {
  const url = new URL(path, 'http://hub.local');
  const page = url.pathname.split('/')[2];
  return GET(new Request(url), { params: Promise.resolve({ page }) });
}

describe('GET /manifest/[page]', () => {
  beforeEach(() => {
    readConfig.mockReset();
    readConfig.mockResolvedValue({ settings: {} });
  });

  it('serves each phone page its own manifest', async () => {
    const res = await ask('/manifest/chores');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/manifest+json');
    expect(await res.json()).toMatchObject({ start_url: '/chores', scope: '/chores' });
  });

  it('serves the wall a manifest that opens the wall and stays on it', async () => {
    const res = await ask('/manifest/display');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/manifest+json');
    expect(await res.json()).toMatchObject({ name: 'Home Screens', start_url: '/display', scope: '/display', display: 'fullscreen' });
  });

  it('opens the named display for a wall added from its page', async () => {
    expect(await (await ask('/manifest/display?display=kitchen')).json()).toMatchObject({ start_url: '/display/kitchen', id: '/display/kitchen', scope: '/display' });
  });

  it('never reads the saved data for the wall, so a wall not let in yet learns nothing', async () => {
    await ask('/manifest/display?display=kitchen');
    expect(readConfig).not.toHaveBeenCalled();
  });

  it('refuses a display name that cannot exist, and a page nobody can add', async () => {
    expect((await ask('/manifest/display?display=..%2Feditor')).status).toBe(404);
    expect((await ask('/manifest/editor')).status).toBe(404);
  });
});
